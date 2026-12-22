import { useCallback, useEffect, useRef, useState } from 'react';
import type { Book, ProgressPayload } from '../../shared/types';
import { api, deviceHeaders } from '../api';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/**
 * Serialises progress writes so an older, slower request can never overwrite a
 * newer reading position. While one request is in flight, only the newest
 * pending payload is kept and sent next. Failures retry with backoff and are
 * also flushed with `keepalive` when the tab closes or goes to the background.
 */
export function useProgressSaver(bookId: string, onServerBook: (book: Book) => void) {
  const [syncState, setSyncState] = useState<SaveState>('idle');
  const pendingRef = useRef<ProgressPayload | null>(null);
  const inFlightPayloadRef = useRef<ProgressPayload | null>(null);
  const inFlightRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const retryDelayRef = useRef(0);
  const epochRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const onServerBookRef = useRef(onServerBook);
  onServerBookRef.current = onServerBook;
  const performRef = useRef<() => Promise<void>>(async () => undefined);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const schedule = useCallback((delay: number) => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void performRef.current();
    }, Math.max(0, delay));
  }, []);

  const perform = useCallback(async () => {
    if (inFlightRef.current) return;
    const payload = pendingRef.current;
    if (!payload) return;
    pendingRef.current = null;
    inFlightRef.current = true;
    inFlightPayloadRef.current = payload;
    const epoch = epochRef.current;
    const controller = new AbortController();
    controllerRef.current = controller;
    if (mountedRef.current) setSyncState('saving');
    let failed = false;
    try {
      const { book: updated } = await api.saveProgress(bookId, payload, controller.signal);
      retryDelayRef.current = 0;
      if (epoch === epochRef.current && !pendingRef.current) {
        onServerBookRef.current(updated);
        if (mountedRef.current) setSyncState('saved');
      }
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') {
        return;
      }
      failed = true;
      // Only keep the failed payload if the user has not already queued a newer one.
      if (!pendingRef.current) pendingRef.current = payload;
      if (mountedRef.current) setSyncState('error');
    } finally {
      controllerRef.current = null;
      inFlightPayloadRef.current = null;
      inFlightRef.current = false;
      if (failed && pendingRef.current && timerRef.current === null) {
        retryDelayRef.current = Math.min(30_000, Math.max(2_000, retryDelayRef.current ? retryDelayRef.current * 2 : 2_000));
        schedule(retryDelayRef.current);
      } else if (pendingRef.current && timerRef.current === null) {
        // A queue attempt arrived while this request was in flight; send the latest now.
        schedule(0);
      }
    }
  }, [bookId, schedule]);
  performRef.current = perform;

  const queueSave = useCallback(
    (payload: ProgressPayload, delay = 500) => {
      pendingRef.current = payload;
      if (mountedRef.current) setSyncState('saving');
      schedule(delay);
    },
    [schedule],
  );

  const cancelPendingSave = useCallback(() => {
    clearTimer();
    pendingRef.current = null;
    epochRef.current++;
    const controller = controllerRef.current;
    if (controller) {
      try {
        controller.abort();
      } catch {
        // ignore
      }
    }
  }, []);

  const markSynced = useCallback(() => {
    retryDelayRef.current = 0;
    if (mountedRef.current) setSyncState('saved');
  }, []);

  const hasPending = useCallback(
    () => pendingRef.current !== null || inFlightPayloadRef.current !== null,
    [],
  );

  /** Skip any debounce/retry wait and try sending the newest payload now. */
  const flushNow = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    void performRef.current();
  }, []);

  const flushOnExit = useCallback(() => {
    clearTimer();
    const payload = pendingRef.current ?? inFlightPayloadRef.current;
    pendingRef.current = null;
    if (!payload) return;
    try {
      void fetch(`/api/books/${bookId}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...deviceHeaders() },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // Best effort only when the page is going away.
    }
  }, [bookId]);

  useEffect(() => {
    mountedRef.current = true;
    const onPageHide = () => flushOnExit();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushOnExit();
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      flushOnExit();
      const controller = controllerRef.current;
      try {
        controller?.abort();
      } catch {
        // ignore
      }
    };
  }, [flushOnExit]);

  return { syncState, queueSave, cancelPendingSave, markSynced, hasPending, flushNow };
}
