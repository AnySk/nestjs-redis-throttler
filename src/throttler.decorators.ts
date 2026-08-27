import { SetMetadata } from '@nestjs/common';

import { SKIP_THROTTLE_METADATA_KEY, THROTTLE_METADATA_KEY } from './throttler.tokens';
import type { ThrottleOverrides } from './throttler.types';

/**
 * Override the module's default windows for one route or controller, by window
 * name — same shape as `@nestjs/throttler`'s object form:
 *
 * ```ts
 * @Throttle({ default: { ttl: 60_000, limit: 3 } })
 * ```
 *
 * A name that isn't among the module defaults adds an extra window enforced
 * only on this route (both `ttl` and `limit` must then be given).
 */
export const Throttle = (overrides: ThrottleOverrides): MethodDecorator & ClassDecorator =>
  SetMetadata(THROTTLE_METADATA_KEY, overrides);

/** Exempt a route or controller from throttling (pass `false` to re-enable on a route inside a skipped controller). */
export const SkipThrottle = (skip = true): MethodDecorator & ClassDecorator =>
  SetMetadata(SKIP_THROTTLE_METADATA_KEY, skip);
