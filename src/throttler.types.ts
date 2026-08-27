import type { ExecutionContext, FactoryProvider, ModuleMetadata } from '@nestjs/common';

/** One rate-limit window. `ttl` is the window length in milliseconds. */
export interface ThrottlerWindow {
  /** Window name, referenced by `@Throttle()` overrides. Defaults to `"default"`. */
  name?: string;
  /** Window length in milliseconds. */
  ttl: number;
  /** Maximum number of requests allowed inside one window. */
  limit: number;
}

/** Result of one counted hit. */
export interface ThrottlerHit {
  /** Total hits recorded in the current window, including this one. */
  totalHits: number;
  /** Milliseconds until the current window expires. */
  timeToExpireMs: number;
}

/**
 * Storage contract. Implementations must count atomically: the first hit of a
 * window starts its TTL, and a hit must never leave a counter without a TTL.
 */
export interface ThrottlerStore {
  increment(key: string, ttlMs: number): Promise<ThrottlerHit>;
}

/** Everything known about the limit that was exceeded — passed to `errorMessage`. */
export interface ThrottlerLimitDetail {
  window: string;
  limit: number;
  ttl: number;
  totalHits: number;
  timeToExpireMs: number;
  key: string;
  tracker: string;
}

/** The subset of an HTTP request the default tracker reads. */
export interface RequestLike {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

export interface ThrottlerModuleOptions {
  /** Default windows enforced on every throttled route. */
  windows: ThrottlerWindow[];
  /** Counter storage — `RedisStore` in production, `InMemoryStore` for tests/dev. */
  store: ThrottlerStore;
  /** Redis key prefix. Defaults to `"nrt"`. */
  keyPrefix?: string;
  /** Execution context types the guard enforces. Defaults to `["http"]` — everything else (rpc, ws, bot frameworks) passes through. */
  contextTypes?: string[];
  /**
   * Take the client identity from the first `X-Forwarded-For` entry instead of
   * `req.ip`. Use when the app sits behind a reverse proxy and the HTTP adapter
   * isn't configured with `trust proxy`. Defaults to false.
   */
  trustProxy?: boolean;
  /** Custom client identity. Return an empty string to skip throttling the request. */
  getTracker?: (req: RequestLike) => string | Promise<string>;
  /** Skip throttling entirely for matching requests (health checks, internal calls…). */
  skipIf?: (context: ExecutionContext) => boolean;
  /** 429 body message, or a factory receiving the exceeded-limit detail. */
  errorMessage?: string | ((detail: ThrottlerLimitDetail) => string);
  /**
   * What to do when the store throws (e.g. Redis briefly down):
   * `"allow"` (default) lets the request through and logs a warning; `"block"` throws.
   */
  onStoreError?: 'allow' | 'block';
}

/** Per-route overrides: `{ [windowName]: { ttl?, limit? } }`. A name absent from the module defaults defines an extra route-only window (both `ttl` and `limit` required). */
export type ThrottleOverrides = Record<string, { ttl?: number; limit?: number }>;

export interface ThrottlerAsyncOptions extends Pick<ModuleMetadata, 'imports'> {
  inject?: FactoryProvider['inject'];
  useFactory: (...args: never[]) => ThrottlerModuleOptions | Promise<ThrottlerModuleOptions>;
}
