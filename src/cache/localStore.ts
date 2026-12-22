/** Tiny, failure-tolerant helpers around localStorage. */
import { isCacheableImageUrl, resolveCachedImage } from './mediaCache';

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

/** Rewrite chapter HTML so cached illustrations are painted from blob URLs. */
export async function hydrateChapterImages(html: string): Promise<string> {
  if (!html.includes('<img') || typeof document === 'undefined') return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  const images = Array.from(template.content.querySelectorAll('img'));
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
