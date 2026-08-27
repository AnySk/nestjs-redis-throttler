import type { ThrottlerHit, ThrottlerStore } from '../throttler.types';

/**
 * In-process fixed-window counters, for tests and single-instance development.
 * Expired buckets are purged lazily whenever the map grows past `maxEntries`,
 * so an abusive key space can't grow memory without bound.
 */
export class InMemoryStore implements ThrottlerStore {
  private readonly buckets = new Map<string, { count: number; expiresAt: number }>();

  constructor(private readonly maxEntries = 10_000) {}

  async increment(key: string, ttlMs: number): Promise<ThrottlerHit> {
    const now = Date.now();
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.expiresAt <= now) {
      if (this.buckets.size >= this.maxEntries) this.sweep(now);
      bucket = { count: 0, expiresAt: now + ttlMs };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    return { totalHits: bucket.count, timeToExpireMs: bucket.expiresAt - now };
  }

  clear(): void {
    this.buckets.clear();
  }

  private sweep(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.expiresAt <= now) this.buckets.delete(key);
    }
  }
}
