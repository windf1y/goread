import type { ProgressPayload } from '../../shared/types';

/**
 * Local-first reading position.
 *
 * Every page turn / chapter jump is written here synchronously before any
 * network request starts. If the connection is slow, the tab is closed or the
 * process is killed, the next visit can still resume at the exact last place.
 * A record stays `dirty` until the server acknowledges that exact payload.
 */
export interface CachedProgress extends ProgressPayload {
  updatedAt: number;
  dirty: boolean;
}

const PREFIX = 'goread.progress.v3.';

function keyFor(bookId: string): string {
  return `${PREFIX}${bookId}`;
}

export function readLocalProgress(bookId: string): CachedProgress | null {
  try {
    const raw = localStorage.getItem(keyFor(bookId));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<CachedProgress>;
    if (!value || typeof value !== 'object' || typeof value.updatedAt !== 'number') return null;
    return value as CachedProgress;
  } catch {
    return null;
  }
}

/** The last local position that the server has not confirmed yet. */
export function readDirtyLocalProgress(bookId: string): CachedProgress | null {
  const cached = readLocalProgress(bookId);
  return cached?.dirty ? cached : null;
}

export function writeLocalProgress(bookId: string, payload: ProgressPayload, dirty: boolean): void {
  try {
    const cached: CachedProgress = {
      ...payload,
      updatedAt: Date.now(),
      dirty,
    };
    localStorage.setItem(keyFor(bookId), JSON.stringify(cached));
  } catch {
    // Storage disabled/full: server sync still works as before.
  }
}

export function markLocalProgressClean(bookId: string, payload: ProgressPayload): void {
  writeLocalProgress(bookId, payload, false);
}

export function clearLocalProgress(bookId: string): void {
  try {
    localStorage.removeItem(keyFor(bookId));
  } catch {
    // ignore
  }
}
