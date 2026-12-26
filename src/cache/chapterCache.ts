import type { BookDetail, Chapter } from '../../shared/types';
import { api } from '../api';
import { isCacheableImageUrl, warmImageCache } from './mediaCache';

/**
 * Persistent IndexedDB cache for chapter content so reading works smoothly
 * offline and turning into the next chapter has zero network latency.
 */

const DB_NAME = 'goread-chapters';
const DB_VERSION = 1;
const STORE = 'chapters';

interface StoredChapter {
  key: string;
  bookId: string;
  index: number;
  chapter: Chapter;
  cachedAt: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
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
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex('bookId', 'bookId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function chapterKey(bookId: string, index: number): string {
  return `${bookId}:${index}`;
}

export async function getCachedChapter(bookId: string, index: number): Promise<Chapter | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(chapterKey(bookId, index)) as IDBRequest<StoredChapter | undefined>;
      req.onsuccess = () => resolve(req.result?.chapter ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putCachedChapter(chapter: Chapter): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const record: StoredChapter = {
        key: chapterKey(chapter.bookId, chapter.index),
        bookId: chapter.bookId,
        index: chapter.index,
        chapter,
        cachedAt: Date.now(),
      };
      tx.objectStore(STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedChapterIndices(bookId: string): Promise<Set<number>> {
  const db = await openDb();
  if (!db) return new Set();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const index = tx.objectStore(STORE).index('bookId');
      const req = index.getAll(IDBKeyRange.only(bookId)) as IDBRequest<StoredChapter[]>;
      req.onsuccess = () => {
        const set = new Set<number>();
        for (const item of req.result ?? []) set.add(item.index);
        resolve(set);
      };
      req.onerror = () => resolve(new Set());
    } catch {
      resolve(new Set());
    }
  });
}

export async function getCachedChapterCount(bookId: string): Promise<number> {
  return (await getCachedChapterIndices(bookId)).size;
}

export async function evictBookChapters(bookId: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const req = store.index('bookId').getAllKeys(IDBKeyRange.only(bookId));
      req.onsuccess = () => {
        for (const key of req.result ?? []) store.delete(key);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearChapterCache(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function extractImageUrls(html: string): string[] {
  const urls: string[] = [];
  const regex = /\bsrc=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    if (isCacheableImageUrl(match[1])) urls.push(match[1]);
  }
  return urls;
}

/**
 * Quietly prefetch a single chapter (and its illustrations) into IndexedDB if
 * it is not already cached. Used to warm the next 1-2 chapters while reading.
 */
export async function prefetchChapter(bookId: string, index: number): Promise<void> {
  if (index < 0) return;
  const existing = await getCachedChapter(bookId, index);
  if (existing) return;
  try {
    const { chapter } = await api.getChapter(bookId, index);
    await putCachedChapter(chapter);
    const urls = extractImageUrls(chapter.html);
    for (const url of urls.slice(0, 12)) {
      await warmImageCache(url);
    }
  } catch {
    // Best-effort background prefetch.
  }
}

/**
 * Download all uncached chapters (and inline illustrations) of a flow book
 * sequentially so it stays gentle on low-memory 2C2G servers.
 */
export async function downloadBookOffline(
  book: BookDetail,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ cached: number; total: number }> {
  const total = book.chapters.length;
  if (total === 0) return { cached: 0, total: 0 };
  const existing = await getCachedChapterIndices(book.id);
  let cached = existing.size;
  onProgress?.(cached, total);

  for (let idx = 0; idx < total; idx++) {
    if (signal?.aborted) break;
    if (existing.has(idx)) continue;
    const { chapter } = await api.getChapter(book.id, idx);
    await putCachedChapter(chapter);
    for (const url of extractImageUrls(chapter.html)) {
      if (signal?.aborted) break;
      await warmImageCache(url);
    }
    cached += 1;
    onProgress?.(cached, total);
  }
  return { cached, total };
}
