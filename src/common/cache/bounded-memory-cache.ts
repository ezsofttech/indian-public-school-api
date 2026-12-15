import { Logger } from '@nestjs/common';
import { createKeyv } from 'keyv';

/** Default maximum in-memory cache size: 512 MB. */
export const DEFAULT_CACHE_MAX_BYTES = 512 * 1024 * 1024;

export interface BoundedMemoryCacheOptions {
  /** Maximum byte size before the oldest entries are automatically evicted. Defaults to 512 MB. */
  maxBytes?: number;
  /** Optional cache name for diagnostic log messages. */
  name?: string;
  /** Optional shared budget across multiple caches so their combined size never crosses maxBytes. */
  budget?: SharedCacheBudget;
}

interface CacheRecord<V> {
  value: V;
  bytes: number;
  lastUsedSeq: number;
  expiresAt?: number;
}

/**
 * Coordinates a shared total byte limit across multiple BoundedMemoryCacheMap instances.
 * Whenever combined cached bytes exceed `maxBytes`, expired entries are purged first and then
 * the globally oldest (least-recently-used) entries across all registered caches are evicted.
 */
export class SharedCacheBudget {
  private maxBytes: number;
  private readonly caches = new Set<BoundedMemoryCacheMap<any, any>>();
  private readonly logger = new Logger(SharedCacheBudget.name);
  private seq = 0;

  constructor(maxBytes: number = DEFAULT_CACHE_MAX_BYTES) {
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
      throw new RangeError(
        `SharedCacheBudget maxBytes must be a positive finite number, received: ${maxBytes}`,
      );
    }
    this.maxBytes = Math.floor(maxBytes);
  }

  get maxSizeBytes(): number {
    return this.maxBytes;
  }

  get currentBytes(): number {
    let total = 0;
    for (const cache of this.caches) {
      total += cache.currentBytes;
    }
    return total;
  }

  setMaxBytes(maxBytes: number): void {
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
      throw new RangeError(
        `SharedCacheBudget maxBytes must be a positive finite number, received: ${maxBytes}`,
      );
    }
    this.maxBytes = Math.floor(maxBytes);
    this.enforceBudget();
  }

  register(cache: BoundedMemoryCacheMap<any, any>): void {
    this.caches.add(cache);
  }

  nextSequence(): number {
    return ++this.seq;
  }

  enforceBudget(): void {
    let total = this.currentBytes;
    if (total <= this.maxBytes) return;

    const now = Date.now();
    let purgedExpired = 0;
    for (const cache of this.caches) {
      const purged = cache.purgeExpired(now);
      purgedExpired += purged.count;
      total -= purged.freedBytes;
      if (total <= this.maxBytes) break;
    }

    let evictedOldest = 0;
    let freedBytes = 0;
    while (this.currentBytes > this.maxBytes) {
      let oldestCache: BoundedMemoryCacheMap<any, any> | undefined;
      let oldestSeq = Infinity;

      for (const cache of this.caches) {
        const seq = cache.peekOldestSequence();
        if (seq !== undefined && seq < oldestSeq) {
          oldestSeq = seq;
          oldestCache = cache;
        }
      }

      if (!oldestCache) break;
      const freed = oldestCache.evictOldest();
      if (freed <= 0 && oldestCache.size === 0) break;
      evictedOldest++;
      freedBytes += freed;
    }

    if (evictedOldest > 0 || purgedExpired > 0) {
      this.logger.log(
        `Overall cache crossed ${(this.maxBytes / (1024 * 1024)).toFixed(2)} MB limit: purged ${purgedExpired} expired and evicted ${evictedOldest} oldest entries (${(freedBytes / (1024 * 1024)).toFixed(2)} MB freed, overall size ${(this.currentBytes / (1024 * 1024)).toFixed(2)} MB)`,
      );
    }
  }
}

/** Process-wide shared 512 MB cache budget across all application caches. */
export const globalCacheBudget = new SharedCacheBudget(DEFAULT_CACHE_MAX_BYTES);

const MAX_ESTIMATE_DEPTH = 64;

/**
 * Estimates the approximate in-memory byte footprint of a cached key or value.
 * Handles Buffers, TypedArrays, strings, primitives, Arrays, Maps, Sets,
 * Mongoose-like documents (`_doc`), and circular object references safely.
 */
export function estimateValueSizeBytes(
  value: unknown,
  visited: WeakSet<object> = new WeakSet<object>(),
  depth = 0,
): number {
  if (value === null || value === undefined) return 4;

  switch (typeof value) {
    case 'boolean':
      return 4;
    case 'number':
      return 8;
    case 'bigint':
      return 16;
    case 'symbol':
      return 8;
    case 'function':
      return 64;
    case 'string':
      return Buffer.byteLength(value, 'utf8');
    case 'object': {
      const obj = value;
      if (visited.has(obj) || depth > MAX_ESTIMATE_DEPTH) {
        return 8;
      }
      visited.add(obj);

      if (
        Buffer.isBuffer(obj) ||
        ArrayBuffer.isView(obj) ||
        obj instanceof ArrayBuffer
      ) {
        return obj.byteLength;
      }
      if (obj instanceof Date) {
        return 16;
      }
      if (obj instanceof RegExp) {
        return Buffer.byteLength(obj.source, 'utf8') + 16;
      }
      if (Array.isArray(obj)) {
        let size = 32;
        for (let i = 0; i < obj.length; i++) {
          size += estimateValueSizeBytes(obj[i], visited, depth + 1);
        }
        return size;
      }
      if (obj instanceof Map) {
        let size = 32;
        for (const [k, v] of obj.entries()) {
          size +=
            estimateValueSizeBytes(k, visited, depth + 1) +
            estimateValueSizeBytes(v, visited, depth + 1);
        }
        return size;
      }
      if (obj instanceof Set) {
        let size = 32;
        for (const item of obj.values()) {
          size += estimateValueSizeBytes(item, visited, depth + 1);
        }
        return size;
      }

      // For Mongoose documents, measure the underlying plain data (`_doc`) rather than
      // traversing internal `$__` schema/connection references.
      const maybeDoc = obj as { toObject?: unknown; _doc?: unknown };
      if (
        typeof maybeDoc.toObject === 'function' &&
        maybeDoc._doc &&
        typeof maybeDoc._doc === 'object'
      ) {
        return estimateValueSizeBytes(maybeDoc._doc, visited, depth + 1);
      }

      let size = 32;
      const keys = Object.keys(obj);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        size += Buffer.byteLength(key, 'utf8');
        try {
          size += estimateValueSizeBytes(
            (obj as Record<string, unknown>)[key],
            visited,
            depth + 1,
          );
        } catch {
          size += 8;
        }
      }
      return size;
    }
    default:
      return 8;
  }
}

/**
 * Map-compatible in-memory LRU cache bounded by total byte size (default 512 MB).
 * When inserting an entry pushes the total size past `maxBytes`, expired entries are
 * purged first and then the oldest (least-recently-used) entries are automatically removed
 * until the cache is back within the limit.
 */
export class BoundedMemoryCacheMap<K = string, V = any> implements Map<K, V> {
  private readonly maxBytes: number;
  private readonly cacheName: string;
  private readonly budget?: SharedCacheBudget;
  private readonly logger = new Logger(BoundedMemoryCacheMap.name);
  private readonly store = new Map<K, CacheRecord<V>>();
  private totalBytes = 0;
  private localSeq = 0;

  constructor(options: BoundedMemoryCacheOptions = {}) {
    const requestedMax = options.maxBytes ?? DEFAULT_CACHE_MAX_BYTES;
    if (!Number.isFinite(requestedMax) || requestedMax <= 0) {
      throw new RangeError(
        `Cache maxBytes must be a positive finite number, received: ${requestedMax}`,
      );
    }
    this.maxBytes = Math.floor(requestedMax);
    this.cacheName = options.name || 'MemoryCache';
    this.budget = options.budget;
    this.budget?.register(this);
  }

  get [Symbol.toStringTag](): string {
    return 'BoundedMemoryCacheMap';
  }

  get size(): number {
    return this.store.size;
  }

  get currentBytes(): number {
    return this.totalBytes;
  }

  get maxSizeBytes(): number {
    return this.maxBytes;
  }

  getStats(): { entries: number; bytes: number; maxBytes: number } {
    return {
      entries: this.store.size,
      bytes: this.totalBytes,
      maxBytes: this.maxBytes,
    };
  }

  has(key: K): boolean {
    const entry = this.store.get(key);
    if (!entry) return false;
    if (this.isExpired(entry)) {
      this.delete(key);
      return false;
    }
    return true;
  }

  get(key: K): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (this.isExpired(entry)) {
      this.delete(key);
      return undefined;
    }

    // Refresh recency so the least-recently-used ("last old") entry stays at the front.
    entry.lastUsedSeq = this.nextSequence();
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: K, value: V, ttlMs?: number): this {
    if (this.store.has(key)) {
      this.delete(key);
    }

    const effectiveLimit = this.budget
      ? Math.min(this.maxBytes, this.budget.maxSizeBytes)
      : this.maxBytes;
    const entryBytes =
      estimateValueSizeBytes(key) + estimateValueSizeBytes(value);
    if (entryBytes > effectiveLimit) {
      this.logger.warn(
        `[${this.cacheName}] Skipping cache entry (${entryBytes} bytes) because it exceeds the ${this.formatMb(effectiveLimit)} limit`,
      );
      this.evictIfNeeded();
      this.budget?.enforceBudget();
      return this;
    }

    const expiresAt =
      typeof ttlMs === 'number' && Number.isFinite(ttlMs) && ttlMs > 0
        ? Date.now() + ttlMs
        : undefined;

    this.store.set(key, {
      value,
      bytes: entryBytes,
      lastUsedSeq: this.nextSequence(),
      expiresAt,
    });
    this.totalBytes += entryBytes;
    this.evictIfNeeded();
    this.budget?.enforceBudget();

    return this;
  }

  delete(key: K): boolean {
    const entry = this.store.get(key);
    if (!entry) return false;
    this.store.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
    return true;
  }

  clear(): void {
    this.store.clear();
    this.totalBytes = 0;
  }

  *keys(): MapIterator<K> {
    yield* this.store.keys();
  }

  *values(): MapIterator<V> {
    for (const entry of this.store.values()) {
      yield entry.value;
    }
  }

  *entries(): MapIterator<[K, V]> {
    for (const [key, entry] of this.store.entries()) {
      yield [key, entry.value];
    }
  }

  [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }

  forEach(
    callbackfn: (value: V, key: K, map: Map<K, V>) => void,
    thisArg?: any,
  ): void {
    for (const [key, entry] of this.store.entries()) {
      callbackfn.call(thisArg, entry.value, key, this);
    }
  }

  peekOldestSequence(): number | undefined {
    const first = this.store.values().next();
    return first.done ? undefined : first.value.lastUsedSeq;
  }

  evictOldest(): number {
    const oldest = this.store.entries().next();
    if (oldest.done) return 0;
    const [oldestKey, oldestEntry] = oldest.value;
    this.store.delete(oldestKey);
    this.totalBytes = Math.max(0, this.totalBytes - oldestEntry.bytes);
    return oldestEntry.bytes;
  }

  purgeExpired(
    now = Date.now(),
    stopAtBytes?: number,
  ): { count: number; freedBytes: number } {
    let count = 0;
    let freedBytes = 0;
    for (const [key, entry] of this.store.entries()) {
      if (this.isExpired(entry, now)) {
        this.store.delete(key);
        this.totalBytes = Math.max(0, this.totalBytes - entry.bytes);
        count++;
        freedBytes += entry.bytes;
      }
      if (stopAtBytes !== undefined && this.totalBytes <= stopAtBytes) break;
    }
    return { count, freedBytes };
  }

  private nextSequence(): number {
    return this.budget ? this.budget.nextSequence() : ++this.localSeq;
  }

  private isExpired(entry: CacheRecord<V>, now = Date.now()): boolean {
    return entry.expiresAt !== undefined && now > entry.expiresAt;
  }

  private evictIfNeeded(): void {
    if (this.totalBytes <= this.maxBytes) return;

    const purged = this.purgeExpired(Date.now(), this.maxBytes);

    let evictedOldest = 0;
    let freedBytes = 0;
    while (this.totalBytes > this.maxBytes && this.store.size > 0) {
      const freed = this.evictOldest();
      if (freed <= 0 && this.store.size === 0) break;
      evictedOldest++;
      freedBytes += freed;
    }

    if (evictedOldest > 0 || purged.count > 0) {
      this.logger.log(
        `[${this.cacheName}] Cache crossed ${this.formatMb(this.maxBytes)} limit: purged ${purged.count} expired and evicted ${evictedOldest} oldest entries (${this.formatMb(freedBytes)} freed, current size ${this.formatMb(this.totalBytes)})`,
      );
    }
  }

  private formatMb(bytes: number): string {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
}

/**
 * Creates a Keyv instance backed by a size-bounded in-memory cache (512 MB default)
 * with serialization disabled to match cache-manager's default in-memory behavior.
 */
export function createBoundedKeyvStore(
  options: BoundedMemoryCacheOptions & { namespace?: string } = {},
) {
  const store = new BoundedMemoryCacheMap<string, any>({
    maxBytes: options.maxBytes ?? DEFAULT_CACHE_MAX_BYTES,
    name: options.name ?? 'GlobalCache',
    budget: options.budget,
  });
  return createKeyv(
    store,
    options.namespace ? { namespace: options.namespace } : undefined,
  );
}
