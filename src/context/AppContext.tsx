import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_PREFERENCES,
  type Book,
  type Preferences,
  type SyncEvent,
} from '../../shared/types';
import { api, device, subscribeSync } from '../api';
import { readLocalJson, writeLocalJson } from '../cache/localStore';
import { evictBookChapters } from '../cache/chapterCache';
import { evictBookMedia } from '../cache/mediaCache';

const BOOKS_CACHE_KEY = 'goread.books.cache.v2';
const PREFS_CACHE_KEY = 'goread.preferences.cache.v2';

interface CachedPreferences {
  preferences: Preferences;
  pending: boolean;
  updatedAt: number;
}

function readInitialBooks(): Book[] {
  const cached = readLocalJson<Book[]>(BOOKS_CACHE_KEY, [], Array.isArray);
  return cached.filter((book) => Boolean(book && typeof book.id === 'string' && typeof book.title === 'string'));
}

function readInitialPreferences(): { preferences: Preferences; pending: Preferences | null } {
  const cached = readLocalJson<Partial<CachedPreferences> | null>(PREFS_CACHE_KEY, null);
  if (!cached || typeof cached !== 'object' || !cached.preferences || typeof cached.preferences !== 'object') {
    return { preferences: { ...DEFAULT_PREFERENCES }, pending: null };
  }
  const stored = cached.preferences as Partial<Preferences>;
  const merged: Preferences = {
    ...DEFAULT_PREFERENCES,
    ...stored,
    // Pre-dark cached preferences inherit the new dark default once.
    readerTheme:
      stored.themeRevision === DEFAULT_PREFERENCES.themeRevision && stored.readerTheme
        ? stored.readerTheme
        : DEFAULT_PREFERENCES.readerTheme,
    themeRevision: DEFAULT_PREFERENCES.themeRevision,
  };
  return { preferences: merged, pending: cached.pending ? merged : null };
}

export type ToastKind = 'success' | 'error' | 'info' | 'warning';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface AppContextValue {
  books: Book[];
  booksLoading: boolean;
  booksError: string | null;
  refreshBooks: () => Promise<void>;
  upsertBook: (book: Book, prepend?: boolean) => void;
  removeBook: (id: string) => void;
  preferences: Preferences;
  updatePreferences: (patch: Partial<Preferences>) => void;
  resetPreferences: () => void;
  preferencesSyncState: 'idle' | 'saving' | 'saved' | 'error';
  syncStatus: 'connected' | 'reconnecting';
  lastSyncAt: number | null;
  deviceId: string;
  deviceName: string;
  toasts: ToastItem[];
  toast: (message: string, kind?: ToastKind, options?: { actionLabel?: string; onAction?: () => void }) => void;
  dismissToast: (id: number) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function sortByRecent(books: Book[]): Book[] {
  return [...books].sort((a, b) => {
    const at = a.lastReadAt ?? a.addedAt;
    const bt = b.lastReadAt ?? b.addedAt;
    return bt.localeCompare(at);
  });
}

export function AppProvider({ children }: { children: ReactNode }) {
  const initialBooksRef = useRef<Book[] | null>(null);
  if (initialBooksRef.current === null) initialBooksRef.current = readInitialBooks();
  const initialPrefsRef = useRef<{ preferences: Preferences; pending: Preferences | null } | null>(null);
  if (initialPrefsRef.current === null) initialPrefsRef.current = readInitialPreferences();

  const [books, setBooks] = useState<Book[]>(initialBooksRef.current);
  const [booksLoading, setBooksLoading] = useState(initialBooksRef.current.length === 0);
  const [booksError, setBooksError] = useState<string | null>(null);
  const [preferences, setPreferencesState] = useState<Preferences>(initialPrefsRef.current.preferences);
  const [syncStatus, setSyncStatus] = useState<'connected' | 'reconnecting'>('reconnecting');
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(1);
  const toastTimers = useRef(new Map<number, number>());
  const preferencesRef = useRef<Preferences>(initialPrefsRef.current.preferences);
  const prefTimerRef = useRef<number | null>(null);
  const prefPendingRef = useRef<Preferences | null>(initialPrefsRef.current.pending);
  const prefInFlightRef = useRef(false);
  const prefInFlightPayloadRef = useRef<Preferences | null>(null);
  const prefRetryDelayRef = useRef(0);
  const [preferencesSyncState, setPreferencesSyncState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const lastFetchRef = useRef(0);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const timer = toastTimers.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      toastTimers.current.delete(id);
    }
  }, []);

  const toast = useCallback(
    (message: string, kind: ToastKind = 'info', options?: { actionLabel?: string; onAction?: () => void }) => {
      const id = toastIdRef.current++;
      setToasts((prev) => [...prev.slice(-2), { id, kind, message, ...options }]);
      const duration = options?.actionLabel ? 6500 : kind === 'error' ? 5200 : 3600;
      const timer = window.setTimeout(() => dismissToast(id), duration);
      toastTimers.current.set(id, timer);
    },
    [dismissToast],
  );

  const refreshBooks = useCallback(async () => {
    try {
      const { books: list } = await api.listBooks();
      setBooks(sortByRecent(list));
      setBooksError(null);
      lastFetchRef.current = Date.now();
    } catch (error) {
      const message = error instanceof Error ? error.message : '书库加载失败';
      setBooksError(message);
    } finally {
      setBooksLoading(false);
    }
  }, []);

  // Persist the shelf snapshot locally for instant boots and offline viewing.
  useEffect(() => {
    writeLocalJson(BOOKS_CACHE_KEY, books);
  }, [books]);

  const upsertBook = useCallback((book: Book, prepend = false) => {
    setBooks((prev) => {
      const index = prev.findIndex((b) => b.id === book.id);
      if (index >= 0) {
        const next = [...prev];
        next[index] = book;
        return next;
      }
      return prepend ? [book, ...prev] : [book, ...prev];
    });
  }, []);

  const removeBook = useCallback((id: string) => {
    setBooks((prev) => prev.filter((b) => b.id !== id));
    void evictBookMedia(id);
    void evictBookChapters(id);
  }, []);

  const flushPreferencesRef = useRef<() => Promise<void>>(async () => undefined);
  const schedulePreferences = useCallback((delay = 220) => {
    if (prefTimerRef.current !== null) window.clearTimeout(prefTimerRef.current);
    prefTimerRef.current = window.setTimeout(() => {
      prefTimerRef.current = null;
      void flushPreferencesRef.current();
    }, delay);
  }, []);

  const flushPreferences = useCallback(async () => {
    if (prefInFlightRef.current) return;
    const pending = prefPendingRef.current;
    if (!pending) return;
    prefPendingRef.current = null;
    prefInFlightRef.current = true;
    prefInFlightPayloadRef.current = pending;
    setPreferencesSyncState('saving');
    try {
      await api.savePreferences(pending);
      prefInFlightRef.current = false;
      prefInFlightPayloadRef.current = null;
      prefRetryDelayRef.current = 0;
      if (prefPendingRef.current) {
        // Another change arrived while this request was in flight; keep the
        // newest optimistic value and send it immediately.
        if (prefTimerRef.current === null) schedulePreferences(0);
      } else {
        const record: CachedPreferences = { preferences: pending, pending: false, updatedAt: Date.now() };
        writeLocalJson(PREFS_CACHE_KEY, record);
        setPreferencesSyncState('saved');
      }
    } catch {
      prefInFlightRef.current = false;
      prefInFlightPayloadRef.current = null;
      // Only restore the failed payload if the user has not queued something newer.
      if (!prefPendingRef.current) prefPendingRef.current = pending;
      setPreferencesSyncState('error');
      const delay = Math.min(
        30_000,
        prefRetryDelayRef.current ? prefRetryDelayRef.current * 2 : 1_500,
      );
      prefRetryDelayRef.current = delay;
      if (prefTimerRef.current === null) schedulePreferences(delay);
    }
  }, [schedulePreferences]);
  flushPreferencesRef.current = flushPreferences;

  const updatePreferences = useCallback(
    (patch: Partial<Preferences>) => {
      const next = { ...preferencesRef.current, ...patch };
      preferencesRef.current = next;
      setPreferencesState(next);
      prefPendingRef.current = next;
      const record: CachedPreferences = { preferences: next, pending: true, updatedAt: Date.now() };
      writeLocalJson(PREFS_CACHE_KEY, record);
      prefRetryDelayRef.current = 0;
      schedulePreferences();
    },
    [schedulePreferences],
  );

  const resetPreferences = useCallback(() => {
    preferencesRef.current = { ...DEFAULT_PREFERENCES };
    setPreferencesState({ ...DEFAULT_PREFERENCES });
    prefPendingRef.current = { ...DEFAULT_PREFERENCES };
    const record: CachedPreferences = { preferences: { ...DEFAULT_PREFERENCES }, pending: true, updatedAt: Date.now() };
    writeLocalJson(PREFS_CACHE_KEY, record);
    prefRetryDelayRef.current = 0;
    schedulePreferences();
  }, [schedulePreferences]);

  // Initial data load ---------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Preferences changed while the previous tab was offline: persist the
      // local pending value even if refreshing the shelf is slow.
      if (prefPendingRef.current) schedulePreferences(60);
      await refreshBooks();
      try {
        const { preferences: prefs } = await api.getPreferences();
        if (
          !cancelled &&
          !prefPendingRef.current &&
          !prefInFlightRef.current &&
          prefTimerRef.current === null
        ) {
          preferencesRef.current = { ...DEFAULT_PREFERENCES, ...prefs };
          setPreferencesState({ ...DEFAULT_PREFERENCES, ...prefs });
          setPreferencesSyncState('saved');
          const record: CachedPreferences = {
            preferences: { ...DEFAULT_PREFERENCES, ...prefs },
            pending: false,
            updatedAt: Date.now(),
          };
          writeLocalJson(PREFS_CACHE_KEY, record);
        }
      } catch {
        // Defaults remain usable if preferences can't be fetched.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshBooks, schedulePreferences]);

  // Realtime sync -------------------------------------------------------------
  useEffect(() => {
    const unsubscribe = subscribeSync({
      onStatus: (status) => setSyncStatus(status),
      onEvent: (event: SyncEvent) => {
        setLastSyncAt(Date.now());
        if (event.type === 'book.added' || event.type === 'book.updated') {
          const book = event.payload.book as Book | undefined;
          if (book?.id) upsertBook(book);
        } else if (event.type === 'book.deleted') {
          const id = (event.payload.bookId as string | undefined) ?? event.bookId;
          if (id) removeBook(id);
        } else if (event.type === 'progress.updated') {
          const book = event.payload.book as Book | undefined;
          if (book?.id) upsertBook(book);
        } else if (event.type === 'preferences.updated' && event.deviceId !== device.id) {
          const remote = event.payload.preferences as Preferences | undefined;
          if (
            remote &&
            prefTimerRef.current === null &&
            !prefInFlightRef.current &&
            !prefPendingRef.current
          ) {
            const merged = { ...DEFAULT_PREFERENCES, ...remote };
            preferencesRef.current = merged;
            setPreferencesState(merged);
            setPreferencesSyncState('saved');
            const record: CachedPreferences = { preferences: merged, pending: false, updatedAt: Date.now() };
            writeLocalJson(PREFS_CACHE_KEY, record);
          }
        }
        window.dispatchEvent(new CustomEvent<SyncEvent>('goread:sync', { detail: event }));
      },
      onReconnect: () => {
        void refreshBooks();
        // Notify pages whose open view could not receive missed live events.
        window.dispatchEvent(new Event('goread:sync-resync'));
        if (prefPendingRef.current) {
          schedulePreferences(0);
        } else if (prefTimerRef.current === null && !prefInFlightRef.current) {
          api
            .getPreferences()
            .then(({ preferences: prefs }) => {
              if (prefTimerRef.current === null && !prefInFlightRef.current && !prefPendingRef.current) {
                const merged = { ...DEFAULT_PREFERENCES, ...prefs };
                preferencesRef.current = merged;
                setPreferencesState(merged);
                setPreferencesSyncState('saved');
                const record: CachedPreferences = { preferences: merged, pending: false, updatedAt: Date.now() };
                writeLocalJson(PREFS_CACHE_KEY, record);
              }
            })
            .catch(() => undefined);
        }
      },
    });
    return unsubscribe;
  }, [refreshBooks, removeBook, schedulePreferences, upsertBook]);

  // Refresh book metadata when returning from background after a long pause. ---
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFetchRef.current > 20_000) {
        void refreshBooks();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    const onOnline = () => void refreshBooks();
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [refreshBooks]);

  // Cleanup pending timers on unload.
  useEffect(() => {
    const onPageHide = () => {
      const pending = prefPendingRef.current ?? prefInFlightPayloadRef.current;
      if (pending && navigator.sendBeacon) {
        navigator.sendBeacon('/api/preferences', new Blob([JSON.stringify(pending)], { type: 'application/json' }));
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      for (const timer of toastTimers.current.values()) window.clearTimeout(timer);
      if (prefTimerRef.current !== null) window.clearTimeout(prefTimerRef.current);
    };
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      books,
      booksLoading,
      booksError,
      refreshBooks,
      upsertBook,
      removeBook,
      preferences,
      updatePreferences,
      resetPreferences,
      preferencesSyncState,
      syncStatus,
      lastSyncAt,
      deviceId: device.id,
      deviceName: device.name,
      toasts,
      toast,
      dismissToast,
    }),
    [
      books,
      booksLoading,
      booksError,
      refreshBooks,
      upsertBook,
      removeBook,
      preferences,
      updatePreferences,
      resetPreferences,
      preferencesSyncState,
      syncStatus,
      lastSyncAt,
      toasts,
      toast,
      dismissToast,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used within AppProvider');
  return value;
}

/** Subscribe to the window-level sync event bus from the app context. */
export function useSyncEvent(handler: (event: SyncEvent) => void): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const listener = (event: Event) => ref.current((event as CustomEvent<SyncEvent>).detail);
    window.addEventListener('goread:sync', listener);
    return () => window.removeEventListener('goread:sync', listener);
  }, []);
}
