import { Logger } from '@nestjs/common';
import { createCache, type CreateCacheOptions } from 'cache-manager';
import {
  BoundedMemoryCacheMap,
  createBoundedKeyvStore,
  DEFAULT_CACHE_MAX_BYTES,
  estimateValueSizeBytes,
  globalCacheBudget,
  SharedCacheBudget,
} from './bounded-memory-cache';

describe('BoundedMemoryCacheMap', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('defaults to 512 MB max cache limit', () => {
    const cache = new BoundedMemoryCacheMap();
    expect(DEFAULT_CACHE_MAX_BYTES).toBe(512 * 1024 * 1024);
    expect(cache.maxSizeBytes).toBe(512 * 1024 * 1024);
  });

  it('throws RangeError if maxBytes is not positive', () => {
    expect(() => new BoundedMemoryCacheMap({ maxBytes: 0 })).toThrow(
      RangeError,
    );
    expect(() => new BoundedMemoryCacheMap({ maxBytes: -10 })).toThrow(
      RangeError,
    );
  });

  it('automatically removes the oldest entries when cache crosses the byte limit', () => {
    // 1000-byte budget
    const cache = new BoundedMemoryCacheMap<string, Buffer>({ maxBytes: 1000 });

    cache.set('old-1', Buffer.alloc(400));
    cache.set('old-2', Buffer.alloc(400));
    expect(cache.size).toBe(2);
    expect(cache.currentBytes).toBeLessThanOrEqual(1000);

    // Adding 400+ bytes pushes past 1000 bytes -> should evict 'old-1' first
    cache.set('new-3', Buffer.alloc(400));

    expect(cache.has('old-1')).toBe(false);
    expect(cache.has('old-2')).toBe(true);
    expect(cache.has('new-3')).toBe(true);
    expect(cache.currentBytes).toBeLessThanOrEqual(1000);
  });

  it('keeps recently accessed entries and removes the least-recently-used old entry first', () => {
    const cache = new BoundedMemoryCacheMap<string, Buffer>({ maxBytes: 1000 });

    cache.set('k1', Buffer.alloc(400));
    cache.set('k2', Buffer.alloc(400));

    // Access 'k1' so 'k2' becomes the oldest unused ("last old") entry
    expect(cache.get('k1')).toBeDefined();

    // Cross the limit -> 'k2' should be evicted while 'k1' and 'k3' remain
    cache.set('k3', Buffer.alloc(400));

    expect(cache.has('k1')).toBe(true);
    expect(cache.has('k2')).toBe(false);
    expect(cache.has('k3')).toBe(true);
    expect(cache.currentBytes).toBeLessThanOrEqual(1000);
  });

  it('adjusts byte accounting accurately on overwrite, delete, and clear', () => {
    const cache = new BoundedMemoryCacheMap<string, Buffer>({ maxBytes: 2048 });

    cache.set('item', Buffer.alloc(500));
    const afterFirst = cache.currentBytes;
    expect(afterFirst).toBe(4 + 500);

    cache.set('item', Buffer.alloc(900));
    expect(cache.currentBytes).toBe(4 + 900);

    expect(cache.delete('item')).toBe(true);
    expect(cache.delete('item')).toBe(false);
    expect(cache.currentBytes).toBe(0);

    cache.set('a', Buffer.alloc(200));
    cache.set('b', Buffer.alloc(300));
    expect(cache.size).toBe(2);
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.currentBytes).toBe(0);
  });

  it('purges expired entries first before evicting live entries', () => {
    let now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    const cache = new BoundedMemoryCacheMap<string, Buffer>({ maxBytes: 900 });

    cache.set('short-lived', Buffer.alloc(400), 100); // expires at 1_000_100
    cache.set('long-lived', Buffer.alloc(400), 10_000); // expires at 1_010_000

    now = 1_000_500; // 'short-lived' is now expired

    // Inserting 400 bytes crosses 900 bytes; expired 'short-lived' is purged and 'long-lived' stays
    cache.set('fresh', Buffer.alloc(400), 10_000);

    expect(cache.has('short-lived')).toBe(false);
    expect(cache.has('long-lived')).toBe(true);
    expect(cache.has('fresh')).toBe(true);
    expect(cache.currentBytes).toBeLessThanOrEqual(900);
  });

  it('skips storing a single entry that exceeds maxBytes', () => {
    const cache = new BoundedMemoryCacheMap<string, Buffer>({ maxBytes: 500 });
    cache.set('small', Buffer.alloc(200));
    cache.set('huge', Buffer.alloc(600));

    expect(cache.has('small')).toBe(true);
    expect(cache.has('huge')).toBe(false);
    expect(cache.currentBytes).toBeLessThanOrEqual(500);
  });

  it('safely estimates sizes for objects, collections, Mongoose-like docs, and circular references', () => {
    const circular: Record<string, any> = { name: 'ips' };
    circular.self = circular;

    expect(() => estimateValueSizeBytes(circular)).not.toThrow();
    expect(estimateValueSizeBytes(circular)).toBeGreaterThan(0);

    const mapVal = new Map<string, any>([['a', 'hello']]);
    const setVal = new Set(['x', 'y']);
    expect(estimateValueSizeBytes(mapVal)).toBeGreaterThan(32);
    expect(estimateValueSizeBytes(setVal)).toBeGreaterThan(32);

    const fakeMongooseDoc = {
      _doc: { title: 'Notice 1', content: 'A'.repeat(200) },
      $__: { hugeInternalSchemaRef: 'B'.repeat(10_000) },
      toObject() {
        return fakeMongooseDoc._doc;
      },
    };
    const docSize = estimateValueSizeBytes(fakeMongooseDoc);
    expect(docSize).toBeLessThan(1000);
  });

  it('integrates with cache-manager + Keyv and evicts oldest entries when limit is crossed', async () => {
    const cacheManager = createCache({
      ttl: 60_000,
      stores: [
        createBoundedKeyvStore({
          maxBytes: 1500,
          name: 'TestCacheManager',
        }) as unknown as NonNullable<CreateCacheOptions['stores']>[number],
      ],
    });

    await cacheManager.set('page_1', { payload: 'a'.repeat(500) });
    await cacheManager.set('page_2', { payload: 'b'.repeat(500) });
    expect(await cacheManager.get('page_1')).toEqual({
      payload: 'a'.repeat(500),
    });
    expect(await cacheManager.get('page_2')).toEqual({
      payload: 'b'.repeat(500),
    });

    // Adding 'page_3' crosses 1500 bytes -> 'page_1' (oldest accessed) should be evicted
    await cacheManager.set('page_3', { payload: 'c'.repeat(500) });

    expect(await cacheManager.get('page_1')).toBeUndefined();
    expect(await cacheManager.get('page_2')).toEqual({
      payload: 'b'.repeat(500),
    });
    expect(await cacheManager.get('page_3')).toEqual({
      payload: 'c'.repeat(500),
    });

    await cacheManager.disconnect();
  });

  it('enforces a shared overall budget across multiple caches and evicts globally oldest entries', () => {
    expect(globalCacheBudget.maxSizeBytes).toBe(512 * 1024 * 1024);

    const budget = new SharedCacheBudget(1000);
    const cacheA = new BoundedMemoryCacheMap<string, Buffer>({
      name: 'CacheA',
      budget,
    });
    const cacheB = new BoundedMemoryCacheMap<string, Buffer>({
      name: 'CacheB',
      budget,
    });

    cacheA.set('a1', Buffer.alloc(400));
    cacheB.set('b1', Buffer.alloc(400));
    expect(budget.currentBytes).toBeLessThanOrEqual(1000);

    // Access 'a1' in CacheA so 'b1' in CacheB becomes the globally oldest unused entry
    expect(cacheA.get('a1')).toBeDefined();

    // Adding 400 bytes to CacheA pushes combined overall size over 1000 -> 'b1' is evicted
    cacheA.set('a2', Buffer.alloc(400));

    expect(cacheA.has('a1')).toBe(true);
    expect(cacheA.has('a2')).toBe(true);
    expect(cacheB.has('b1')).toBe(false);
    expect(budget.currentBytes).toBeLessThanOrEqual(1000);
  });
});
