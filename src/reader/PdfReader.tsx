import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.js';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/types/src/display/api';
// Bundled as a classic (iife) worker with runtime polyfills and transpiled to the build target:
// old Android WebViews (Chromium < 80) lack module workers, newer syntax, and ES2020+ built-ins.
import PdfWorker from './pdfWorker?worker';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CloudCheck,
  CloudOff,
  FileText,
  ListTree,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  NotebookPen,
  Plus,
  RotateCcw,
  ScanText,
  Search,
  Sun,
  X,
} from 'lucide-react';
import type { Book, BookDetail, SyncEvent } from '../../shared/types';
import { api } from '../api';
import { useApp } from '../context/AppContext';
import { cn, isTypingTarget, localDay } from '../utils';
import { BookmarksPanel, type ReaderLocation } from './BookmarksPanel';
import { readDirtyLocalProgress } from './progressCache';
import { useProgressSaver, type SaveState } from './useProgressSaver';
import { useWakeLock } from './useWakeLock';

pdfjsLib.GlobalWorkerOptions.workerPort = new PdfWorker();

type PdfDrawer = 'outline' | 'notes' | 'search' | null;
type PdfTone = 'original' | 'sepia' | 'night';

const PDF_TONE_KEY = 'goread.pdf.tone.v1';

interface PdfSearchHit {
  pageNumber: number;
  snippet: string;
  count: number;
}

interface OutlineEntry {
  title: string;
  pageNumber: number | null;
  depth: number;
}

interface RawOutlineItem {
  title: string;
  dest: string | unknown[] | null;
  items?: RawOutlineItem[];
}

async function resolveOutline(doc: PDFDocumentProxy, items: RawOutlineItem[], depth = 0, out: OutlineEntry[] = []): Promise<OutlineEntry[]> {
  if (depth > 6 || out.length > 500) return out;
  for (const item of items) {
    let pageNumber: number | null = null;
    try {
      let dest: unknown = item.dest;
      if (typeof dest === 'string') dest = await doc.getDestination(dest);
      if (Array.isArray(dest) && dest.length > 0) {
        const ref = dest[0];
        if (typeof ref === 'number' && Number.isFinite(ref)) pageNumber = Math.trunc(ref) + 1;
        else if (ref && typeof ref === 'object') {
          const pageIndex = await doc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
          pageNumber = pageIndex + 1;
        }
      }
    } catch {
      pageNumber = null;
    }
    out.push({ title: item.title?.trim() || '未命名章节', pageNumber, depth });
    if (Array.isArray(item.items) && item.items.length) {
      await resolveOutline(doc, item.items as RawOutlineItem[], depth + 1, out);
    }
  }
  return out;
}

function classifyPdfError(error: unknown): string {
  const name = (error as { name?: string } | null)?.name;
  if (name === 'PasswordException') return '这份 PDF 受密码保护，暂不支持打开。';
  if (name === 'InvalidPDFException') return 'PDF 文件的内容不完整或已损坏，无法打开。';
  if (name === 'MissingPDFException') return '找不到 PDF 原文件，它可能已从服务器上被移除。';
  return 'PDF 加载失败，请确认文件完整有效后重试。';
}

function PdfSaveBadge({ state }: { state: SaveState }) {
  return (
    <span className={cn('reader-save-badge', `is-${state}`)} title="已保存到本地并同步">
      {state === 'saving' ? (
        <LoaderCircle size={14} className="spin" />
      ) : state === 'error' ? (
        <CloudOff size={14} />
      ) : (
        <CloudCheck size={14} />
      )}
      <span>{state === 'saving' ? '同步中' : state === 'error' ? '重试中' : '已同步'}</span>
    </span>
  );
}

export function PdfReader({ book }: { book: BookDetail }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { books, preferences, upsertBook, toast, deviceId } = useApp();
  const liveBook: Book = books.find((item) => item.id === book.id) ?? book;
  const [initialTarget] = useState(() => {
    const fromUrl = Number.parseInt(searchParams.get('page') ?? '', 10);
    if (Number.isFinite(fromUrl) && fromUrl >= 1) return fromUrl;
    const local = readDirtyLocalProgress(book.id);
    if (local && typeof local.pageNumber === 'number' && Number.isFinite(local.pageNumber) && local.pageNumber >= 1) {
      return Math.round(local.pageNumber);
    }
    return Math.max(1, book.pdfPage || 1);
  });

  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(initialTarget);
  const pageRef = useRef(initialTarget);
  pageRef.current = pageNumber;
  const [pageInput, setPageInput] = useState(String(initialTarget));
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [renderAttempt, setRenderAttempt] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [outline, setOutline] = useState<OutlineEntry[]>([]);
  const [drawer, setDrawer] = useState<PdfDrawer>(null);
  const [rendering, setRendering] = useState(false);
  const [zoomMode, setZoomMode] = useState<'fit' | 'manual'>('fit');
  const [manualScale, setManualScale] = useState(1);
  const [currentScale, setCurrentScale] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [containerHeight, setContainerHeight] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pdfTone, setPdfTone] = useState<PdfTone>(() => {
    try {
      const saved = localStorage.getItem(PDF_TONE_KEY);
      if (saved === 'original' || saved === 'sepia' || saved === 'night') return saved;
    } catch {
      // ignore
    }
    return 'original';
  });
  const [dualPage, setDualPage] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<PdfSearchHit[]>([]);
  const [searchingPdf, setSearchingPdf] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canvas2Ref = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const canvasAreaRef = useRef<HTMLDivElement>(null);
  const pdfScrollRef = useRef<HTMLDivElement>(null);
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);
  const initialSavedRef = useRef(false);
  const numPagesRef = useRef(0);
  numPagesRef.current = numPages;
  const pendingRemotePageRef = useRef<number | null>(null);
  const drawerRef = useRef<PdfDrawer>(null);
  drawerRef.current = drawer;

  useWakeLock(preferences.keepScreenAwake);

  const { syncState, queueSave, cancelPendingSave, markSynced, hasPending, flushNow } = useProgressSaver(
    book.id,
    upsertBook,
  );
  const queueSavePage = useCallback(
    (page: number, total: number, delay = 160) => {
      queueSave({ pageNumber: page, pageCount: total }, delay);
    },
    [queueSave],
  );

  // Load document ---------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    let task: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    setLoading(true);
    setLoadError(null);
    setRenderError(null);
    setOutline([]);
    setPdf(null);
    try {
      task = pdfjsLib.getDocument({
        url: `/api/books/${book.id}/file`,
        cMapUrl: '/pdfjs/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/pdfjs/standard_fonts/',
        rangeChunkSize: 262144,
      });
    } catch (error) {
      setLoadError(classifyPdfError(error));
      setLoading(false);
      return;
    }
    task.promise
      .then((doc) => {
        if (cancelled) {
          return;
        }
        const pages = doc.numPages;
        // Preserve the current page on retry and honour progress received from
        // another device while this document was still loading.
        const desired = pendingRemotePageRef.current ?? pageRef.current;
        pendingRemotePageRef.current = null;
        const target = Math.min(Math.max(1, desired), pages);
        pageRef.current = target;
        setNumPages(pages);
        setPageNumber(target);
        setPageInput(String(target));
        setPdf(doc);
        setLoading(false);
        void doc
          .getOutline()
          .then((raw) => {
            if (cancelled || !raw?.length) return;
            return resolveOutline(doc, raw as unknown as RawOutlineItem[]).then((entries) => {
              if (!cancelled) setOutline(entries);
            });
          })
          .catch(() => undefined);
      })
      .catch((error) => {
        if (cancelled) return;
        setLoadError(classifyPdfError(error));
        setLoading(false);
      });
    return () => {
      cancelled = true;
      try {
        void task?.destroy();
      } catch {
        // ignore
      }
    };
  }, [book.id, reloadKey]);

  // Initial page save (also reports page count to the server).
  useEffect(() => {
    if (!pdf || !numPages) return;
    const pendingRemote = pendingRemotePageRef.current;
    if (pendingRemote !== null) {
      pendingRemotePageRef.current = null;
      const target = Math.min(numPages, Math.max(1, pendingRemote));
      if (target !== pageRef.current) {
        pageRef.current = target;
        setPageNumber(target);
        setPageInput(String(target));
      }
    }
    if (initialSavedRef.current) return;
    initialSavedRef.current = true;
    queueSavePage(pageRef.current, numPages, 140);
  }, [numPages, pdf, queueSavePage]);

  // Measure available width for fit-to-width.
  useEffect(() => {
    const element = canvasAreaRef.current;
    const scroller = pdfScrollRef.current;
    if (!element || !pdf) return;
    const update = () => {
      setContainerWidth(Math.floor(element.clientWidth));
      if (scroller) setContainerHeight(Math.floor(scroller.clientHeight));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if (scroller) observer.observe(scroller);
    return () => observer.disconnect();
  }, [pdf]);

  const cyclePdfTone = () => {
    const order: PdfTone[] = ['original', 'sepia', 'night'];
    const next = order[(order.indexOf(pdfTone) + 1) % order.length];
    setPdfTone(next);
    try {
      localStorage.setItem(PDF_TONE_KEY, next);
    } catch {
      // ignore
    }
  };

  const canDualPage = containerWidth >= 960;
  const effectiveDual = dualPage && canDualPage && pageNumber < numPages;

  // Render the current page (and optional spread neighbor) + selectable text layer.
  useEffect(() => {
    if (!pdf) return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let renderTask2: RenderTask | null = null;
    setRendering(true);
    setRenderError(null);
    (async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const compactViewport = containerWidth < 640;
        const horizontalPadding = compactViewport ? 24 : 96;
        const availWidth = effectiveDual
          ? Math.max(200, (containerWidth - horizontalPadding - 18) / 2)
          : Math.max(200, containerWidth - horizontalPadding);
        let fitScale = availWidth / base.width;
        if (!compactViewport && containerHeight > 0) {
          const availableHeight = Math.max(220, containerHeight - 52);
          fitScale = Math.min(fitScale, availableHeight / base.height);
        }
        fitScale = Math.max(0.15, fitScale);
        const applied = zoomMode === 'fit' ? Math.min(4, fitScale) : manualScale;
        if (!cancelled) setCurrentScale(applied);
        const viewport = page.getViewport({ scale: applied });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const canvasContext = canvas.getContext('2d');
        if (!canvasContext) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        renderTask = page.render({
          canvasContext,
          viewport,
          transform: [dpr, 0, 0, dpr, 0, 0],
        });
        await renderTask.promise;
        if (cancelled) return;

        // Render PDF.js TextLayer for text selection & quoting
        const textLayer = textLayerRef.current;
        if (textLayer) {
          textLayer.innerHTML = '';
          textLayer.style.width = `${Math.floor(viewport.width)}px`;
          textLayer.style.height = `${Math.floor(viewport.height)}px`;
          textLayer.style.setProperty('--scale-factor', String(applied));
          try {
            const textContent = await page.getTextContent();
            if (!cancelled && textLayerRef.current) {
              const renderTextLayer = (
                pdfjsLib as unknown as {
                  renderTextLayer?: (opts: {
                    textContentSource: unknown;
                    container: HTMLElement;
                    viewport: unknown;
                    textDivs: HTMLElement[];
                  }) => { promise: Promise<void> };
                }
              ).renderTextLayer;
              if (renderTextLayer) {
                await renderTextLayer({
                  textContentSource: textContent,
                  container: textLayerRef.current,
                  viewport,
                  textDivs: [],
                }).promise;
              }
            }
          } catch {
            // TextLayer is best-effort; canvas stays usable even on scanned PDFs.
          }
        }

        // Optional right-hand page in desktop dual-page mode
        if (effectiveDual && canvas2Ref.current && pageNumber + 1 <= numPages) {
          const page2 = await pdf.getPage(pageNumber + 1);
          if (!cancelled && canvas2Ref.current) {
            const vp2 = page2.getViewport({ scale: applied });
            const ctx2 = canvas2Ref.current.getContext('2d');
            if (ctx2) {
              canvas2Ref.current.width = Math.max(1, Math.floor(vp2.width * dpr));
              canvas2Ref.current.height = Math.max(1, Math.floor(vp2.height * dpr));
              canvas2Ref.current.style.width = `${Math.floor(vp2.width)}px`;
              canvas2Ref.current.style.height = `${Math.floor(vp2.height)}px`;
              renderTask2 = page2.render({
                canvasContext: ctx2,
                viewport: vp2,
                transform: [dpr, 0, 0, dpr, 0, 0],
              });
              await renderTask2.promise;
            }
          }
        }

        if (!cancelled) setRendering(false);
      } catch (error) {
        if (cancelled || (error as { name?: string } | null)?.name === 'RenderingCancelledException') return;
        setRendering(false);
        setRenderError('这一页渲染失败，可以重试当前页，或跳转到其他页。');
      }
    })();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
        renderTask2?.cancel();
      } catch {
        // ignore
      }
    };
  }, [pdf, pageNumber, numPages, zoomMode, manualScale, containerWidth, containerHeight, renderAttempt, effectiveDual]);

  // In-PDF text search across pages
  useEffect(() => {
    if (drawer !== 'search' || !pdf) return;
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      setSearchHits([]);
      setSearchingPdf(false);
      return;
    }
    let cancelled = false;
    setSearchingPdf(true);
    setSearchHits([]);
    const timer = window.setTimeout(() => {
      void (async () => {
        const hits: PdfSearchHit[] = [];
        const limit = Math.min(numPages, 600);
        for (let p = 1; p <= limit; p++) {
          if (cancelled) return;
          try {
            const page = await pdf.getPage(p);
            const tc = await page.getTextContent();
            const full = tc.items
              .map((item) => ('str' in item ? (item as { str: string }).str : ''))
              .join(' ')
              .replace(/\s+/g, ' ');
            const lower = full.toLowerCase();
            const firstIdx = lower.indexOf(q);
            if (firstIdx !== -1) {
              let count = 0;
              let pos = 0;
              while ((pos = lower.indexOf(q, pos)) !== -1) {
                count += 1;
                pos += q.length;
              }
              const start = Math.max(0, firstIdx - 28);
              const end = Math.min(full.length, firstIdx + q.length + 52);
              const snippet = `${start > 0 ? '…' : ''}${full.slice(start, end)}${end < full.length ? '…' : ''}`;
              hits.push({ pageNumber: p, snippet, count });
              if (!cancelled) setSearchHits([...hits]);
              if (hits.length >= 100) break;
            }
          } catch {
            // Skip unreadable page
          }
        }
        if (!cancelled) setSearchingPdf(false);
      })();
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [drawer, numPages, pdf, searchQuery]);

  useEffect(() => {
    setPageInput(String(pageNumber));
    pdfScrollRef.current?.scrollTo({ top: 0 });
  }, [pageNumber]);

  const navigateToPage = useCallback(
    (target: number, opts: { save?: boolean } = {}) => {
      const total = numPagesRef.current;
      if (!total) return;
      const next = Math.min(total, Math.max(1, Math.round(target)));
      if (next === pageRef.current) return;
      pageRef.current = next;
      setPageNumber(next);
      if (opts.save !== false) queueSavePage(next, total, 160);
    },
    [queueSavePage],
  );
  const navigateToPageRef = useRef(navigateToPage);
  navigateToPageRef.current = navigateToPage;

  const goNext = useCallback(() => {
    if (pageRef.current >= numPagesRef.current) {
      toast('已经是最后一页了', 'info');
      return;
    }
    navigateToPageRef.current(pageRef.current + 1);
  }, [toast]);

  const goPrev = useCallback(() => {
    if (pageRef.current <= 1) {
      toast('已经是第一页了', 'info');
      return;
    }
    navigateToPageRef.current(pageRef.current - 1);
  }, [toast]);

  // Remote progress changes ------------------------------------------------------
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
      if (!remote || remote.format !== 'pdf') return;
      cancelPendingSave();
      markSynced();
      const requested = Math.max(1, remote.pdfPage || 1);
      if (!numPagesRef.current) {
        // The document is still loading: remember the latest remote page and
        // apply it as soon as the page count is known. Never overwrite it with
        // the initial save after load.
        pendingRemotePageRef.current = requested;
        toast(`已同步其他设备的进度：第 ${requested} 页`, 'info');
        return;
      }
      const target = Math.min(numPagesRef.current, requested);
      if (target !== pageRef.current) {
        pageRef.current = target;
        setPageNumber(target);
        setPageInput(String(target));
        toast(`已同步其他设备的进度：第 ${target} 页`, 'info');
      }
    };
    window.addEventListener('goread:sync', onSync);
    return () => window.removeEventListener('goread:sync', onSync);
  }, [book.id, cancelPendingSave, deviceId, markSynced, navigate, toast]);

  // Reconcile after an SSE reconnect. Unsynced local page input wins by
  // flushing it first; otherwise adopt the authoritative server page.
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
          if (disposed || hasPending() || fresh.format !== 'pdf' || !fresh.pdfPage) return;
          cancelPendingSave();
          markSynced();
          const requested = Math.max(1, fresh.pdfPage);
          if (!numPagesRef.current) {
            pendingRemotePageRef.current = requested;
            return;
          }
          const target = Math.min(numPagesRef.current, requested);
          if (target !== pageRef.current) {
            pageRef.current = target;
            setPageNumber(target);
            setPageInput(String(target));
            toast('连接已恢复，已同步最新阅读进度', 'info');
          }
        } catch {
          // Ordinary save retry continues independently.
        }
      })();
    };
    window.addEventListener('goread:sync-resync', onResync);
    return () => {
      disposed = true;
      window.removeEventListener('goread:sync-resync', onResync);
    };
  }, [book.id, cancelPendingSave, flushNow, hasPending, markSynced, toast]);

  // Keyboard navigation ----------------------------------------------------------
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && drawerRef.current) {
        event.preventDefault();
        setDrawer(null);
        return;
      }
      if (isTypingTarget(event.target) || drawerRef.current) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key;
      const onControl = Boolean((event.target as HTMLElement | null)?.closest('button, a, input, select, textarea'));
      if (onControl && (key === ' ' || key === 'Enter')) return;
      let handled = true;
      if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'PageDown' || (key === ' ' && !event.shiftKey)) goNext();
      else if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'PageUp' || (key === ' ' && event.shiftKey)) goPrev();
      else if (key === 'Home') navigateToPageRef.current(1);
      else if (key === 'End') navigateToPageRef.current(numPagesRef.current);
      else handled = false;
      if (handled) event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    const onVolumeKey = (event: Event) => {
      const dir = (event as CustomEvent<{ direction?: 'prev' | 'next' }>).detail?.direction;
      if (!dir || drawerRef.current) return;
      if (dir === 'next') goNext();
      else goPrev();
    };
    window.addEventListener('goread:volume-key', onVolumeKey);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('goread:volume-key', onVolumeKey);
    };
  }, [goNext, goPrev]);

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
      if (document.visibilityState === 'visible') {
        api.sendReadingTime({ bookId: book.id, seconds: 20, day: localDay() }).catch(() => undefined);
      }
    }, 20_000);
    return () => window.clearInterval(interval);
  }, [book.id]);

  useEffect(() => {
    const previous = document.title;
    document.title = `${liveBook.title}${numPages ? ` · 第 ${pageNumber} 页` : ''} - 灯下`;
    return () => {
      document.title = previous || '灯下';
    };
  }, [liveBook.title, numPages, pageNumber]);

  const submitPageInput = (event?: FormEvent) => {
    event?.preventDefault();
    const parsed = Number.parseInt(pageInput, 10);
    if (!Number.isFinite(parsed)) {
      setPageInput(String(pageNumber));
      return;
    }
    const target = Math.min(numPages || 1, Math.max(1, parsed));
    setPageInput(String(target));
    navigateToPageRef.current(target);
  };

  const zoomBy = (factor: number) => {
    const next = Math.min(4, Math.max(0.3, currentScale * factor));
    setZoomMode('manual');
    setManualScale(next);
  };

  const readerLocation: ReaderLocation = useMemo(
    () => ({
      chapterIndex: 0,
      fraction: numPages > 1 ? (pageNumber - 1) / (numPages - 1) : 0,
      pageNumber,
      chapterTitle: `第 ${pageNumber} 页`,
      excerpt: `第 ${pageNumber} 页`,
    }),
    [numPages, pageNumber],
  );

  const readerStyle = {
    '--reader-font-size': '18px',
    '--reader-line-height': 1.8,
    '--reader-para-gap': '1em',
    '--reader-letter-spacing': '0em',
    '--reader-page-width': '860px',
  } as CSSProperties;

  const drawerTitle = drawer === 'outline' ? '文档目录' : drawer === 'search' ? 'PDF 搜索' : '书签与笔记';

  return (
    <div className="reader-root pdf-reader" data-reader-theme={preferences.readerTheme} style={readerStyle}>
      <header className="reader-header pdf-header">
        <div className="reader-header-left">
          <button
            type="button"
            className="reader-icon-btn"
            onClick={() => navigate(`/book/${book.id}`)}
            title="返回书籍详情"
            aria-label="返回书籍详情"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="reader-header-titles">
            <span className="reader-book-title">{liveBook.title}</span>
            <span className="reader-chapter-title">
              PDF 文档 {numPages > 0 && <i>· 第 {pageNumber} / {numPages} 页</i>}
            </span>
          </div>
        </div>
        <div className="reader-header-right">
          <PdfSaveBadge state={syncState} />
          <button
            type="button"
            className={cn('reader-icon-btn', drawer === 'search' && 'is-active')}
            onClick={() => setDrawer((prev) => (prev === 'search' ? null : 'search'))}
            title="搜索 PDF 文字"
            aria-label="搜索 PDF 文字"
          >
            <Search size={19} />
          </button>
          <button
            type="button"
            className={cn('reader-icon-btn', drawer === 'notes' && 'is-active')}
            onClick={() => setDrawer((prev) => (prev === 'notes' ? null : 'notes'))}
            title="书签与笔记"
            aria-label="书签与笔记"
          >
            <NotebookPen size={19} />
          </button>
          <button
            type="button"
            className={cn('reader-icon-btn', drawer === 'outline' && 'is-active')}
            onClick={() => setDrawer((prev) => (prev === 'outline' ? null : 'outline'))}
            title="文档目录"
            aria-label="文档目录"
          >
            <ListTree size={19} />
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

      <main className="pdf-main">
        {loading ? (
          <div className="pdf-loading">
            <div className="pdf-loading-icon">
              <FileText size={28} />
            </div>
            <h2>正在打开 PDF…</h2>
            <span className="pdf-loading-note">
              <LoaderCircle size={15} className="spin" /> 正在加载《{liveBook.title}》
            </span>
          </div>
        ) : loadError ? (
          <div className="pdf-error">
            <div className="pdf-error-icon">
              <FileText size={28} />
            </div>
            <h2>无法打开这份 PDF</h2>
            <p>{loadError}</p>
            <div className="reader-error-actions">
              <button type="button" className="btn btn-primary" onClick={() => setReloadKey((k) => k + 1)}>
                <RotateCcw size={15} /> 重新加载
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => navigate(`/book/${book.id}`)}>
                返回书籍详情
              </button>
            </div>
          </div>
        ) : (
          <div className="pdf-workspace">
            <div className="pdf-toolbar">
              <div className="pdf-toolbar-group pdf-toolbar-zoom">
                <button type="button" className="pdf-tool-btn" onClick={() => zoomBy(1 / 1.15)} aria-label="缩小" title="缩小">
                  <Minus size={16} />
                </button>
                <button
                  type="button"
                  className="pdf-zoom-value"
                  onClick={() => setZoomMode('fit')}
                  title="点击恢复适合屏幕"
                >
                  {Math.round(currentScale * 100)}%
                </button>
                <button type="button" className="pdf-tool-btn" onClick={() => zoomBy(1.15)} aria-label="放大" title="放大">
                  <Plus size={16} />
                </button>
                <span className="pdf-toolbar-divider" />
                <button
                  type="button"
                  className={cn('pdf-fit-btn', zoomMode === 'fit' && 'is-active')}
                  onClick={() => setZoomMode('fit')}
                  title="适合屏幕（桌面端完整显示整页，手机端适合宽度）"
                >
                  <ScanText size={15} />
                  <span>适合屏幕</span>
                </button>
                <span className="pdf-toolbar-divider" />
                <button
                  type="button"
                  className={cn('pdf-mode-btn', pdfTone !== 'original' && 'is-active')}
                  onClick={cyclePdfTone}
                  title="切换 PDF 纸面色调（原色 / 暖纸 / 夜间反色）"
                >
                  {pdfTone === 'night' ? <Moon size={15} /> : <Sun size={15} />}
                  <span>{pdfTone === 'original' ? '原色' : pdfTone === 'sepia' ? '暖纸' : '夜间'}</span>
                </button>
                {canDualPage && numPages > 1 && (
                  <button
                    type="button"
                    className={cn('pdf-mode-btn', dualPage && 'is-active')}
                    onClick={() => setDualPage((prev) => !prev)}
                    title="切换单页 / 双页并排"
                  >
                    <BookOpen size={15} />
                    <span>{dualPage ? '双页' : '单页'}</span>
                  </button>
                )}
              </div>
              <div className="pdf-toolbar-group pdf-toolbar-info">
                {rendering && (
                  <span className="pdf-rendering">
                    <LoaderCircle size={13} className="spin" /> 正在渲染…
                  </span>
                )}
              </div>
            </div>

            <div
              className="pdf-scroll"
              ref={pdfScrollRef}
              onTouchStart={(event) => {
                if (event.touches.length === 2) {
                  const dx = event.touches[0].clientX - event.touches[1].clientX;
                  const dy = event.touches[0].clientY - event.touches[1].clientY;
                  pinchStartRef.current = { dist: Math.hypot(dx, dy), scale: currentScale };
                }
              }}
              onTouchMove={(event) => {
                if (event.touches.length === 2 && pinchStartRef.current && pinchStartRef.current.dist > 10) {
                  const dx = event.touches[0].clientX - event.touches[1].clientX;
                  const dy = event.touches[0].clientY - event.touches[1].clientY;
                  const ratio = Math.hypot(dx, dy) / pinchStartRef.current.dist;
                  const next = Math.min(4, Math.max(0.4, pinchStartRef.current.scale * ratio));
                  setZoomMode('manual');
                  setManualScale(next);
                }
              }}
              onTouchEnd={() => {
                pinchStartRef.current = null;
              }}
            >
              <div className="pdf-canvas-area" ref={canvasAreaRef}>
                <div className={cn('pdf-spread', effectiveDual && 'is-dual', `pdf-tone-${pdfTone}`)}>
                  <div className="pdf-page-stage">
                    <canvas ref={canvasRef} className="pdf-canvas" aria-label={`《${liveBook.title}》第 ${pageNumber} 页`} />
                    <div ref={textLayerRef} className="pdf-text-layer" />
                  </div>
                  {effectiveDual && (
                    <div className="pdf-page-stage">
                      <canvas
                        ref={canvas2Ref}
                        className="pdf-canvas"
                        aria-label={`《${liveBook.title}》第 ${pageNumber + 1} 页`}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>

            {renderError && (
              <div className="pdf-render-error" role="alert">
                <div className="pdf-render-error-card">
                  <div className="pdf-error-icon">
                    <FileText size={24} />
                  </div>
                  <h3>第 {pageNumber} 页渲染失败</h3>
                  <p>{renderError}</p>
                  <div className="reader-error-actions">
                    <button type="button" className="btn btn-primary" onClick={() => setRenderAttempt((n) => n + 1)}>
                      <RotateCcw size={15} /> 重试当前页
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => setReloadKey((k) => k + 1)}>
                      重新载入文档
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="pdf-footer">
              <button
                type="button"
                className="pdf-page-step"
                onClick={goPrev}
                disabled={pageNumber <= 1}
              >
                <ChevronLeft size={18} />
                <span>上一页</span>
              </button>
              <form className="pdf-page-form" onSubmit={submitPageInput}>
                <span className="pdf-page-label">第</span>
                <input
                  className="pdf-page-input"
                  inputMode="numeric"
                  value={pageInput}
                  onChange={(event) => setPageInput(event.target.value.replace(/[^\d]/g, '').slice(0, 7))}
                  onBlur={() => submitPageInput()}
                  onFocus={(event) => event.target.select()}
                  aria-label="跳转到页码"
                />
                <span className="pdf-page-label">/ {numPages} 页</span>
                <button type="submit" className="pdf-page-go" title="跳转" aria-label="跳转到该页">
                  <ArrowLeft size={14} className="pdf-go-icon" />
                </button>
              </form>
              <button
                type="button"
                className="pdf-page-step"
                onClick={goNext}
                disabled={pageNumber >= numPages}
              >
                <span>下一页</span>
                <ChevronRight size={18} />
              </button>
            </div>
          </div>
        )}
      </main>

      {drawer && (
        <>
          <div className="reader-drawer-backdrop" onMouseDown={() => setDrawer(null)} />
          <aside className={cn('reader-drawer', 'reader-drawer-pdf', `reader-drawer-${drawer}`)} role="dialog" aria-label={drawerTitle}>
            <div className="reader-drawer-head">
              <h2>{drawerTitle}</h2>
              <button type="button" className="reader-icon-btn" onClick={() => setDrawer(null)} aria-label="关闭面板">
                <X size={19} />
              </button>
            </div>
            <div className="reader-drawer-body">
              {drawer === 'search' ? (
                <div className="search-panel">
                  <div className="search-panel-input-wrap">
                    <Search size={16} />
                    <input
                      type="search"
                      autoFocus
                      placeholder="搜索 PDF 文本内容…"
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="search-panel-clear"
                        onClick={() => setSearchQuery('')}
                        aria-label="清空"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                  <div className="search-result-summary">
                    {searchingPdf ? (
                      <span>正在扫描页面… 已找到 <b>{searchHits.length}</b> 处</span>
                    ) : searchQuery.trim() ? (
                      <span>共找到 <b>{searchHits.length}</b> 页匹配</span>
                    ) : (
                      <span>输入关键词在当前 PDF 中搜索</span>
                    )}
                  </div>
                  <div className="search-result-list">
                    {searchHits.map((hit) => (
                      <button
                        key={hit.pageNumber}
                        type="button"
                        className="search-result-item"
                        onClick={() => {
                          navigateToPageRef.current(hit.pageNumber);
                          setDrawer(null);
                        }}
                      >
                        <div className="search-result-head">
                          <strong>第 {hit.pageNumber} 页</strong>
                          <span>{hit.count} 处</span>
                        </div>
                        <p>{hit.snippet}</p>
                      </button>
                    ))}
                  </div>
                </div>
              ) : drawer === 'outline' ? (
                outline.length === 0 ? (
                  <div className="panel-empty pdf-outline-empty">
                    <div className="panel-empty-icon">
                      <ListTree size={24} />
                    </div>
                    <h4>没有内嵌目录</h4>
                  </div>
                ) : (
                  <div className="pdf-outline-list">
                    {outline.map((entry, index) => (
                      <button
                        key={`${entry.title}-${index}`}
                        type="button"
                        className={cn('pdf-outline-item', entry.pageNumber === pageNumber && 'is-active')}
                        style={{ paddingLeft: `${14 + entry.depth * 16}px` }}
                        onClick={() => {
                          if (entry.pageNumber) navigateToPageRef.current(entry.pageNumber);
                          setDrawer(null);
                        }}
                      >
                        <span className="pdf-outline-title">{entry.title}</span>
                        {entry.pageNumber ? (
                          <span className="pdf-outline-page">{entry.pageNumber}</span>
                        ) : (
                          <span className="pdf-outline-dot">·</span>
                        )}
                      </button>
                    ))}
                  </div>
                )
              ) : (
                <BookmarksPanel
                  bookId={book.id}
                  format="pdf"
                  location={readerLocation}
                  onJump={(_chapterIndex, _fraction, page) => {
                    if (page > 0) navigateToPageRef.current(page);
                    setDrawer(null);
                  }}
                />
              )}
            </div>
          </aside>
        </>
      )}
      {/* Icon used by search panel / bookmark indicators in sibling drawers. */}
      <span hidden>
        <Bookmark size={1} />
      </span>
    </div>
  );
}
