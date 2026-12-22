import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudCheck,
  CloudOff,
  ListTree,
  LoaderCircle,
  Maximize2,
  Minimize2,
  NotebookPen,
  RotateCcw,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import type {
  Book,
  BookDetail,
  Chapter,
  FontFamilyKey,
  SearchResult,
  SyncEvent,
} from '../../shared/types';
import { ApiError, api } from '../api';
import { hydrateChapterImages } from '../cache/localStore';
import { useApp } from '../context/AppContext';
import { cn, formatPercent, isTypingTarget, localDay } from '../utils';
import { BookmarksPanel, type ReaderLocation } from './BookmarksPanel';
import { readDirtyLocalProgress } from './progressCache';
import { ReaderSettingsPanel } from './ReaderSettingsPanel';
import { useProgressSaver, type SaveState } from './useProgressSaver';
import { useWakeLock } from './useWakeLock';

const FONT_STACKS: Record<FontFamilyKey, string> = {
  serif:
    '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", Georgia, "Times New Roman", serif',
  sans:
    '"PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei", "Noto Sans SC", system-ui, -apple-system, sans-serif',
  kai: '"LXGW WenKai", "Kaiti SC", "STKaiti", "KaiTi", "FangSong", "Noto Serif SC", serif',
};

type DrawerMode = 'toc' | 'search' | 'notes' | null;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function parseInitialLocation(book: BookDetail, atParam: string | null): { chapter: number; fraction: number } {
  const total = book.chapters.length;
  if (atParam) {
    const match = /^(\d+):([\d.]+)$/.exec(atParam);
    if (match) {
      const chapter = Number(match[1]);
      const fraction = clamp01(Number(match[2]));
      if (Number.isInteger(chapter) && chapter >= 0 && chapter < total) return { chapter, fraction };
    }
  }
  // An unacknowledged local position is newer than the server snapshot (the
  // tab may have been closed while offline). Resume there and let the initial
  // save below push it back to the server.
  const local = readDirtyLocalProgress(book.id);
  if (
    local &&
    typeof local.chapterIndex === 'number' &&
    typeof local.fraction === 'number' &&
    Number.isFinite(local.chapterIndex) &&
    Number.isFinite(local.fraction)
  ) {
    const chapter = Math.min(Math.max(0, Math.round(local.chapterIndex)), Math.max(0, total - 1));
    return { chapter, fraction: clamp01(local.fraction) };
  }
  const chapter = Math.min(Math.max(0, book.currentChapter), Math.max(0, total - 1));
  return { chapter, fraction: clamp01(book.currentFraction) };
}

function excerptAt(text: string | undefined, fraction: number): string {
  if (!text) return '';
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const center = Math.floor(clamp01(fraction) * Math.max(0, clean.length - 1));
  const start = Math.max(0, center - 18);
  const end = Math.min(clean.length, center + 104);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end).trim()}${end < clean.length ? '…' : ''}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightSnippet(snippet: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return snippet;
  const parts = snippet.split(new RegExp(`(${escapeRegExp(q)})`, 'ig'));
  return parts.map((part, index) =>
    part.toLowerCase() === q.toLowerCase() ? <mark key={index}>{part}</mark> : <span key={index}>{part}</span>,
  );
}

function SaveBadge({ state }: { state: SaveState }) {
  const text = state === 'saving' ? '同步中' : state === 'error' ? '重试中' : '已同步';
  return (
    <span className={cn('reader-save-badge', `is-${state}`)} title="已保存到本地并同步">
      {state === 'saving' ? (
        <LoaderCircle size={14} className="spin" />
      ) : state === 'error' ? (
        <CloudOff size={14} />
      ) : (
        <CloudCheck size={14} />
      )}
      <span>{text}</span>
    </span>
  );
}

function ChapterHeading({ chapter, index, total }: { chapter: Chapter; index: number; total: number }) {
  return (
    <header className="chapter-heading">
      <h1 className="chapter-heading-title">{chapter.title}</h1>
    </header>
  );
}

function TocPanel({
  book,
  currentIndex,
  currentProgress,
  onSelect,
}: {
  book: BookDetail;
  currentIndex: number;
  currentProgress: number;
  onSelect: (index: number) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>('.toc-item.is-active');
    active?.scrollIntoView({ block: 'center' });
  }, []);

  return (
    <div className="toc-panel">
      <div className="panel-summary">
        <span>{book.chapters.length} 个章节</span>
        <span>全书 {formatPercent(currentProgress)}</span>
      </div>
      <div className="toc-list" ref={listRef}>
        {book.chapters.map((item) => {
          const active = item.index === currentIndex;
          const done = item.index < currentIndex || (item.index === currentIndex && currentProgress >= 0.999);
          return (
            <button
              key={item.index}
              type="button"
              className={cn('toc-item', active && 'is-active', done && 'is-done')}
              onClick={() => onSelect(item.index)}
            >
              <span className="toc-item-index">{done && !active ? <Check size={13} /> : String(item.index + 1).padStart(2, '0')}</span>
              <span className="toc-item-text">
                <span className="toc-item-title">{item.title}</span>
                <small>{item.wordCount.toLocaleString('zh-CN')} 字</small>
              </span>
              {active && <span className="toc-item-marker" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SearchPanel({
  bookId,
  onJump,
}: {
  bookId: string;
  onJump: (chapterIndex: number, fraction: number) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      setTruncated(false);
      setSearched(false);
      setLoading(false);
      setError(null);
      return;
    }
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);
    const timer = window.setTimeout(() => {
      api
        .search(bookId, q)
        .then((res) => {
          if (seq !== seqRef.current) return;
          setResults(res.results);
          setTruncated(Boolean(res.truncated));
          setSearched(true);
        })
        .catch((err) => {
          if (seq !== seqRef.current) return;
          setError(err instanceof Error ? err.message : '搜索失败');
          setResults([]);
          setTruncated(false);
          setSearched(true);
        })
        .finally(() => {
          if (seq === seqRef.current) setLoading(false);
        });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [bookId, query]);

  const totalHits = useMemo(() => results.reduce((sum, item) => sum + item.occurrences, 0), [results]);

  return (
    <div className="search-panel">
      <div className="search-panel-input-wrap">
        <Search size={17} />
        <input
          ref={inputRef}
          type="search"
          placeholder="搜索全书内容…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="在本书中搜索"
        />
        {loading && <LoaderCircle size={16} className="spin search-panel-spinner" />}
        {!loading && query && (
          <button type="button" className="search-panel-clear" onClick={() => setQuery('')} aria-label="清空搜索">
            <X size={14} />
          </button>
        )}
      </div>
      {!query.trim() ? (
        <div className="panel-empty search-panel-empty">
          <div className="panel-empty-icon">
            <Search size={24} />
          </div>
          <h4>搜索全书</h4>
        </div>
      ) : searched && !loading && results.length === 0 ? (
        <div className="panel-empty search-panel-empty">
          <div className="panel-empty-icon">
            <Search size={22} />
          </div>
          <h4>没有找到“{query.trim()}”</h4>
        </div>
      ) : error ? (
        <div className="panel-empty search-panel-empty">
          <h4>搜索遇到问题</h4>
          <p>{error}</p>
        </div>
      ) : results.length > 0 ? (
        <>
          <div className="search-result-summary">
            {truncated ? (
              <>仅显示前 {results.length} 章（共 <b>{totalHits}</b> 处），请缩小关键词范围</>
            ) : (
              <><b>{totalHits}</b> 处匹配 · {results.length} 章</>
            )}
          </div>
          <div className="search-result-list">
            {results.map((result) => (
              <button
                key={`${result.chapterIndex}-${result.snippet.slice(0, 12)}`}
                type="button"
                className="search-result-item"
                onClick={() => onJump(result.chapterIndex, result.fraction)}
              >
                <div className="search-result-head">
                  <span className="search-result-chapter">
                    第 {result.chapterIndex + 1} 章 · {result.chapterTitle}
                  </span>
                  <span className="search-result-count">{result.occurrences} 处</span>
                </div>
                <p>{highlightSnippet(result.snippet, query.trim())}</p>
              </button>
            ))}
          </div>
        </>
      ) : loading ? (
        <div className="panel-loading">
          <LoaderCircle size={18} className="spin" /> 搜索中…
        </div>
      ) : null}
    </div>
  );
}

export function FlowReader({ book }: { book: BookDetail }) {
  const total = book.chapters.length;
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const {
    preferences: prefs,
    upsertBook,
    books,
    toast,
    deviceId,
  } = useApp();
  const liveBook: Book = books.find((item) => item.id === book.id) ?? book;

  const [initial] = useState(() => parseInitialLocation(book, searchParams.get('at')));
  const [chapterIndex, setChapterIndex] = useState(initial.chapter);
  const chapterIndexRef = useRef(initial.chapter);
  const [chapter, setChapter] = useState<Chapter | null>(null);
  const [loadingChapter, setLoadingChapter] = useState(true);
  const [chapterError, setChapterError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const requestSeqRef = useRef(0);

  const [drawer, setDrawer] = useState<DrawerMode>(null);
  const drawerRef = useRef<DrawerMode>(null);
  drawerRef.current = drawer;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsOpenRef = useRef(false);
  settingsOpenRef.current = settingsOpen;

  const currentFractionRef = useRef(initial.fraction);
  const [displayFraction, setDisplayFraction] = useState(initial.fraction);
  const [repositionNonce, setRepositionNonce] = useState(0);
  const [layout, setLayout] = useState({ width: 0, gap: 56, total: 1 });
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const [pageIndex, setPageIndex] = useState(0);
  const pageIndexRef = useRef(0);
  pageIndexRef.current = pageIndex;

  const [completed, setCompleted] = useState(false);
  const completedRef = useRef(false);
  completedRef.current = completed;
  const [isFullscreen, setIsFullscreen] = useState(false);

  const windowRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const programmaticUntilRef = useRef(0);
  const lastUiTickRef = useRef(0);
  const initialSavedRef = useRef(false);
  const pendingAnchorRef = useRef<string | null>(null);

  useWakeLock(prefs.keepScreenAwake);

  // ---------------------------------------------------------------------------
  // Progress persistence
  // ---------------------------------------------------------------------------
  const { syncState, queueSave, cancelPendingSave, markSynced, hasPending, flushNow } = useProgressSaver(
    book.id,
    upsertBook,
  );

  // ---------------------------------------------------------------------------
  // Chapter loading
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const seq = ++requestSeqRef.current;
    let cancelled = false;
    setLoadingChapter(true);
    setChapterError(null);
    setChapter(null);
    setCompleted(false);
    completedRef.current = false;
    pageIndexRef.current = 0;
    setPageIndex(0);
    const resetLayout = { ...layoutRef.current, total: 1 };
    layoutRef.current = resetLayout;
    setLayout(resetLayout);
    api
      .getChapter(book.id, chapterIndex)
      .then(async ({ chapter: loaded }) => {
        if (cancelled || seq !== requestSeqRef.current) return;
        // Swap illustrations that already live in IndexedDB for instant blob
        // URLs before the chapter is mounted, so opening a book again doesn't
        // re-download (or flash) its images.
        const html = await hydrateChapterImages(loaded.html).catch(() => loaded.html);
        if (cancelled || seq !== requestSeqRef.current) return;
        setChapter({ ...loaded, html });
        setLoadingChapter(false);
      })
      .catch((err) => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setChapterError(err instanceof Error ? err.message : '章节加载失败');
        setLoadingChapter(false);
      });
    return () => {
      cancelled = true;
    };
  }, [book.id, chapterIndex, reloadKey]);

  // Record that the book was opened (and preserve location from deep links).
  useEffect(() => {
    if (!chapter || initialSavedRef.current) return;
    initialSavedRef.current = true;
    queueSave(
      {
        chapterIndex: chapterIndexRef.current,
        fraction: Number(currentFractionRef.current.toFixed(4)),
      },
      120,
    );
  }, [chapter, queueSave]);

  // ---------------------------------------------------------------------------
  // Navigation actions
  // ---------------------------------------------------------------------------
  const loadLocation = useCallback(
    (targetChapter: number, targetFraction: number, opts: { save?: boolean } = {}) => {
      const idx = Math.min(total - 1, Math.max(0, Math.round(targetChapter)));
      const frac = clamp01(targetFraction);
      pendingAnchorRef.current = null;
      const sameChapter = idx === chapterIndexRef.current;
      chapterIndexRef.current = idx;
      currentFractionRef.current = frac;
      setDisplayFraction(frac);
      completedRef.current = false;
      setCompleted(false);
      setRepositionNonce((n) => n + 1);
      if (!sameChapter) {
        setChapterIndex(idx);
      }
      if (opts.save !== false) {
        queueSave({ chapterIndex: idx, fraction: Number(frac.toFixed(4)) }, 160);
      }
    },
    [queueSave, total],
  );
  const loadLocationRef = useRef(loadLocation);
  loadLocationRef.current = loadLocation;

  const markFinished = useCallback(() => {
    completedRef.current = true;
    setCompleted(true);
    currentFractionRef.current = 1;
    setDisplayFraction(1);
    queueSave({ chapterIndex: total - 1, fraction: 1, finished: true }, 100);
  }, [queueSave, total]);

  const goNextChapter = useCallback(() => {
    if (chapterIndexRef.current >= total - 1) markFinished();
    else loadLocation(chapterIndexRef.current + 1, 0);
  }, [loadLocation, markFinished, total]);

  const goPrevChapter = useCallback(() => {
    if (chapterIndexRef.current <= 0) {
      toast('已经是第一章了', 'info');
      return;
    }
    loadLocation(chapterIndexRef.current - 1, 1);
  }, [loadLocation, toast]);

  const setPagedPage = useCallback(
    (nextPage: number) => {
      const pagesTotal = layoutRef.current.total;
      const clamped = Math.min(pagesTotal - 1, Math.max(0, nextPage));
      const frac = pagesTotal > 1 ? clamped / (pagesTotal - 1) : 0;
      pageIndexRef.current = clamped;
      setPageIndex(clamped);
      const win = windowRef.current;
      if (win) {
        // scrollIntoView may have shifted this overflow-hidden window; page state is the source of truth.
        win.scrollLeft = 0;
        win.scrollTop = 0;
      }
      currentFractionRef.current = frac;
      setDisplayFraction(frac);
      queueSave(
        { chapterIndex: chapterIndexRef.current, fraction: Number(frac.toFixed(4)) },
        180,
      );
    },
    [queueSave],
  );

  /**
   * Jump to an element id inside the mounted chapter. Works for both the
   * column-translated paged layout and the native scroll container, and is
   * also used after following cross-document EPUB footnote links.
   */
  const locateAnchor = useCallback(
    (anchor: string): boolean => {
      const root = contentRef.current;
      if (!root || !anchor) return false;
      let element: HTMLElement | null = null;
      try {
        element =
          root.querySelector<HTMLElement>(`[id="${CSS.escape(anchor)}"]`) ??
          root.querySelector<HTMLElement>(`a[name="${CSS.escape(anchor)}"]`);
      } catch {
        return false;
      }
      if (!element) return false;
      if (prefs.readingMode === 'paged') {
        const win = windowRef.current;
        if (!win) return false;
        // Measure from the live DOM: when a freshly loaded chapter commits,
        // React's passive effect can run before the async layout state update
        // is observable, while CSS columns are already in their final shape.
        const width = Math.floor(win.clientWidth);
        if (width < 40) return false;
        const gap = width < 620 ? 30 : 56;
        const pagesTotal = Math.max(1, Math.round((root.scrollWidth + gap) / (width + gap)));
        if (pagesTotal <= 1) return true;
        const winRect = win.getBoundingClientRect();
        const elementRect = element.getBoundingClientRect();
        const currentOffset = pageIndexRef.current * (width + gap);
        const column = Math.floor((elementRect.left - winRect.left + currentOffset + 1) / (width + gap));
        setPagedPage(Math.min(pagesTotal - 1, Math.max(0, column)));
      } else {
        element.scrollIntoView({ block: 'center', behavior: 'auto' });
        const viewport = scrollRef.current;
        if (viewport) {
          const max = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
          const frac = max > 1 ? clamp01(viewport.scrollTop / max) : 0;
          programmaticUntilRef.current = performance.now() + 180;
          currentFractionRef.current = frac;
          setDisplayFraction(frac);
          queueSave(
            { chapterIndex: chapterIndexRef.current, fraction: Number(frac.toFixed(4)) },
            180,
          );
        }
      }
      return true;
    },
    [prefs.readingMode, queueSave, setPagedPage],
  );

  // A footnote link may point into another spine document. Once that chapter
  // is mounted and its columns are measured, continue to the referenced note.
  useEffect(() => {
    if (loadingChapter || !chapter || !pendingAnchorRef.current) return;
    const anchor = pendingAnchorRef.current;
    const frame = window.requestAnimationFrame(() => {
      if (pendingAnchorRef.current !== anchor) return;
      if (locateAnchor(anchor)) pendingAnchorRef.current = null;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [chapter, layout.total, layout.width, loadingChapter, locateAnchor]);

  const nextReadingPage = useCallback(() => {
    const pagesTotal = layoutRef.current.total;
    if (pageIndexRef.current < pagesTotal - 1) setPagedPage(pageIndexRef.current + 1);
    else goNextChapter();
  }, [goNextChapter, setPagedPage]);

  const prevReadingPage = useCallback(() => {
    if (pageIndexRef.current > 0) setPagedPage(pageIndexRef.current - 1);
    else if (chapterIndexRef.current > 0) loadLocation(chapterIndexRef.current - 1, 1);
    else toast('已经是第一页了', 'info');
  }, [loadLocation, setPagedPage, toast]);

  const restartBook = useCallback(() => {
    completedRef.current = false;
    setCompleted(false);
    loadLocation(0, 0, { save: true });
  }, [loadLocation]);

  // Remote device progress ------------------------------------------------------
  useEffect(() => {
    const onSync = (domEvent: Event) => {
      const event = (domEvent as CustomEvent<SyncEvent>).detail;
      if (event.deviceId === deviceId) return;
      if (event.type === 'book.deleted' && event.bookId === book.id) {
        toast('这本书已在其他设备上被删除', 'info');
        navigate('/', { replace: true });
        return;
      }
      if (event.type !== 'progress.updated' || event.bookId !== book.id) return;
      const remote = event.payload.book as Book | undefined;
      if (!remote) return;
      cancelPendingSave();
      markSynced();
      const targetChapter = Math.min(Math.max(0, remote.currentChapter), total - 1);
      const targetFraction = clamp01(remote.currentFraction);
      const samePosition =
        targetChapter === chapterIndexRef.current &&
        Math.abs(targetFraction - currentFractionRef.current) < 0.003;
      if (samePosition && !(remote.status === 'finished' && !completedRef.current)) return;
      loadLocationRef.current(targetChapter, targetFraction, { save: false });
      if (remote.status === 'finished' && targetChapter === total - 1) {
        completedRef.current = true;
        setCompleted(true);
      }
      const locationText =
        remote.status === 'finished' ? '已读完' : `第 ${targetChapter + 1} 章 · ${formatPercent(remote.progress)}`;
      toast(`已同步其他设备的进度：${locationText}`, 'info');
    };
    window.addEventListener('goread:sync', onSync);
    return () => window.removeEventListener('goread:sync', onSync);
  }, [book.id, cancelPendingSave, deviceId, markSynced, navigate, toast, total]);

  // After a dropped SSE connection, reconcile against the authoritative server
  // position once. Unsynced local input wins: flush it instead of rolling back.
  useEffect(() => {
    let disposed = false;
    const onResync = () => {
      if (hasPending()) {
        flushNow();
        return;
      }
      void (async () => {
        try {
          const { book: fresh } = await api.getBook(book.id);
          if (disposed || hasPending()) return;
          const targetChapter = Math.min(Math.max(0, fresh.currentChapter), total - 1);
          const targetFraction = clamp01(fresh.currentFraction);
          const same =
            targetChapter === chapterIndexRef.current &&
            Math.abs(targetFraction - currentFractionRef.current) < 0.003 &&
            !(fresh.status === 'finished' && !completedRef.current);
          if (same) return;
          loadLocationRef.current(targetChapter, targetFraction, { save: false });
          if (fresh.status === 'finished' && targetChapter === total - 1) {
            completedRef.current = true;
            setCompleted(true);
          }
          toast('连接已恢复，已同步最新阅读进度', 'info');
        } catch {
          // The ordinary save retry path remains active.
        }
      })();
    };
    window.addEventListener('goread:sync-resync', onResync);
    return () => {
      disposed = true;
      window.removeEventListener('goread:sync-resync', onResync);
    };
  }, [book.id, flushNow, hasPending, toast, total]);

  // ---------------------------------------------------------------------------
  // Paged layout measurement
  // ---------------------------------------------------------------------------
  const measurePages = useCallback(() => {
    if (prefs.readingMode !== 'paged' || !chapter) return;
    const win = windowRef.current;
    const content = contentRef.current;
    if (!win || !content) return;
    const W = Math.floor(win.clientWidth);
    const H = Math.floor(win.clientHeight);
    if (W < 40 || H < 40) return;
    const gap = W < 620 ? 30 : 56;
    content.style.setProperty('--col-w', `${W}px`);
    content.style.setProperty('--col-gap', `${gap}px`);
    content.style.height = `${H}px`;
    const scrollWidth = content.scrollWidth;
    const totalPages = Math.max(1, Math.round((scrollWidth + gap) / (W + gap)));
    const previous = layoutRef.current;
    if (previous.width !== W || previous.gap !== gap || previous.total !== totalPages) {
      const nextLayout = { width: W, gap, total: totalPages };
      layoutRef.current = nextLayout;
      setLayout(nextLayout);
    }
    const desired = Math.min(totalPages - 1, Math.max(0, Math.round(currentFractionRef.current * (totalPages - 1))));
    if (pageIndexRef.current !== desired) {
      pageIndexRef.current = desired;
      setPageIndex(desired);
    }
  }, [
    chapter,
    prefs.fontFamily,
    prefs.fontSize,
    prefs.letterSpacing,
    prefs.lineHeight,
    prefs.pageWidth,
    prefs.paragraphSpacing,
    prefs.readingMode,
  ]);
  const measurePagesRef = useRef(measurePages);
  measurePagesRef.current = measurePages;

  useLayoutEffect(() => {
    if (prefs.readingMode === 'paged' && chapter) {
      measurePages();
    }
  }, [chapter, measurePages, repositionNonce]);

  useEffect(() => {
    if (prefs.readingMode !== 'paged' || !chapter) return;
    let cancelled = false;
    const observer = new ResizeObserver(() => measurePagesRef.current());
    if (windowRef.current) observer.observe(windowRef.current);
    const images = Array.from(contentRef.current?.querySelectorAll('img') ?? []);
    const onImageLoad = () => measurePagesRef.current();
    images.forEach((image) => {
      if (!image.complete) {
        image.addEventListener('load', onImageLoad);
        image.addEventListener('error', onImageLoad);
      }
    });
    const timer = window.setTimeout(() => measurePagesRef.current(), 140);
    if (document.fonts?.ready) {
      document.fonts.ready
        .then(() => {
          if (!cancelled) measurePagesRef.current();
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      observer.disconnect();
      images.forEach((image) => {
        image.removeEventListener('load', onImageLoad);
        image.removeEventListener('error', onImageLoad);
      });
    };
  }, [chapter, prefs.readingMode]);

  // ---------------------------------------------------------------------------
  // Scroll mode handling
  // ---------------------------------------------------------------------------
  useLayoutEffect(() => {
    if (prefs.readingMode !== 'scroll' || !chapter) return;
    const viewport = scrollRef.current;
    if (!viewport) return;
    let cancelled = false;
    const applyRestore = () => {
      if (cancelled) return;
      const max = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      programmaticUntilRef.current = performance.now() + 160;
      viewport.scrollTop = currentFractionRef.current * max;
    };
    applyRestore();
    const images = Array.from(viewport.querySelectorAll('img'));
    images.forEach((image) => {
      if (!image.complete) image.addEventListener('load', applyRestore, { once: true });
    });
    const timer = window.setTimeout(applyRestore, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      images.forEach((image) => image.removeEventListener('load', applyRestore));
    };
  }, [
    chapter,
    prefs.fontFamily,
    prefs.fontSize,
    prefs.letterSpacing,
    prefs.lineHeight,
    prefs.pageWidth,
    prefs.paragraphSpacing,
    prefs.readingMode,
    repositionNonce,
  ]);

  const handleScroll = useCallback(() => {
    if (prefs.readingMode !== 'scroll') return;
    if (performance.now() < programmaticUntilRef.current) return;
    const viewport = scrollRef.current;
    if (!viewport) return;
    const max = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    const frac = max > 1 ? clamp01(viewport.scrollTop / max) : 0;
    currentFractionRef.current = frac;
    const now = performance.now();
    if (now - lastUiTickRef.current > 70) {
      lastUiTickRef.current = now;
      setDisplayFraction(frac);
    }
    queueSave(
      { chapterIndex: chapterIndexRef.current, fraction: Number(frac.toFixed(4)) },
      420,
    );
  }, [prefs.readingMode, queueSave]);

  const scrollByPage = useCallback((direction: 1 | -1) => {
    const viewport = scrollRef.current;
    if (!viewport) return;
    viewport.scrollBy({
      top: direction * Math.max(160, viewport.clientHeight * 0.82),
      behavior: 'smooth',
    });
  }, []);

  const scrollToEdge = useCallback((edge: 'top' | 'bottom') => {
    const viewport = scrollRef.current;
    if (!viewport) return;
    viewport.scrollTo({ top: edge === 'top' ? 0 : viewport.scrollHeight, behavior: 'smooth' });
  }, []);

  // ---------------------------------------------------------------------------
  // Keyboard shortcuts + fullscreen + reading time
  // ---------------------------------------------------------------------------
  const actionsRef = useRef({
    nextReadingPage,
    prevReadingPage,
    goNextChapter,
    goPrevChapter,
    scrollByPage,
    scrollToEdge,
    setPagedPage,
  });
  actionsRef.current = { nextReadingPage, prevReadingPage, goNextChapter, goPrevChapter, scrollByPage, scrollToEdge, setPagedPage };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (settingsOpenRef.current) {
          event.preventDefault();
          setSettingsOpen(false);
          return;
        }
        if (drawerRef.current) {
          event.preventDefault();
          setDrawer(null);
          return;
        }
      }
      if (isTypingTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (settingsOpenRef.current || drawerRef.current || completedRef.current) return;
      const target = event.target as HTMLElement | null;
      const onControl = Boolean(target?.closest('button, a, input, textarea, select, [role="button"]'));
      if (onControl && (event.key === ' ' || event.key === 'Enter')) return;
      const actions = actionsRef.current;
      const key = event.key;
      if (prefs.readingMode === 'paged') {
        let handled = true;
        if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'PageDown' || (key === ' ' && !event.shiftKey)) {
          actions.nextReadingPage();
        } else if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'PageUp' || (key === ' ' && event.shiftKey)) {
          actions.prevReadingPage();
        } else if (key === 'Home') {
          actions.setPagedPage(0);
        } else if (key === 'End') {
          actions.setPagedPage(999999);
        } else {
          handled = false;
        }
        if (handled) event.preventDefault();
      } else {
        let handled = true;
        if (key === 'ArrowRight') actions.goNextChapter();
        else if (key === 'ArrowLeft') actions.goPrevChapter();
        else if (key === 'ArrowDown' || key === 'PageDown' || (key === ' ' && !event.shiftKey)) actions.scrollByPage(1);
        else if (key === 'ArrowUp' || key === 'PageUp' || (key === ' ' && event.shiftKey)) actions.scrollByPage(-1);
        else if (key === 'Home') actions.scrollToEdge('top');
        else if (key === 'End') actions.scrollToEdge('bottom');
        else handled = false;
        if (handled) event.preventDefault();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [prefs.readingMode]);

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      toast('当前浏览器不支持进入全屏', 'info');
    }
  };

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !completedRef.current) {
        api
          .sendReadingTime({ bookId: book.id, seconds: 20, day: localDay() })
          .catch(() => undefined);
      }
    }, 20_000);
    return () => window.clearInterval(interval);
  }, [book.id]);

  useEffect(() => {
    const previous = document.title;
    document.title = chapter ? `${chapter.title} · ${liveBook.title} - 灯下` : `${liveBook.title} - 灯下`;
    return () => {
      document.title = previous || '灯下';
    };
  }, [chapter, liveBook.title]);

  // ---------------------------------------------------------------------------
  // Derived rendering values
  // ---------------------------------------------------------------------------
  // Word-weighted whole-book progress: each chapter contributes according to
  // its actual text length, matching the server's stored progress metric.
  const progressWeights = useMemo(
    () => book.chapters.map((item) => Math.max(0, item.wordCount || 0)),
    [book.chapters],
  );
  const overallProgress = useMemo(() => {
    if (completed) return 1;
    const totalWeight = progressWeights.reduce((sum, value) => sum + value, 0);
    if (totalWeight <= 0) {
      return Math.min(0.9949, clamp01((chapterIndex + clamp01(displayFraction)) / Math.max(1, total)));
    }
    let before = 0;
    for (let index = 0; index < chapterIndex && index < progressWeights.length; index++) {
      before += progressWeights[index];
    }
    const currentWeight = progressWeights[chapterIndex] ?? 0;
    return Math.min(0.9949, clamp01((before + clamp01(displayFraction) * currentWeight) / totalWeight));
  }, [chapterIndex, completed, displayFraction, progressWeights, total]);
  const isPdfLocation = false;
  const chapterMeta = book.chapters[chapterIndex];
  const readerLocation: ReaderLocation = useMemo(
    () => ({
      chapterIndex,
      fraction: displayFraction,
      pageNumber: 0,
      chapterTitle: chapter?.title || chapterMeta?.title || `第 ${chapterIndex + 1} 章`,
      excerpt: excerptAt(chapter?.text, displayFraction),
    }),
    [chapter?.text, chapter?.title, chapterIndex, chapterMeta?.title, displayFraction],
  );

  const readerStyle = {
    '--reader-font-size': `${prefs.fontSize}px`,
    '--reader-line-height': prefs.lineHeight,
    '--reader-para-gap': `${prefs.paragraphSpacing}em`,
    '--reader-letter-spacing': `${prefs.letterSpacing}em`,
    '--reader-page-width': `${prefs.pageWidth}px`,
    '--reader-font': FONT_STACKS[prefs.fontFamily],
  } as CSSProperties;

  const handleContentClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const anchor = target.closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') ?? '';
    if (!href || /^https?:|^mailto:|^tel:/i.test(href)) return;
    event.preventDefault();
    const jumpChapterRaw = anchor.getAttribute('data-goread-chapter');
    if (jumpChapterRaw !== null) {
      const targetChapter = Number(jumpChapterRaw);
      if (!Number.isInteger(targetChapter) || targetChapter < 0 || targetChapter >= total) return;
      const targetAnchor = anchor.getAttribute('data-goread-anchor') ?? '';
      if (targetChapter === chapterIndexRef.current) {
        if (targetAnchor) locateAnchor(targetAnchor);
        return;
      }
      loadLocation(targetChapter, 0);
      // loadLocation clears any previous pending anchor; set the new target
      // after it so the chapter-loaded effect can finish the jump.
      pendingAnchorRef.current = targetAnchor || null;
      return;
    }
    if (href.startsWith('#')) {
      try {
        const id = decodeURIComponent(href.slice(1));
        if (id) locateAnchor(id);
      } catch {
        // Ignore malformed anchors.
      }
    }
  };

  const panelHeader =
    drawer === 'toc' ? '目录' : drawer === 'search' ? '全书搜索' : drawer === 'notes' ? '书签与笔记' : '';

  const goToBookDetail = () => navigate(`/book/${book.id}`);

  return (
    <div
      className={cn('reader-root', `reader-mode-${prefs.readingMode}`)}
      data-reader-theme={prefs.readerTheme}
      style={readerStyle}
    >
      <header className="reader-header">
        <div className="reader-header-left">
          <button type="button" className="reader-icon-btn" onClick={goToBookDetail} title="返回书籍详情" aria-label="返回书籍详情">
            <ArrowLeft size={20} />
          </button>
          <div className="reader-header-titles">
            <span className="reader-book-title">{liveBook.title}</span>
            <span className="reader-chapter-title">
              {chapter?.title ?? chapterMeta?.title ?? `第 ${chapterIndex + 1} 章`}
              {total > 0 && <i> · {chapterIndex + 1}/{total}</i>}
            </span>
          </div>
        </div>
        <div className="reader-header-right">
          <SaveBadge state={syncState} />
          {total > 1 && (
            <button
              type="button"
              className={cn('reader-icon-btn', drawer === 'search' && 'is-active')}
              onClick={() => {
                setSettingsOpen(false);
                setDrawer((prev) => (prev === 'search' ? null : 'search'));
              }}
              title="全书搜索"
              aria-label="全书搜索"
            >
              <Search size={19} />
            </button>
          )}
          <button
            type="button"
            className={cn('reader-icon-btn', drawer === 'notes' && 'is-active')}
            onClick={() => {
              setSettingsOpen(false);
              setDrawer((prev) => (prev === 'notes' ? null : 'notes'));
            }}
            title="书签与笔记"
            aria-label="书签与笔记"
          >
            <NotebookPen size={19} />
          </button>
          <button
            type="button"
            className={cn('reader-icon-btn', drawer === 'toc' && 'is-active')}
            onClick={() => {
              setSettingsOpen(false);
              setDrawer((prev) => (prev === 'toc' ? null : 'toc'));
            }}
            title="目录"
            aria-label="目录"
          >
            <ListTree size={19} />
          </button>
          <button
            type="button"
            className={cn('reader-icon-btn', settingsOpen && 'is-active')}
            onClick={() => {
              setDrawer(null);
              setSettingsOpen((prev) => !prev);
            }}
            title="阅读设置"
            aria-label="阅读设置"
          >
            <Settings2 size={19} />
          </button>
          <button
            type="button"
            className="reader-icon-btn reader-fullscreen-btn"
            onClick={() => void toggleFullscreen()}
            title={isFullscreen ? '退出全屏' : '进入全屏'}
            aria-label={isFullscreen ? '退出全屏' : '进入全屏'}
          >
            {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
        </div>
      </header>

      <main className={cn('reader-main', prefs.readingMode === 'paged' ? 'is-paged' : 'is-scroll')}>
        {loadingChapter ? (
          <div className="reader-loading">
            <div className="reader-loading-title skeleton" />
            <div className="reader-loading-lines">
              {[92, 100, 96, 84, 100, 90, 72].map((width, index) => (
                <div className="reader-loading-line skeleton" style={{ width: `${width}%` }} key={index} />
              ))}
            </div>
            <span className="reader-loading-label">
              <LoaderCircle size={15} className="spin" /> 加载中…
            </span>
          </div>
        ) : chapterError ? (
          <div className="reader-error">
            <div className="reader-error-icon">
              <BookOpen size={26} />
            </div>
            <h2>这一章暂时打不开</h2>
            <p>{chapterError}</p>
            <div className="reader-error-actions">
              <button type="button" className="btn btn-primary" onClick={() => setReloadKey((k) => k + 1)}>
                <RotateCcw size={15} /> 重新加载
              </button>
              <button type="button" className="btn btn-secondary" onClick={goToBookDetail}>
                返回书籍详情
              </button>
            </div>
          </div>
        ) : chapter ? (
          prefs.readingMode === 'paged' ? (
            <div className="paged-viewport">
              <div className="paged-stage">
                <div className="paged-window" ref={windowRef}>
                  <article
                    ref={contentRef}
                    className="paged-content chapter-prose"
                    style={{
                      transform: `translate3d(${-pageIndex * (layout.width + layout.gap)}px, 0, 0)`,
                    }}
                  >
                    <ChapterHeading chapter={chapter} index={chapterIndex} total={total} />
                    <div
                      className="chapter-body"
                      onClick={handleContentClick}
                      dangerouslySetInnerHTML={{ __html: chapter.html }}
                    />
                  </article>
                </div>
              </div>
              <button
                type="button"
                className="paged-edge paged-edge-left"
                onClick={prevReadingPage}
                aria-label="上一页"
                tabIndex={-1}
              >
                <ChevronLeft size={20} />
              </button>
              <button
                type="button"
                className="paged-edge paged-edge-right"
                onClick={nextReadingPage}
                aria-label="下一页"
                tabIndex={-1}
              >
                <ChevronRight size={20} />
              </button>
            </div>
          ) : (
            <div className="scroll-viewport" ref={scrollRef} onScroll={handleScroll}>
              <article className="scroll-content chapter-prose">
                <ChapterHeading chapter={chapter} index={chapterIndex} total={total} />
                <div
                  className="chapter-body"
                  onClick={handleContentClick}
                  dangerouslySetInnerHTML={{ __html: chapter.html }}
                />
                <div className="chapter-end-mark">
                  <span />
                  <b>· 本章完 ·</b>
                  <span />
                </div>
              </article>
            </div>
          )
        ) : null}
      </main>

      <footer className="reader-footer">
        <div className="reader-footer-progress" aria-hidden="true">
          <div style={{ width: `${overallProgress * 100}%` }} />
        </div>
        {prefs.readingMode === 'paged' ? (
          <div className="reader-footer-inner">
            <button
              type="button"
              className="reader-chapter-btn reader-chapter-prev"
              onClick={goPrevChapter}
              disabled={chapterIndex === 0}
            >
              <ChevronLeft size={17} />
              <span>上一章</span>
            </button>
            <div className="reader-page-controls">
              <button
                type="button"
                className="reader-page-arrow"
                onClick={prevReadingPage}
                disabled={loadingChapter || (chapterIndex === 0 && pageIndex === 0)}
                aria-label="上一页"
              >
                <ChevronLeft size={18} />
              </button>
              <div className="reader-page-status">
                <span className="reader-page-main">
                  <b>{loadingChapter ? '…' : pageIndex + 1}</b> / {loadingChapter ? '…' : layout.total} 页
                </span>
                <span className="reader-page-sub">
                  全书 {formatPercent(overallProgress)} · 第 {chapterIndex + 1}/{total} 章
                </span>
              </div>
              <button
                type="button"
                className="reader-page-arrow"
                onClick={nextReadingPage}
                disabled={loadingChapter}
                aria-label={chapterIndex === total - 1 && pageIndex >= layout.total - 1 ? '完成阅读' : '下一页'}
              >
                <ChevronRight size={18} />
              </button>
            </div>
            <button
              type="button"
              className="reader-chapter-btn reader-chapter-next"
              onClick={goNextChapter}
              disabled={loadingChapter}
            >
              <span>{chapterIndex === total - 1 ? '完成阅读' : '下一章'}</span>
              <ChevronRight size={17} />
            </button>
          </div>
        ) : (
          <div className="reader-footer-inner">
            <button
              type="button"
              className="reader-chapter-btn reader-chapter-prev"
              onClick={goPrevChapter}
              disabled={chapterIndex === 0}
            >
              <ChevronLeft size={17} />
              <span>上一章</span>
            </button>
            <div className="reader-scroll-status">
              <span className="reader-page-main">
                本章 {formatPercent(displayFraction)} <i>·</i> 全书 {formatPercent(overallProgress)}
              </span>
              <span className="reader-page-sub">
                第 {chapterIndex + 1} / {total} 章 · 共 {chapterMeta?.wordCount ? chapterMeta.wordCount.toLocaleString('zh-CN') : '—'} 字
              </span>
            </div>
            <button
              type="button"
              className="reader-chapter-btn reader-chapter-next"
              onClick={goNextChapter}
              disabled={loadingChapter}
            >
              <span>{chapterIndex === total - 1 ? '完成阅读' : '下一章'}</span>
              <ChevronRight size={17} />
            </button>
          </div>
        )}
      </footer>

      {drawer && (
        <>
          <div className="reader-drawer-backdrop" onMouseDown={() => setDrawer(null)} />
          <aside className={cn('reader-drawer', `reader-drawer-${drawer}`)} role="dialog" aria-label={panelHeader}>
            <div className="reader-drawer-head">
              <h2>{panelHeader}</h2>
              <button type="button" className="reader-icon-btn" onClick={() => setDrawer(null)} aria-label="关闭面板">
                <X size={19} />
              </button>
            </div>
            <div className="reader-drawer-body">
              {drawer === 'toc' && (
                <TocPanel
                  book={book}
                  currentIndex={chapterIndex}
                  currentProgress={overallProgress}
                  onSelect={(index) => {
                    loadLocation(index, 0);
                    setDrawer(null);
                  }}
                />
              )}
              {drawer === 'search' && (
                <SearchPanel
                  bookId={book.id}
                  onJump={(index, fraction) => {
                    loadLocation(index, fraction);
                    setDrawer(null);
                  }}
                />
              )}
              {drawer === 'notes' && (
                <BookmarksPanel
                  bookId={book.id}
                  format={book.format}
                  location={readerLocation}
                  onJump={(index, fraction) => {
                    loadLocation(index, fraction);
                    setDrawer(null);
                  }}
                />
              )}
            </div>
          </aside>
        </>
      )}

      {settingsOpen && (
        <>
          <div className="reader-settings-backdrop" onMouseDown={() => setSettingsOpen(false)} />
          <ReaderSettingsPanel onClose={() => setSettingsOpen(false)} />
        </>
      )}

      {completed && (
        <div className="reader-complete-overlay" role="dialog" aria-modal="true" aria-label="已读完">
          <div className="reader-complete-card">
            <div className="complete-seal">
              <Check size={26} strokeWidth={2.2} />
            </div>
            <h2>读完了《{liveBook.title}》</h2>
            <div className="reader-complete-actions">
              <button type="button" className="btn btn-secondary" onClick={() => navigate('/')}>
                回到书架
              </button>
              <button type="button" className="btn btn-primary" onClick={restartBook}>
                <RotateCcw size={15} /> 重新阅读
              </button>
            </div>
            <button
              type="button"
              className="complete-note-link"
              onClick={() => {
                setCompleted(false);
                setDrawer('notes');
              }}
            >
              <Bookmark size={14} /> 写下读后笔记
            </button>
          </div>
        </div>
      )}
      {/* Keep unused helper imports referenced for downstream builds. */}
      {isPdfLocation && <span hidden />}
    </div>
  );
}
