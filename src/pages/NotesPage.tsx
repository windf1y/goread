import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  Download,
  NotebookPen,
  Quote,
  RefreshCw,
  Search,
  Sparkles,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import type { Book, Bookmark as BookmarkType, Note } from '../../shared/types';
import { api } from '../api';
import { BookCover } from '../components/BookCover';
import { PageHeader } from '../components/Layout';
import { useApp, useSyncEvent } from '../context/AppContext';
import { cn, formatDate, quoteText, relativeTime } from '../utils';

type FilterTab = 'all' | 'notes' | 'bookmarks';

type TimelineItem =
  | { kind: 'note'; data: Note; createdAt: string }
  | { kind: 'bookmark'; data: BookmarkType; createdAt: string };

function NotesSkeleton() {
  return (
    <div className="notes-grid">
      {Array.from({ length: 4 }).map((_, index) => (
        <div className="note-card note-card-skeleton" key={index}>
          <div className="skeleton skeleton-line w-30" />
          <div className="skeleton skeleton-line w-80" />
          <div className="skeleton skeleton-line w-90" />
          <div className="skeleton skeleton-line w-60" />
        </div>
      ))}
    </div>
  );
}

export function NotesPage() {
  const { books, toast } = useApp();
  const navigate = useNavigate();
  const [notes, setNotes] = useState<Note[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<FilterTab>('all');
  const [query, setQuery] = useState('');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reviewSeed, setReviewSeed] = useState(() => Math.floor(Date.now() / 86_400_000));

  const bookMap = useMemo(() => new Map(books.map((book) => [book.id, book])), [books]);

  const load = useCallback(async () => {
    try {
      const [notesRes, marksRes] = await Promise.all([api.listNotes(), api.listBookmarks()]);
      setNotes(notesRes.notes);
      setBookmarks(marksRes.bookmarks);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载书签与笔记失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onResync = () => void load();
    window.addEventListener('goread:sync-resync', onResync);
    return () => window.removeEventListener('goread:sync-resync', onResync);
  }, [load]);

  useSyncEvent((event) => {
    if (event.type === 'bookmarks.updated' || event.type === 'notes.updated' || event.type === 'book.deleted') {
      void load();
    }
  });

  const items = useMemo<TimelineItem[]>(() => {
    const all: TimelineItem[] = [
      ...notes.map((note) => ({ kind: 'note' as const, data: note, createdAt: note.createdAt })),
      ...bookmarks.map((bookmark) => ({ kind: 'bookmark' as const, data: bookmark, createdAt: bookmark.createdAt })),
    ];
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [notes, bookmarks]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (tab === 'notes' && item.kind !== 'note') return false;
      if (tab === 'bookmarks' && item.kind !== 'bookmark') return false;
      if (!needle) return true;
      const haystack =
        item.kind === 'note'
          ? `${item.data.content} ${item.data.quote} ${item.data.chapterTitle} ${item.data.bookTitle ?? ''}`
          : `${item.data.title} ${item.data.excerpt} ${item.data.chapterTitle ?? ''} ${item.data.bookTitle ?? ''}`;
      return haystack.toLowerCase().includes(needle);
    });
  }, [items, query, tab]);

  const jumpTo = (item: TimelineItem) => {
    const book = bookMap.get(item.data.bookId);
    const isPdf = book?.format === 'pdf' || item.data.bookFormat === 'pdf';
    if (isPdf) navigate(`/read/${item.data.bookId}?page=${item.data.pageNumber || 1}`);
    else
      navigate(
        `/read/${item.data.bookId}?at=${item.data.chapterIndex}:${Number(item.data.fraction || 0).toFixed(4)}`,
      );
  };

  const handleDelete = async (item: TimelineItem) => {
    setDeletingId(item.data.id);
    try {
      if (item.kind === 'note') {
        await api.deleteNote(item.data.id);
        setNotes((prev) => prev.filter((n) => n.id !== item.data.id));
        toast('笔记已删除', 'success');
      } else {
        await api.deleteBookmark(item.data.id);
        setBookmarks((prev) => prev.filter((b) => b.id !== item.data.id));
        toast('书签已删除', 'success');
      }
      setConfirmingId(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败，请稍后重试', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const tabs: { value: FilterTab; label: string; count: number; icon: typeof StickyNote }[] = [
    { value: 'all', label: '全部', count: items.length, icon: NotebookPen },
    { value: 'notes', label: '笔记', count: notes.length, icon: StickyNote },
    { value: 'bookmarks', label: '书签', count: bookmarks.length, icon: Bookmark },
  ];

  const dailyReviewNote = useMemo(() => {
    const pool = notes.filter((n) => n.quote.trim() || n.content.trim());
    if (!pool.length) return null;
    return pool[Math.abs(reviewSeed) % pool.length];
  }, [notes, reviewSeed]);

  return (
    <div className="notes-page">
      <PageHeader
        title="书签与笔记"
        actions={
          notes.length > 0 ? (
            <div className="notes-export-actions">
              <a className="btn btn-secondary btn-sm" href="/api/notes/export?format=md" download>
                <Download size={14} /> 导出 Markdown
              </a>
              <a className="btn btn-secondary btn-sm" href="/api/notes/export?format=json" download>
                <Download size={14} /> JSON
              </a>
            </div>
          ) : undefined
        }
      />

      {dailyReviewNote && (
        <section className="daily-review-card" aria-label="温故知新">
          <div className="daily-review-head">
            <span className="daily-review-badge">
              <Sparkles size={13} /> 温故知新
            </span>
            <div className="daily-review-actions">
              {notes.length > 1 && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setReviewSeed((s) => s + 1)}
                >
                  <RefreshCw size={13} /> 换一条
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => jumpTo({ kind: 'note', data: dailyReviewNote, createdAt: dailyReviewNote.createdAt })}
              >
                回到原文 <ArrowRight size={13} />
              </button>
            </div>
          </div>
          {dailyReviewNote.quote && (
            <blockquote className="daily-review-quote">“{quoteText(dailyReviewNote.quote, 220)}”</blockquote>
          )}
          {dailyReviewNote.content && <p className="daily-review-note">{dailyReviewNote.content}</p>}
          <div className="daily-review-meta">
            <span>《{dailyReviewNote.bookTitle ?? '未命名'}》</span>
            {dailyReviewNote.chapterTitle && <span>· {dailyReviewNote.chapterTitle}</span>}
          </div>
        </section>
      )}

      <div className="notes-toolbar">
        <div className="notes-tabs" role="tablist" aria-label="筛选书签与笔记">
          {tabs.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={tab === item.value}
                className={cn('notes-tab', tab === item.value && 'is-active')}
                onClick={() => setTab(item.value)}
              >
                <Icon size={16} />
                {item.label}
                <span>{item.count}</span>
              </button>
            );
          })}
        </div>
        <div className="search-field notes-search">
          <Search size={17} />
          <input
            type="search"
            placeholder="搜索笔记、摘录或书名…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="搜索书签与笔记"
          />
          {query && (
            <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="清空搜索">
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <NotesSkeleton />
      ) : error ? (
        <div className="state-card error-state">
          <div className="state-icon">
            <NotebookPen size={26} />
          </div>
          <h2>没能加载书签与笔记</h2>
          <p>{error}</p>
          <button type="button" className="btn btn-primary" onClick={() => void load()}>
            重新加载
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="state-card notes-empty">
          <div className="state-icon state-icon-paper">
            <Quote size={26} />
          </div>
          <h2>还没有书签或笔记</h2>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/')}>
            <BookOpen size={16} /> <span>去书架</span>
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="state-card notes-empty">
          <div className="state-icon">
            <Search size={24} />
          </div>
          <h2>没有匹配的结果</h2>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setQuery('');
              setTab('all');
            }}
          >
            清除筛选
          </button>
        </div>
      ) : (
        <>
          <div className="notes-result-hint">
            共 {filtered.length} 条记录
            {query && <span> · 搜索“{query}”</span>}
          </div>
          <div className="notes-grid">
            {filtered.map((item) => {
              const book = bookMap.get(item.data.bookId);
              const isPdf = book?.format === 'pdf' || item.data.bookFormat === 'pdf';
              const bookTitle = book?.title ?? item.data.bookTitle ?? '未知书籍';
              const isConfirming = confirmingId === item.data.id;
              const locationLabel =
                item.kind === 'note'
                  ? isPdf
                    ? `第 ${item.data.pageNumber || 1} 页`
                    : item.data.chapterTitle || `第 ${item.data.chapterIndex + 1} 章`
                  : isPdf
                    ? `第 ${item.data.pageNumber || 1} 页`
                    : item.data.chapterTitle || `第 ${item.data.chapterIndex + 1} 章`;
              return (
                <article key={`${item.kind}-${item.data.id}`} className={cn('note-card', `note-card-${item.kind}`)}>
                  <div className="note-card-accent" aria-hidden="true">
                    {item.kind === 'note' ? <StickyNote size={16} /> : <Bookmark size={16} />}
                  </div>
                  <header className="note-card-head">
                    <button
                      type="button"
                      className="note-card-book"
                      onClick={() => navigate(`/book/${item.data.bookId}`)}
                    >
                      {book ? (
                        <BookCover book={book as Book} className="note-card-cover" />
                      ) : (
                        <span className="note-card-cover-fallback">
                          <BookOpen size={16} />
                        </span>
                      )}
                      <span className="note-card-book-text">
                        <strong>{bookTitle}</strong>
                        <small>
                          {item.kind === 'note' ? '笔记' : '书签'} · {locationLabel}
                        </small>
                      </span>
                    </button>
                    <time className="note-card-time" title={formatDate(item.createdAt, true)}>
                      {relativeTime(item.createdAt)}
                    </time>
                  </header>

                  {item.kind === 'note' ? (
                    <>
                      {item.data.quote && (
                        <blockquote className="note-card-quote">
                          <Quote size={14} className="note-quote-icon" />
                          <span>{item.data.quote}</span>
                        </blockquote>
                      )}
                      <p className="note-card-content">{item.data.content}</p>
                    </>
                  ) : (
                    <>
                      <h3 className="note-card-title">{item.data.title}</h3>
                      {item.data.excerpt ? (
                        <p className="note-card-excerpt">{quoteText(item.data.excerpt, 220)}</p>
                      ) : null}
                    </>
                  )}

                  <footer className="note-card-foot">
                    <button type="button" className="note-jump-btn" onClick={() => jumpTo(item)}>
                      <BookOpen size={14} /> 回到原文
                      <ArrowRight size={13} />
                    </button>
                    {isConfirming ? (
                      <span className="note-delete-confirm">
                        <span>确定删除？</span>
                        <button
                          type="button"
                          className="btn btn-danger btn-xs"
                          disabled={deletingId === item.data.id}
                          onClick={() => void handleDelete(item)}
                        >
                          {deletingId === item.data.id ? '删除中…' : '删除'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() => setConfirmingId(null)}
                          aria-label="取消删除"
                        >
                          <ArrowLeft size={13} /> 取消
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="note-delete-btn"
                        onClick={() => setConfirmingId(item.data.id)}
                        aria-label="删除这条记录"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </footer>
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
