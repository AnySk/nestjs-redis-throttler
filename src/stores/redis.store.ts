import type { ThrottlerHit, ThrottlerStore } from '../throttler.types';

/**
 * Atomic fixed-window counter. INCR + PEXPIRE must be one round trip: the naive
 * two-command version can crash between them and leave a TTL-less counter that
 * blocks its key forever. The PTTL < 0 branch is defense in depth for exactly
 * such a stray counter (or a key created outside this script).
 */
const INCREMENT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

/**
 * The slice of a Redis client this store needs — `eval` here is the Redis EVAL
 * command (a constant Lua script run server-side with parameterized KEYS/ARGV),
 * not JavaScript's eval; no dynamic code is ever built or executed. Matches
 * node-redis (`redis` package) v4+ structurally, so `new RedisStore(client)`
 * just works there. For ioredis, adapt in one line:
 *
 * ```ts
 * new RedisStore({ eval: (script, { keys, arguments: args }) => ioredis.eval(script, keys.length, ...keys, ...args) })
 * ```
 */
export interface EvalCapableClient {
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
}

export class RedisStore implements ThrottlerStore {
  constructor(private readonly client: EvalCapableClient) {}

  async increment(key: string, ttlMs: number): Promise<ThrottlerHit> {
    const reply = await this.client.eval(INCREMENT_SCRIPT, {
      keys: [key],
      arguments: [String(ttlMs)],
    });
    if (!Array.isArray(reply) || reply.length < 2) {
      throw new Error(`nestjs-redis-throttler: unexpected EVAL reply: ${JSON.stringify(reply)}`);
    }
    return { totalHits: Number(reply[0]), timeToExpireMs: Number(reply[1]) };
  }
}
