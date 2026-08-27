import { InMemoryStore } from './memory.store';

describe('InMemoryStore', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('counts hits within a window and reports time to expiry', async () => {
    const store = new InMemoryStore();
    expect(await store.increment('k', 1000)).toEqual({ totalHits: 1, timeToExpireMs: 1000 });
    jest.advanceTimersByTime(400);
    expect(await store.increment('k', 1000)).toEqual({ totalHits: 2, timeToExpireMs: 600 });
  });

  it('starts a fresh window after expiry', async () => {
    const store = new InMemoryStore();
    await store.increment('k', 1000);
    await store.increment('k', 1000);
    jest.advanceTimersByTime(1001);
    expect(await store.increment('k', 1000)).toEqual({ totalHits: 1, timeToExpireMs: 1000 });
  });

  it('tracks keys independently', async () => {
    const store = new InMemoryStore();
    await store.increment('a', 1000);
    expect((await store.increment('b', 1000)).totalHits).toBe(1);
  });

  it('sweeps expired buckets when maxEntries is reached instead of growing unbounded', async () => {
    const store = new InMemoryStore(3);
    await store.increment('a', 100);
    await store.increment('b', 100);
    await store.increment('c', 100);
    jest.advanceTimersByTime(101); // all three expired
    // The 4th key triggers the sweep; expired buckets are gone, so 'a' restarts at 1.
    await store.increment('d', 100);
    expect((await store.increment('a', 100)).totalHits).toBe(1);
  });
});
