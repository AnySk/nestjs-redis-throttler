import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { InMemoryStore } from './stores/memory.store';
import { SkipThrottle, Throttle } from './throttler.decorators';
import { ThrottlerException } from './throttler.exception';
import { RedisThrottlerGuard } from './throttler.guard';
import type { ThrottlerModuleOptions, ThrottlerStore } from './throttler.types';

class PlainController {
  route() {}
}

class DecoratedController {
  @Throttle({ default: { limit: 1 } })
  tightened() {}

  @Throttle({ burst: { ttl: 1000, limit: 1 } })
  extraWindow() {}

  @Throttle({ ghost: { limit: 5 } })
  incompleteExtra() {}

  @SkipThrottle()
  skipped() {}
}

interface ContextParts {
  type?: string;
  handler?: (...args: unknown[]) => unknown;
  cls?: new (...args: never[]) => unknown;
  req?: Record<string, unknown>;
  res?: Record<string, unknown>;
}

const createContext = (parts: ContextParts = {}): ExecutionContext =>
  ({
    getType: () => parts.type ?? 'http',
    getHandler: () => parts.handler ?? PlainController.prototype.route,
    getClass: () => parts.cls ?? PlainController,
    switchToHttp: () => ({
      getRequest: () => parts.req ?? { ip: '1.2.3.4' },
      getResponse: () => parts.res ?? {},
    }),
  }) as unknown as ExecutionContext;

const createGuard = (overrides: Partial<ThrottlerModuleOptions> = {}) => {
  const store = new InMemoryStore();
  const options: ThrottlerModuleOptions = {
    windows: [{ ttl: 60_000, limit: 2 }],
    store,
    ...overrides,
  };
  return { guard: new RedisThrottlerGuard(options, new Reflector()), store, options };
};

describe('RedisThrottlerGuard', () => {
  it('allows up to the limit, then throws 429 with a Retry-After header', async () => {
    const { guard } = createGuard();
    const headers: Record<string, string> = {};
    const context = createContext({ res: { setHeader: (n: string, v: string) => (headers[n] = v) } });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(guard.canActivate(context)).rejects.toThrow(ThrottlerException);
    expect(Number(headers['Retry-After'])).toBeGreaterThanOrEqual(1);
  });

  it('keys per route: another handler has its own budget', async () => {
    const { guard } = createGuard();
    const a = createContext();
    const b = createContext({ handler: DecoratedController.prototype.skipped, cls: PlainController });
    await guard.canActivate(a);
    await guard.canActivate(a);
    await expect(guard.canActivate(b)).resolves.toBe(true);
  });

  it('keys per client: another ip has its own budget', async () => {
    const { guard } = createGuard();
    await guard.canActivate(createContext({ req: { ip: '1.1.1.1' } }));
    await guard.canActivate(createContext({ req: { ip: '1.1.1.1' } }));
    await expect(guard.canActivate(createContext({ req: { ip: '2.2.2.2' } }))).resolves.toBe(true);
  });

  it('applies @Throttle overrides to the named default window', async () => {
    const { guard } = createGuard();
    const context = createContext({ handler: DecoratedController.prototype.tightened, cls: DecoratedController });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(guard.canActivate(context)).rejects.toThrow(ThrottlerException); // limit 1, not 2
  });

  it('enforces an @Throttle name unknown to the defaults as an extra route-only window', async () => {
    const { guard } = createGuard();
    const context = createContext({ handler: DecoratedController.prototype.extraWindow, cls: DecoratedController });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(guard.canActivate(context)).rejects.toThrow(ThrottlerException); // burst limit 1
  });

  it('ignores an unknown @Throttle name that lacks ttl or limit', async () => {
    const { guard } = createGuard();
    const context = createContext({ handler: DecoratedController.prototype.incompleteExtra, cls: DecoratedController });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(guard.canActivate(context)).rejects.toThrow(ThrottlerException); // default window still applies
  });

  it('honors @SkipThrottle', async () => {
    const { guard } = createGuard({ windows: [{ ttl: 60_000, limit: 0 }] });
    const context = createContext({ handler: DecoratedController.prototype.skipped, cls: DecoratedController });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('passes non-http contexts through untouched', async () => {
    const { guard } = createGuard({ windows: [{ ttl: 60_000, limit: 0 }] });
    await expect(guard.canActivate(createContext({ type: 'rpc' }))).resolves.toBe(true);
  });

  it('honors skipIf', async () => {
    const { guard } = createGuard({ windows: [{ ttl: 60_000, limit: 0 }], skipIf: () => true });
    await expect(guard.canActivate(createContext())).resolves.toBe(true);
  });

  it('with trustProxy, keys on the first X-Forwarded-For hop instead of req.ip', async () => {
    const { guard } = createGuard({ windows: [{ ttl: 60_000, limit: 1 }], trustProxy: true });
    const viaProxy = (client: string) =>
      createContext({ req: { ip: '10.0.0.1', headers: { 'x-forwarded-for': `${client}, 10.0.0.1` } } });
    await expect(guard.canActivate(viaProxy('8.8.8.8'))).resolves.toBe(true);
    await expect(guard.canActivate(viaProxy('9.9.9.9'))).resolves.toBe(true); // different client, own budget
    await expect(guard.canActivate(viaProxy('8.8.8.8'))).rejects.toThrow(ThrottlerException);
  });

  it('uses a custom getTracker when provided', async () => {
    const { guard } = createGuard({
      windows: [{ ttl: 60_000, limit: 1 }],
      getTracker: (req) => String((req as { userId?: string }).userId ?? ''),
    });
    await expect(guard.canActivate(createContext({ req: { userId: 'u1' } }))).resolves.toBe(true);
    await expect(guard.canActivate(createContext({ req: { userId: 'u1' } }))).rejects.toThrow(ThrottlerException);
  });

  it('allows requests it cannot identify instead of pooling them into one bucket', async () => {
    const { guard } = createGuard({ windows: [{ ttl: 60_000, limit: 0 }] });
    await expect(guard.canActivate(createContext({ req: {} }))).resolves.toBe(true);
  });

  it('fails open when the store throws (default), and closed with onStoreError: "block"', async () => {
    const broken: ThrottlerStore = { increment: async () => { throw new Error('redis down'); } };
    const open = createGuard({ windows: [{ ttl: 60_000, limit: 0 }], store: broken });
    await expect(open.guard.canActivate(createContext())).resolves.toBe(true);

    const closed = createGuard({ windows: [{ ttl: 60_000, limit: 0 }], store: broken, onStoreError: 'block' });
    await expect(closed.guard.canActivate(createContext())).rejects.toThrow('redis down');
  });

  it('exposes the exceeded-limit detail on the exception', async () => {
    const { guard } = createGuard({ windows: [{ name: 'minute', ttl: 60_000, limit: 0 }] });
    const caught = await guard.canActivate(createContext()).catch((e: ThrottlerException) => e);
    expect(caught).toBeInstanceOf(ThrottlerException);
    expect((caught as ThrottlerException).detail).toMatchObject({
      window: 'minute',
      limit: 0,
      totalHits: 1,
      tracker: '1.2.3.4',
    });
  });
});
