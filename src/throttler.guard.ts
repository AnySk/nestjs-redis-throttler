import { CanActivate, ExecutionContext, Inject, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { ThrottlerException } from './throttler.exception';
import { SKIP_THROTTLE_METADATA_KEY, THROTTLE_METADATA_KEY, THROTTLER_OPTIONS } from './throttler.tokens';
import type {
  RequestLike,
  ThrottleOverrides,
  ThrottlerHit,
  ThrottlerLimitDetail,
  ThrottlerModuleOptions,
} from './throttler.types';

/** The slice of an HTTP response the guard touches (Express and Fastify both fit). */
interface ResponseLike {
  header?: (name: string, value: string) => unknown;
  setHeader?: (name: string, value: string) => unknown;
}

/**
 * Register as a global guard in the app:
 *
 * ```ts
 * providers: [{ provide: APP_GUARD, useClass: RedisThrottlerGuard }]
 * ```
 *
 * Every dependency is injected by explicit token, so the guard works under
 * compilers that don't emit `design:paramtypes` (esbuild, swc without
 * decoratorMetadata).
 */
@Injectable()
export class RedisThrottlerGuard implements CanActivate {
  private readonly logger = new Logger('RedisThrottler');

  constructor(
    @Inject(THROTTLER_OPTIONS) private readonly options: ThrottlerModuleOptions,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const contextTypes = this.options.contextTypes ?? ['http'];
    if (!contextTypes.includes(context.getType())) return true;
    if (this.options.skipIf?.(context)) return true;

    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(SKIP_THROTTLE_METADATA_KEY, targets)) return true;
    const overrides =
      this.reflector.getAllAndOverride<ThrottleOverrides>(THROTTLE_METADATA_KEY, targets) ?? {};

    const http = context.switchToHttp();
    const tracker = await this.resolveTracker(http.getRequest<RequestLike>());
    // No identity to key on (misconfigured adapter, exotic transport) — let the
    // request pass rather than funnel everyone into one shared bucket.
    if (!tracker) return true;

    const prefix = this.options.keyPrefix ?? 'nrt';
    const routeKey = `${context.getClass().name}:${context.getHandler().name}`;

    // Module defaults, with per-route @Throttle overrides applied by window name…
    const windows = this.options.windows.map((window) => {
      const name = window.name ?? 'default';
      const override = overrides[name];
      return { name, ttl: override?.ttl ?? window.ttl, limit: override?.limit ?? window.limit };
    });
    // …plus override names that match no default: extra windows for this route only.
    const known = new Set(windows.map((w) => w.name));
    for (const [name, extra] of Object.entries(overrides)) {
      if (known.has(name)) continue;
      if (extra.ttl === undefined || extra.limit === undefined) {
        this.logger.warn(`@Throttle("${name}") on ${routeKey} matches no configured window and lacks ttl/limit — ignored`);
        continue;
      }
      windows.push({ name, ttl: extra.ttl, limit: extra.limit });
    }

    for (const window of windows) {
      const key = `${prefix}:${window.name}:${routeKey}:${tracker}`;
      let hit: ThrottlerHit;
      try {
        hit = await this.options.store.increment(key, window.ttl);
      } catch (error) {
        if (this.options.onStoreError === 'block') throw error;
        this.logger.warn(
          `store increment failed, allowing request: ${error instanceof Error ? error.message : String(error)}`,
        );
        continue;
      }
      if (hit.totalHits > window.limit) {
        this.setRetryAfter(http.getResponse<ResponseLike>(), hit.timeToExpireMs);
        const detail: ThrottlerLimitDetail = {
          window: window.name,
          limit: window.limit,
          ttl: window.ttl,
          totalHits: hit.totalHits,
          timeToExpireMs: hit.timeToExpireMs,
          key,
          tracker,
        };
        const { errorMessage } = this.options;
        throw new ThrottlerException(
          typeof errorMessage === 'function' ? errorMessage(detail) : errorMessage,
          detail,
        );
      }
    }
    return true;
  }

  private async resolveTracker(req: RequestLike): Promise<string> {
    if (this.options.getTracker) return this.options.getTracker(req);
    if (this.options.trustProxy) {
      const forwarded = req.headers?.['x-forwarded-for'];
      const first = Array.isArray(forwarded)
        ? forwarded[0]?.split(',')[0]?.trim()
        : forwarded?.split(',')[0]?.trim();
      if (first) return first;
    }
    return req.ip ?? req.socket?.remoteAddress ?? '';
  }

  private setRetryAfter(res: ResponseLike, timeToExpireMs: number): void {
    const seconds = String(Math.max(1, Math.ceil(timeToExpireMs / 1000)));
    if (typeof res.header === 'function') res.header('Retry-After', seconds);
    else if (typeof res.setHeader === 'function') res.setHeader('Retry-After', seconds);
  }
}
