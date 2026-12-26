import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  LibraryBig,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  Square,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Book, BookFormat, GlobalSearchResult, ReadingStatus } from '../../shared/types';
import { BOOK_FORMATS } from '../../shared/types';
import { api } from '../api';
import { BookCover } from '../components/BookCover';
import { PageHeader } from '../components/Layout';
import { Modal } from '../components/Modal';
import { UploadModal } from '../components/UploadModal';
import { useApp } from '../context/AppContext';
import {
  bookPercentLabel,
  cn,
  formatLabel,
  formatWords,
  relativeTime,
  STATUS_LABELS,
} from '../utils';

const SORT_OPTIONS = [
  { value: 'recent', label: '最近阅读' },
  { value: 'added', label: '最近添加' },
  { value: 'title', label: '书名排序' },
  { value: 'author', label: '作者排序' },
  { value: 'progress', label: '阅读进度' },
] as const;

const STATUS_TABS: { value: 'all' | ReadingStatus; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'reading', label: '在读' },
  { value: 'unread', label: '未读' },
  { value: 'finished', label: '已读完' },
];

const VIEW_KEY = 'goread.library.view.v1';

function sortBooks(books: Book[], sort: string): Book[] {
  const list = [...books];
  switch (sort) {
    case 'added':
      return list.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    case 'title':
      return list.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    case 'author':
      return list.sort(
        (a, b) =>
          (a.author ? 0 : 1) - (b.author ? 0 : 1) ||
          a.author.localeCompare(b.author, 'zh-CN') ||
          a.title.localeCompare(b.title, 'zh-CN'),
      );
    case 'progress':
      return list.sort((a, b) => b.progress - a.progress || (b.lastReadAt ?? b.addedAt).localeCompare(a.lastReadAt ?? a.addedAt));
    case 'recent':
    default:
      return list.sort((a, b) => (b.lastReadAt ?? b.addedAt).localeCompare(a.lastReadAt ?? a.addedAt));
  }
}

function ContinueHero({
  book,
  onRead,
  onDetail,
}: {
  book: Book;
  onRead: () => void;
  onDetail: () => void;
}) {
  const hasStarted = Boolean(book.lastReadAt);
  const cta = book.status === 'finished' ? '重温这本书' : hasStarted ? '继续阅读' : '开始阅读';
  return (
    <section className="hero-card" aria-label="继续阅读">
      <div className="hero-glow hero-glow-a" />
      <div className="hero-copy">
        <p className="hero-meta">
          <span>{book.author || '佚名'}</span>
          <i />
          <span>{formatLabel(book.format)}</span>
          {book.wordCount > 0 && (
            <>
              <i />
              <span>{formatWords(book.wordCount)}</span>
            </>
          )}
        </p>
        <h2 className="hero-title">{book.title}</h2>
        <div className="hero-progress">
          <div className="hero-progress-top">
            <span className="hero-progress-label">{bookPercentLabel(book)}</span>
            <span className="hero-progress-time">
              {book.lastReadAt ? relativeTime(book.lastReadAt) : '尚未开始'}
            </span>
          </div>
          <div className="progress-track hero-progress-track">
            <div className="progress-fill" style={{ width: `${Math.round(book.progress * 100)}%` }} />
          </div>
        </div>
        <div className="hero-actions">
          <button type="button" className="btn btn-hero-primary" onClick={onRead}>
            <BookOpen size={17} />
            {cta}
            <ArrowRight size={16} />
          </button>
          <button type="button" className="btn btn-hero-ghost" onClick={onDetail}>
            详情
          </button>
        </div>
      </div>
      <div className="hero-art">
        <button type="button" className="hero-book-button" onClick={onRead} aria-label={`${cta}：${book.title}`}>
          <div className="hero-book-shadow" />
          <BookCover book={book} className="hero-book-cover" eager />
        </button>
      </div>
    </section>
  );
}

function EmptyLibraryHero({ onUpload }: { onUpload: () => void }) {
  return (
    <section className="library-empty">
      <div className="library-empty-icon">
        <BookOpen size={30} />
      </div>
      <h2>书架空着</h2>
      <button type="button" className="btn btn-primary btn-lg" onClick={onUpload}>
        <Upload size={18} />
        上传第一本书
      </button>
      <p>{BOOK_FORMATS.map((format) => (format === 'md' ? 'MD' : formatLabel(format))).join(' · ')}</p>
    </section>
  );
}

function BookGridCard({
  book,
  onDetail,
  onRead,
}: {
  book: Book;
  onDetail: () => void;
  onRead: () => void;
}) {
  const readLabel = book.status === 'finished' ? '重温' : book.status === 'unread' ? '开始阅读' : '继续阅读';
  return (
    <div
      className="book-card"
      role="link"
      tabIndex={0}
      onClick={onDetail}
      onKeyDown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
          event.preventDefault();
          onDetail();
        }
      }}
      aria-label={`查看《${book.title}》详情`}
    >
      <div className="book-card-cover-wrap">
        <BookCover book={book} className="book-card-cover" />
        {book.status === 'finished' && (
          <span className="cover-status-flag cover-status-finished">
            <CheckCircle2 size={12} /> 已读完
          </span>
        )}
        {book.status === 'reading' && <span className="cover-status-flag cover-status-reading">在读</span>}
        <div className="book-card-hover">
          <button
            type="button"
            className="quick-read-btn"
            onClick={(event) => {
              event.stopPropagation();
              onRead();
            }}
          >
            <BookOpen size={15} />
            {readLabel}
          </button>
        </div>
      </div>
      <div className="book-card-info">
        <h3 className="book-card-title" title={book.title}>
          {book.title}
        </h3>
        <p className="book-card-author">{book.author || '佚名'}</p>
        <div className="book-card-progress">
          <div className="progress-track">
            <div
              className={cn('progress-fill', book.status === 'finished' && 'is-done')}
              style={{ width: `${Math.round(book.progress * 100)}%` }}
            />
          </div>
          <span className={cn('book-card-percent', book.status === 'finished' && 'is-done')}>
            {bookPercentLabel(book)}
          </span>
        </div>
      </div>
    </div>
  );
}

function BookListItem({
  book,
  onDetail,
  onRead,
}: {
  book: Book;
  onDetail: () => void;
  onRead: () => void;
}) {
  return (
    <div
      className="book-row"
      role="link"
      tabIndex={0}
      onClick={onDetail}
      onKeyDown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
          event.preventDefault();
          onDetail();
        }
      }}
      aria-label={`查看《${book.title}》详情`}
    >
      <BookCover book={book} className="book-row-cover" />
      <div className="book-row-main">
        <div className="book-row-title-line">
          <h3>{book.title}</h3>
          <span className={`status-pill status-${book.status}`}>{STATUS_LABELS[book.status]}</span>
          <span className="format-pill">{formatLabel(book.format)}</span>
        </div>
        <p className="book-row-author">{book.author || '佚名'}</p>
        {book.description && <p className="book-row-desc">{book.description}</p>}
        <div className="book-row-facts">
          {book.chaptersCount > 0 && <span>{book.chaptersCount} 章</span>}
          {book.wordCount > 0 && <span>{formatWords(book.wordCount)}</span>}
          <span>{book.lastReadAt ? `${relativeTime(book.lastReadAt)}读过` : `${relativeTime(book.addedAt)}加入`}</span>
        </div>
      </div>
      <div className="book-row-progress">
        <div className="book-row-progress-top">
          <span>{bookPercentLabel(book)}</span>
          <b>{Math.round(book.progress * 100)}%</b>
        </div>
        <div className="progress-track">
          <div
            className={cn('progress-fill', book.status === 'finished' && 'is-done')}
            style={{ width: `${Math.round(book.progress * 100)}%` }}
          />
        </div>
      </div>
      <button
        type="button"
        className="btn btn-secondary btn-sm book-row-read"
        onClick={(event) => {
          event.stopPropagation();
          onRead();
        }}
      >
        <BookOpen size={15} />
        {book.status === 'unread' ? '开始阅读' : book.status === 'finished' ? '重温' : '继续阅读'}
      </button>
    </div>
  );
}

function LibrarySkeleton() {
  return (
    <div className="library-page">
      <div className="skeleton skeleton-eyebrow" />
      <div className="skeleton skeleton-title" />
      <div className="skeleton skeleton-hero" />
      <div className="skeleton-grid">
        {Array.from({ length: 8 }).map((_, index) => (
          <div className="skeleton-card" key={index}>
            <div className="skeleton skeleton-cover" />
            <div className="skeleton skeleton-line w-70" />
            <div className="skeleton skeleton-line w-40" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function LibraryPage() {
  const { books, booksLoading, booksError, refreshBooks, upsertBook, removeBook, toast } = useApp();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchTagInput, setBatchTagInput] = useState('');
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const [globalResults, setGlobalResults] = useState<GlobalSearchResult[]>([]);
  const [globalLoading, setGlobalLoading] = useState(false);
  const [globalTruncated, setGlobalTruncated] = useState(false);
  const [view, setView] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });
  const [searchText, setSearchText] = useState(searchParams.get('q') ?? '');

  const q = searchParams.get('q') ?? '';
  const status = searchParams.get('status') ?? 'all';
  const format = searchParams.get('format') ?? 'all';
  const activeTag = searchParams.get('tag') ?? '';
  const sort = searchParams.get('sort') ?? 'recent';

  useEffect(() => {
    setSearchText((prev) => (prev === q ? prev : q));
  }, [q]);

  useEffect(() => {
    if (!globalSearchOpen) return;
    const trimmed = globalQuery.trim();
    if (!trimmed) {
      setGlobalResults([]);
      setGlobalTruncated(false);
      setGlobalLoading(false);
      return;
    }
    let cancelled = false;
    setGlobalLoading(true);
    const timer = window.setTimeout(() => {
      api
        .searchGlobal(trimmed)
        .then((res) => {
          if (cancelled) return;
          setGlobalResults(res.results);
          setGlobalTruncated(res.truncated);
        })
        .catch(() => {
          if (!cancelled) setGlobalResults([]);
        })
        .finally(() => {
          if (!cancelled) setGlobalLoading(false);
        });
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [globalQuery, globalSearchOpen]);

  const setParam = (key: string, value: string, fallback?: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || value === fallback) next.delete(key);
    else next.set(key, value);
    setSearchParams(next, { replace: true });
  };

  const changeView = (nextView: 'grid' | 'list') => {
    setView(nextView);
    try {
      localStorage.setItem(VIEW_KEY, nextView);
    } catch {
      // ignore storage restrictions
    }
  };

  const heroBook = useMemo(() => {
    const read = books.filter((b) => b.lastReadAt).sort((a, b) => b.lastReadAt!.localeCompare(a.lastReadAt!));
    if (read.length) return read[0];
    const reading = books.find((b) => b.status === 'reading');
    if (reading) return reading;
    return [...books].sort((a, b) => b.addedAt.localeCompare(a.addedAt))[0] ?? null;
  }, [books]);

  const counts = useMemo(() => {
    const result: Record<string, number> = { all: books.length, unread: 0, reading: 0, finished: 0 };
    for (const book of books) result[book.status] = (result[book.status] ?? 0) + 1;
    return result;
  }, [books]);

  const allTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const book of books) {
      for (const tag of book.tags ?? []) {
        map.set(tag, (map.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
  }, [books]);

  const filteredBooks = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = books.filter((book) => {
      if (status !== 'all' && book.status !== status) return false;
      if (format !== 'all' && book.format !== format) return false;
      if (activeTag && !(book.tags ?? []).includes(activeTag)) return false;
      if (needle) {
        const haystack = `${book.title} ${book.author} ${book.publisher} ${(book.tags ?? []).join(' ')}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
    return sortBooks(list, sort);
  }, [activeTag, books, format, q, sort, status]);

  const hasFilters = Boolean(q || status !== 'all' || format !== 'all' || activeTag);
  const clearFilters = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('q');
    next.delete('status');
    next.delete('format');
    next.delete('tag');
    setSearchParams(next, { replace: true });
    setSearchText('');
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const runBatch = async (
    action: 'delete' | 'status' | 'addTag' | 'removeTag',
    extra: { status?: ReadingStatus; tag?: string } = {},
  ) => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    if (action === 'delete' && !window.confirm(`确定永久删除选中的 ${ids.length} 本书吗？此操作无法恢复。`)) {
      return;
    }
    setBatchBusy(true);
    try {
      const res = await api.batchBooks({ ids, action, ...extra });
      for (const b of res.updated) upsertBook(b);
      for (const id of res.deletedIds) removeBook(id);
      setSelectedIds(new Set());
      if (action === 'addTag') setBatchTagInput('');
      toast(
        action === 'delete'
          ? `已删除 ${res.deletedIds.length} 本书`
          : action === 'addTag'
            ? `已为 ${res.updated.length} 本书添加标签「${extra.tag}」`
            : `已更新 ${res.updated.length} 本书的状态`,
        'success',
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : '批量操作失败', 'error');
    } finally {
      setBatchBusy(false);
    }
  };

  if (booksLoading && !books.length) return <LibrarySkeleton />;

  return (
    <div className="library-page">
      <PageHeader
        title="我的书架"
        actions={
          books.length > 0 ? (
            <button type="button" className="btn btn-primary btn-lg upload-cta" onClick={() => setUploadOpen(true)}>
              <Upload size={18} />
              上传书籍
            </button>
          ) : undefined
        }
      />

      {booksError && !books.length ? (
        <div className="state-card error-state">
          <div className="state-icon">
            <LibraryBig size={26} />
          </div>
          <h2>没能打开你的书房</h2>
          <p>{booksError}</p>
          <button type="button" className="btn btn-primary" onClick={() => void refreshBooks()}>
            <RefreshCw size={16} /> 重新加载
          </button>
        </div>
      ) : books.length === 0 ? (
        <EmptyLibraryHero onUpload={() => setUploadOpen(true)} />
      ) : (
        <>
          {heroBook && (
            <ContinueHero
              book={heroBook}
              onRead={() => navigate(`/read/${heroBook.id}`)}
              onDetail={() => navigate(`/book/${heroBook.id}`)}
            />
          )}

          <section className="shelf" aria-label="全部藏书">
            <div className="shelf-head">
              <div className="shelf-title-wrap">
                <h2 className="shelf-title">全部藏书</h2>
                <span className="shelf-count">{hasFilters ? `${filteredBooks.length} / ${books.length}` : books.length}</span>
              </div>
              <div className="shelf-head-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setGlobalQuery(searchText);
                    setGlobalSearchOpen(true);
                  }}
                >
                  <Search size={15} />
                  <span>跨书搜正文</span>
                </button>
                <button
                  type="button"
                  className={cn('btn btn-secondary btn-sm', batchMode && 'is-active')}
                  onClick={() => {
                    setBatchMode((prev) => !prev);
                    setSelectedIds(new Set());
                  }}
                >
                  <CheckSquare size={15} />
                  <span>{batchMode ? '退出批量' : '批量管理'}</span>
                </button>
                <div className="shelf-view-toggle" role="group" aria-label="切换视图">
                  <button
                    type="button"
                    className={cn('view-toggle-btn', view === 'grid' && 'is-active')}
                    onClick={() => changeView('grid')}
                    aria-label="网格视图"
                    aria-pressed={view === 'grid'}
                  >
                    <LayoutGrid size={17} />
                  </button>
                  <button
                    type="button"
                    className={cn('view-toggle-btn', view === 'list' && 'is-active')}
                    onClick={() => changeView('list')}
                    aria-label="列表视图"
                    aria-pressed={view === 'list'}
                  >
                    <List size={18} />
                  </button>
                </div>
              </div>
            </div>

            {allTags.length > 0 && (
              <div className="shelf-tag-bar" role="group" aria-label="按标签筛选">
                <Tag size={14} />
                <button
                  type="button"
                  className={cn('shelf-tag-chip', !activeTag && 'is-active')}
                  onClick={() => setParam('tag', '', '')}
                >
                  全部标签
                </button>
                {allTags.map(([tag, count]) => (
                  <button
                    key={tag}
                    type="button"
                    className={cn('shelf-tag-chip', activeTag === tag && 'is-active')}
                    onClick={() => setParam('tag', activeTag === tag ? '' : tag, '')}
                  >
                    #{tag} <span>{count}</span>
                  </button>
                ))}
              </div>
            )}

            {batchMode && (
              <div className="shelf-batch-bar">
                <div className="shelf-batch-left">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      if (selectedIds.size === filteredBooks.length) setSelectedIds(new Set());
                      else setSelectedIds(new Set(filteredBooks.map((b) => b.id)));
                    }}
                  >
                    {selectedIds.size === filteredBooks.length && filteredBooks.length > 0 ? '取消全选' : '全选当前'}
                  </button>
                  <span>已选 {selectedIds.size} 本</span>
                </div>
                <div className="shelf-batch-right">
                  <input
                    className="input batch-tag-input"
                    placeholder="输入标签名…"
                    value={batchTagInput}
                    onChange={(event) => setBatchTagInput(event.target.value)}
                    maxLength={24}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={batchBusy || !selectedIds.size || !batchTagInput.trim()}
                    onClick={() => void runBatch('addTag', { tag: batchTagInput.trim() })}
                  >
                    加标签
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={batchBusy || !selectedIds.size}
                    onClick={() => void runBatch('status', { status: 'finished' })}
                  >
                    标为已读
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost-danger btn-sm"
                    disabled={batchBusy || !selectedIds.size}
                    onClick={() => void runBatch('delete')}
                  >
                    <Trash2 size={14} /> 删除
                  </button>
                </div>
              </div>
            )}

            <div className="shelf-toolbar">
              <div className="shelf-tabs" role="tablist" aria-label="按阅读状态筛选">
                {STATUS_TABS.map((tab) => (
                  <button
                    key={tab.value}
                    type="button"
                    role="tab"
                    aria-selected={status === tab.value}
                    className={cn('shelf-tab', status === tab.value && 'is-active')}
                    onClick={() => setParam('status', tab.value, 'all')}
                  >
                    {tab.label}
                    <span>{counts[tab.value] ?? 0}</span>
                  </button>
                ))}
              </div>
              <div className="shelf-tools">
                <div className="search-field">
                  <Search size={17} />
                  <input
                    type="search"
                    placeholder="搜索书名、作者…"
                    value={searchText}
                    onChange={(event) => {
                      setSearchText(event.target.value);
                      setParam('q', event.target.value.trim(), '');
                    }}
                    aria-label="搜索书架"
                  />
                  {searchText && (
                    <button
                      type="button"
                      className="search-clear"
                      onClick={() => {
                        setSearchText('');
                        setParam('q', '', '');
                      }}
                      aria-label="清空搜索"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
                <label className="select-wrap">
                  <span className="sr-only">按格式筛选</span>
                  <select value={format} onChange={(event) => setParam('format', event.target.value, 'all')}>
                    <option value="all">全部格式</option>
                    {BOOK_FORMATS.map((fmt: BookFormat) => (
                      <option key={fmt} value={fmt}>
                        {fmt === 'md' ? 'Markdown' : formatLabel(fmt)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="select-wrap">
                  <span className="sr-only">排序方式</span>
                  <select value={sort} onChange={(event) => setParam('sort', event.target.value, 'recent')}>
                    {SORT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            {filteredBooks.length === 0 ? (
              <div className="state-card shelf-empty">
                <div className="state-icon">
                  <Search size={24} />
                </div>
                <h3>没有找到符合条件的书</h3>
                <button type="button" className="btn btn-secondary" onClick={clearFilters}>
                  <X size={15} /> 清除筛选
                </button>
              </div>
            ) : view === 'grid' ? (
              <div className="book-grid">
                {filteredBooks.map((book) => (
                  <div key={book.id} className={cn('book-select-wrap', batchMode && selectedIds.has(book.id) && 'is-selected')}>
                    {batchMode && (
                      <button
                        type="button"
                        className="book-select-check"
                        onClick={() => toggleSelect(book.id)}
                        aria-label={`选择 ${book.title}`}
                      >
                        {selectedIds.has(book.id) ? <CheckSquare size={18} /> : <Square size={18} />}
                      </button>
                    )}
                    <BookGridCard
                      book={book}
                      onDetail={() => (batchMode ? toggleSelect(book.id) : navigate(`/book/${book.id}`))}
                      onRead={() => (batchMode ? toggleSelect(book.id) : navigate(`/read/${book.id}`))}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="book-list">
                {filteredBooks.map((book) => (
                  <div key={book.id} className={cn('book-select-wrap', batchMode && selectedIds.has(book.id) && 'is-selected')}>
                    {batchMode && (
                      <button
                        type="button"
                        className="book-select-check"
                        onClick={() => toggleSelect(book.id)}
                        aria-label={`选择 ${book.title}`}
                      >
                        {selectedIds.has(book.id) ? <CheckSquare size={18} /> : <Square size={18} />}
                      </button>
                    )}
                    <BookListItem
                      book={book}
                      onDetail={() => (batchMode ? toggleSelect(book.id) : navigate(`/book/${book.id}`))}
                      onRead={() => (batchMode ? toggleSelect(book.id) : navigate(`/read/${book.id}`))}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onOpenBook={(bookId) => navigate(`/book/${bookId}`)}
      />

      <Modal open={globalSearchOpen} onClose={() => setGlobalSearchOpen(false)} title="跨书全文检索">
        <div className="global-search-modal">
          <div className="search-field">
            <Search size={16} />
            <input
              type="search"
              autoFocus
              placeholder="在所有电子书正文中搜索关键词…"
              value={globalQuery}
              onChange={(event) => setGlobalQuery(event.target.value)}
            />
            {globalQuery && (
              <button type="button" className="search-clear" onClick={() => setGlobalQuery('')} aria-label="清空">
                <X size={14} />
              </button>
            )}
          </div>
          <div className="global-search-status">
            {globalLoading
              ? '正在检索全库…'
              : globalQuery.trim()
                ? `找到 ${globalResults.length} 处匹配${globalTruncated ? '（仅显示前 60 条，可输入更精确关键词）' : ''}`
                : '支持在 TXT / EPUB / MOBI / AZW3 / FB2 / HTML / MD 正文中全文检索'}
          </div>
          <div className="global-search-list">
            {globalResults.map((item) => (
              <button
                key={`${item.bookId}-${item.chapterIndex}`}
                type="button"
                className="global-search-item"
                onClick={() => {
                  setGlobalSearchOpen(false);
                  navigate(`/read/${item.bookId}?at=${item.chapterIndex}:${item.fraction.toFixed(4)}`);
                }}
              >
                <div className="global-search-item-head">
                  <strong>《{item.bookTitle}》</strong>
                  <span>{item.chapterTitle} · {item.occurrences} 处</span>
                </div>
                <p>{item.snippet}</p>
              </button>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
}
