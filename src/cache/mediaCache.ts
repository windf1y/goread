/**
 * Persistent local cache for book covers and extracted inline illustrations.
 *
 * The browser HTTP cache is useful but is still an implicit, disposable cache;
 * images would be fetched again after eviction or in private contexts. Here we
 * keep the actual blobs in IndexedDB so reopening a book or reloading the shelf
 * paints illustrations immediately, with the network strictly as a fallback.
 */

const DB_NAME = 'goread-media';
const DB_VERSION = 1;
const STORE = 'images';

interface StoredImage {
  url: string;
  blob: Blob;
  storedAt: number;
  bytes: number;
}

const COVER_PATH = /^\/api\/books\/([^/]+)\/cover$/;
const ASSET_PATH = /^\/api\/assets\/([^/]+)\/[^/]+$/;
const objectUrls = new Map<string, string>();
const resolvedCache = new Map<string, Promise<string>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDatabase(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'url' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function normalizeKey(src: string): string | null {
  try {
    const url = new URL(src, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    if (!COVER_PATH.test(url.pathname) && !ASSET_PATH.test(url.pathname)) return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

export function isCacheableImageUrl(src: string): boolean {
  return Boolean(src && normalizeKey(src));
}

async function readStored(key: string): Promise<Blob | null> {
  const db = await openDatabase();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).get(key) as IDBRequest<StoredImage | undefined>;
      request.onsuccess = () => resolve(request.result?.blob instanceof Blob ? request.result.blob : null);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function deleteKeys(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const db = await openDatabase();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const key of keys) store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function allKeys(): Promise<string[]> {
  const db = await openDatabase();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).getAllKeys();
      request.onsuccess = () => resolve((request.result as IDBValidKey[]).filter((key): key is string => typeof key === 'string'));
      request.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function writeStored(key: string, blob: Blob): Promise<void> {
  const db = await openDatabase();
  if (!db) return;
  // A replaced cover uses a new ?v= key; remove its older versions so the
  // local cache doesn't accumulate obsolete artwork.
  const path = key.split('?')[0];
  if (COVER_PATH.test(path)) {
    const stale = (await allKeys()).filter((item) => item !== key && item.split('?')[0] === path);
    await deleteKeys(stale);
    for (const old of stale) {
      const objectUrl = objectUrls.get(old);
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrls.delete(old);
      }
      resolvedCache.delete(old);
    }
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const value: StoredImage = { url: key, blob, storedAt: Date.now(), bytes: blob.size };
      tx.objectStore(STORE).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function fetchAndStore(key: string): Promise<string | null> {
  try {
    const response = await fetch(key, { credentials: 'same-origin' });
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.size || !blob.type.startsWith('image/')) return null;
    void writeStored(key, blob);
    const objectUrl = URL.createObjectURL(blob);
    objectUrls.set(key, objectUrl);
    resolvedCache.set(key, Promise.resolve(objectUrl));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('goread:media-cached', { detail: { url: key } }));
    return objectUrl;
  } catch {
    // Offline or server unavailable: fall back to the normal <img> request.
    return null;
  }
}

/**
 * Returns an object URL backed by the local IndexedDB cache when available.
 * On a cold cache the original URL is returned immediately (so the browser can
 * still paint progressively) while a background fetch stores the blob for the
 * next visit. Non-book images (remote/data URLs) pass through untouched.
 */
export function resolveCachedImage(src: string): Promise<string> {
  if (!isCacheableImageUrl(src)) return Promise.resolve(src);
  const key = normalizeKey(src)!;
  const existing = resolvedCache.get(key);
  if (existing) return existing;
  const loading = (async () => {
    const blob = await readStored(key);
    if (blob) {
      const existingObjectUrl = objectUrls.get(key);
      if (existingObjectUrl) return existingObjectUrl;
      const objectUrl = URL.createObjectURL(blob);
      objectUrls.set(key, objectUrl);
      return objectUrl;
    }
    // Warm the cache in the background; the first paint keeps the plain URL.
    void fetchAndStore(key);
    return src;
  })();
  resolvedCache.set(key, loading);
  return loading;
}

/** Explicitly cache a same-origin cover/asset URL (used for eager prefetch). */
export async function warmImageCache(src: string): Promise<void> {
  const key = normalizeKey(src);
  if (!key || resolvedCache.has(key)) return;
  const existing = await readStored(key);
  if (existing) {
    await resolveCachedImage(src);
    return;
  }
  resolvedCache.set(key, Promise.resolve(src));
  await fetchAndStore(key);
}

/** Remove every cached cover/illustration belonging to a deleted book. */
export async function evictBookMedia(bookId: string): Promise<void> {
  for (const [src, pending] of resolvedCache) {
    if (src.includes(`/api/books/${bookId}/`) || src.includes(`/api/assets/${bookId}/`)) {
      const value = await pending.catch(() => '');
      if (value.startsWith('blob:')) URL.revokeObjectURL(value);
      resolvedCache.delete(src);
    }
  }
  const keys = await allKeys();
  const doomed = keys.filter(
    (key) => key.includes(`/api/books/${bookId}/`) || key.includes(`/api/assets/${bookId}/`),
  );
  await deleteKeys(doomed);
}

/** Number of locally cached illustrations/covers (diagnostics + tests). */
export async function cachedImageCount(): Promise<number> {
  return (await allKeys()).length;
}

/**
 * Drop cached covers/illustrations (and their live Blob URLs) when a user logs
 * out. The IndexedDB connection stays usable for the next logged-in session.
 */
export async function clearMediaCache(): Promise<void> {
  for (const objectUrl of objectUrls.values()) URL.revokeObjectURL(objectUrl);
  objectUrls.clear();
  resolvedCache.clear();
  await deleteKeys(await allKeys());
}
