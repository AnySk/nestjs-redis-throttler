import { EvalCapableClient, RedisStore } from './redis.store';

/** Emulates the Lua script's Redis semantics (INCR / PEXPIRE / PTTL) in-process. */
class FakeRedis implements EvalCapableClient {
  readonly data = new Map<string, { count: number; expiresAt: number | null }>();
  calls: Array<{ keys: string[]; arguments: string[] }> = [];

  async eval(_script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown> {
    this.calls.push(options);
    const key = options.keys[0];
    const ttlMs = Number(options.arguments[0]);
    let entry = this.data.get(key);
    if (entry?.expiresAt !== null && entry !== undefined && entry.expiresAt <= Date.now()) {
      entry = undefined; // expired key is gone, as in Redis
    }
    if (!entry) {
      entry = { count: 0, expiresAt: null };
    }
    entry.count += 1;
    if (entry.count === 1) entry.expiresAt = Date.now() + ttlMs;
    if (entry.expiresAt === null) entry.expiresAt = Date.now() + ttlMs; // PTTL < 0 defense branch
    this.data.set(key, entry);
    return [entry.count, entry.expiresAt - Date.now()];
  }
}

describe('RedisStore', () => {
  it('increments through EVAL with the key and ttl as script arguments', async () => {
    const redis = new FakeRedis();
    const store = new RedisStore(redis);
    const hit = await store.increment('nrt:default:C:h:1.2.3.4', 60_000);
    expect(hit.totalHits).toBe(1);
    expect(hit.timeToExpireMs).toBeGreaterThan(0);
    expect(redis.calls[0]).toEqual({ keys: ['nrt:default:C:h:1.2.3.4'], arguments: ['60000'] });
  });

  it('counts consecutive hits on the same key', async () => {
    const store = new RedisStore(new FakeRedis());
    await store.increment('k', 60_000);
    await store.increment('k', 60_000);
    expect((await store.increment('k', 60_000)).totalHits).toBe(3);
  });

  it('rejects a malformed EVAL reply instead of returning NaN limits', async () => {
    const store = new RedisStore({ eval: async () => 'OK' });
    await expect(store.increment('k', 1000)).rejects.toThrow(/unexpected EVAL reply/);
  });
});
