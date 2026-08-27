import { DynamicModule, Module } from '@nestjs/common';

import { RedisThrottlerGuard } from './throttler.guard';
import { THROTTLER_OPTIONS } from './throttler.tokens';
import type { ThrottlerAsyncOptions, ThrottlerModuleOptions } from './throttler.types';

/**
 * Registers the throttler options (and the guard as an injectable). The module
 * is global, so `{ provide: APP_GUARD, useClass: RedisThrottlerGuard }` works
 * from any module once this is imported at the root.
 */
@Module({})
export class RedisThrottlerModule {
  static forRoot(options: ThrottlerModuleOptions): DynamicModule {
    return {
      module: RedisThrottlerModule,
      global: true,
      providers: [{ provide: THROTTLER_OPTIONS, useValue: options }, RedisThrottlerGuard],
      exports: [THROTTLER_OPTIONS, RedisThrottlerGuard],
    };
  }

  static forRootAsync(options: ThrottlerAsyncOptions): DynamicModule {
    return {
      module: RedisThrottlerModule,
      global: true,
      imports: options.imports ?? [],
      providers: [
        { provide: THROTTLER_OPTIONS, inject: options.inject ?? [], useFactory: options.useFactory },
        RedisThrottlerGuard,
      ],
      exports: [THROTTLER_OPTIONS, RedisThrottlerGuard],
    };
  }
}
