/** Tiny, failure-tolerant helpers around localStorage. */
import { clearChapterCache } from './chapterCache';
import { clearMediaCache, isCacheableImageUrl, resolveCachedImage } from './mediaCache';
import { restoreChapterMarkup } from '../reader/chapterMarkup';

export function readLocalJson<T>(key: string, fallback: T, validate?: (value: unknown) => value is T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (validate && !validate(parsed)) return fallback;
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function writeLocalJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota exceeded or storage disabled: the app keeps working in memory.
  }
}

export function removeLocalItem(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

/**
 * Remove cached reading content when the owner logs out or the session ends.
 * The stable browser/device identifier is kept so sync-device history stays
 * meaningful; books, reading positions, notes caches and preferences are removed.
 */
export async function clearLocalReadingCache(): Promise<void> {
  try {
    const doomed: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key && key.startsWith('goread.') && !key.startsWith('goread.device.')) doomed.push(key);
    }
    for (const key of doomed) localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable in private contexts; nothing else to clear.
  }
  await clearMediaCache();
  await clearChapterCache();
}

/**
 * Prepare chapter HTML for mounting: restore inline footnote styling for
 * chapters stored by older releases, then paint cached illustrations from
 * blob URLs where possible.
 */
export async function hydrateChapterImages(html: string): Promise<string> {
  if (typeof document === 'undefined') return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  restoreChapterMarkup(template.content);
  const images = Array.from(template.content.querySelectorAll('img'));
  if (!images.length) return template.innerHTML;
  await Promise.all(
    images.map(async (image) => {
      const src = image.getAttribute('src') ?? '';
      if (!isCacheableImageUrl(src)) return;
      try {
        const resolved = await resolveCachedImage(src);
        if (resolved !== src) {
          image.setAttribute('src', resolved);
          image.setAttribute('data-goread-src', src);
          image.setAttribute('data-local-cache', 'hit');
          image.setAttribute('loading', 'eager');
        } else {
          image.setAttribute('data-local-cache', 'warming');
        }
      } catch {
        // Keep the original network URL as a transparent fallback.
      }
    }),
  );
  return template.innerHTML;
}
