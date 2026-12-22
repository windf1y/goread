import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Bookmark,
  CheckCircle2,
  LibraryBig,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { Book, BookFormat, ReadingStatus } from '../../shared/types';
import { BOOK_FORMATS } from '../../shared/types';
import { BookCover } from '../components/BookCover';
import { PageHeader } from '../components/Layout';
import { UploadModal } from '../components/UploadModal';
import { useApp } from '../context/AppContext';
import {
  bookPercentLabel,
  cn,
  formatCount,
  formatLabel,
  formatWords,
  quoteText,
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
      <div className="hero-glow hero-glow-b" />
      <div className="hero-grid-lines" aria-hidden="true" />
      <div className="hero-copy">
        <div className="hero-eyebrow">
          <span className="hero-eyebrow-dot" />
          {hasStarted ? '继续上次的阅读' : '从这本书开始'}
          <span className="hero-eyebrow-sep">/</span>
          {formatLabel(book.format)}
        </div>
        <h2 className="hero-title">{book.title}</h2>
        <p className="hero-meta">
          <span>{book.author || '佚名'}</span>
          {book.chaptersCount > 0 && (
            <>
              <i />
              <span>共 {book.chaptersCount} 章</span>
            </>
          )}
          {book.wordCount > 0 && (
            <>
              <i />
              <span>{formatWords(book.wordCount)}</span>
            </>
          )}
        </p>
        {book.description ? (
          <p className="hero-desc">{quoteText(book.description, 96)}</p>
        ) : (
          <p className="hero-desc hero-desc-poetic">
            {hasStarted ? '书页停在离开的地方，故事正等你回来。' : '找一个安静的角落，翻开第一页。'}
          </p>
        )}
        <div className="hero-progress">
          <div className="hero-progress-top">
            <span className="hero-progress-label">{bookPercentLabel(book)}</span>
            <span className="hero-progress-time">
              {book.lastReadAt ? `上次阅读 · ${relativeTime(book.lastReadAt)}` : '尚未开始'}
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
            查看详情
          </button>
        </div>
      </div>
      <div className="hero-art">
        <div className="hero-orbit hero-orbit-one" />
        <div className="hero-orbit hero-orbit-two" />
        <button type="button" className="hero-book-button" onClick={onRead} aria-label={`${cta}：${book.title}`}>
          <div className="hero-book-shadow" />
          <BookCover book={book} className="hero-book-cover" eager />
          <span className="hero-book-ribbon">
            <Bookmark size={13} fill="currentColor" />
            正在阅读
          </span>
        </button>
        <div className="hero-art-caption">
          <span>NO.</span>
          {String(book.chaptersCount || 1).padStart(2, '0')}
          <i />
          <span>{new Date(book.addedAt).getFullYear()}</span>
        </div>
      </div>
    </section>
  );
}

function EmptyLibraryHero({ onUpload }: { onUpload: () => void }) {
  return (
    <section className="empty-hero">
      <div className="empty-hero-copy">
        <div className="eyebrow">YOUR PRIVATE LIBRARY</div>
        <h2 className="empty-hero-title">
          把第一本小说，
          <br />
          放进自己的书房。
        </h2>
        <p className="empty-hero-text">
          上传你收藏的电子书，墨读会提取目录、封面与正文。所有文件与阅读记录都保存在你的服务器上，手机、平板和电脑打开同一个地址，就能接着上次的进度继续读。
        </p>
        <div className="empty-hero-actions">
          <button type="button" className="btn btn-primary btn-lg" onClick={onUpload}>
            <Upload size={18} />
            上传第一本书
          </button>
          <span className="empty-hero-hint">支持 8 种电子书格式 · 重复文件自动识别</span>
        </div>
        <div className="empty-hero-formats">
          <span>支持格式</span>
          {BOOK_FORMATS.map((format) => (
            <b key={format}>{format === 'md' ? 'MD' : formatLabel(format)}</b>
          ))}
        </div>
      </div>
      <div className="empty-hero-art" aria-hidden="true">
        <div className="empty-art-glow" />
        <div className="empty-book empty-book-one">
          <span className="empty-book-series">墨读藏书 · 01</span>
          <strong>山海之间</strong>
          <em>散文集</em>
          <small>GOREAD LIBRARY</small>
        </div>
        <div className="empty-book empty-book-two">
          <span className="empty-book-series">墨读藏书 · 02</span>
          <strong>夜航船</strong>
          <em>小说</em>
          <small>GOREAD LIBRARY</small>
        </div>
        <div className="empty-book empty-book-three">
          <span className="empty-book-series">墨读藏书 · 03</span>
          <strong>拾光记</strong>
          <em>故事集</em>
          <small>GOREAD LIBRARY</small>
        </div>
        <div className="empty-art-spark empty-art-spark-one">✦</div>
        <div className="empty-art-spark empty-art-spark-two">✦</div>
        <div className="empty-art-caption">READ SLOWLY · LIVE DEEPLY</div>
      </div>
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
        <p className="book-row-desc">{book.description || '暂无简介。打开书籍详情可以补充作者与内容简介。'}</p>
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
  const { books, booksLoading, booksError, refreshBooks } = useApp();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [uploadOpen, setUploadOpen] = useState(false);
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
  const sort = searchParams.get('sort') ?? 'recent';

  useEffect(() => {
    setSearchText((prev) => (prev === q ? prev : q));
  }, [q]);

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

  const totalWords = useMemo(() => books.reduce((sum, book) => sum + book.wordCount, 0), [books]);

  const filteredBooks = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = books.filter((book) => {
      if (status !== 'all' && book.status !== status) return false;
      if (format !== 'all' && book.format !== format) return false;
      if (needle) {
        const haystack = `${book.title} ${book.author} ${book.publisher}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
    return sortBooks(list, sort);
  }, [books, format, q, sort, status]);

  const hasFilters = Boolean(q || status !== 'all' || format !== 'all');
  const clearFilters = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('q');
    next.delete('status');
    next.delete('format');
    setSearchParams(next, { replace: true });
    setSearchText('');
  };

  if (booksLoading && !books.length) return <LibrarySkeleton />;

  return (
    <div className="library-page">
      <PageHeader
        eyebrow="MY LIBRARY · 私人书房"
        title="我的书架"
        description={
          books.length > 0
            ? `这里安放着 ${books.length} 本书，以及 ${formatCount(totalWords)} 字等待相遇的故事。`
            : '一方只属于你的安静角落，收藏故事，也收藏读过的时光。'
        }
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

          <div className="library-metrics" aria-label="藏书概览">
            <div className="metric-item">
              <span className="metric-icon metric-icon-clay">
                <LibraryBig size={18} />
              </span>
              <div>
                <b>{books.length}</b>
                <span>本藏书</span>
              </div>
            </div>
            <div className="metric-divider" />
            <div className="metric-item">
              <span className="metric-icon metric-icon-sage">
                <Sparkles size={18} />
              </span>
              <div>
                <b>{totalWords > 0 ? formatCount(totalWords) : '—'}</b>
                <span>总字数</span>
              </div>
            </div>
            <div className="metric-divider" />
            <div className="metric-item">
              <span className="metric-icon metric-icon-gold">
                <CheckCircle2 size={18} />
              </span>
              <div>
                <b>{counts.finished ?? 0}</b>
                <span>本已读完</span>
              </div>
            </div>
            <div className="metric-divider" />
            <div className="metric-item">
              <span className="metric-icon metric-icon-ink">
                <BookOpen size={18} />
              </span>
              <div>
                <b>{counts.reading ?? 0}</b>
                <span>本正在读</span>
              </div>
            </div>
          </div>

          <section className="shelf" aria-label="全部藏书">
            <div className="shelf-head">
              <div className="shelf-title-wrap">
                <h2 className="shelf-title">全部藏书</h2>
                <span className="shelf-count">{hasFilters ? `${filteredBooks.length} / ${books.length}` : books.length}</span>
              </div>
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
                <p>换一个关键词，或清除筛选条件再看看。</p>
                <button type="button" className="btn btn-secondary" onClick={clearFilters}>
                  <X size={15} /> 清除筛选
                </button>
              </div>
            ) : view === 'grid' ? (
              <div className="book-grid">
                {filteredBooks.map((book) => (
                  <BookGridCard
                    key={book.id}
                    book={book}
                    onDetail={() => navigate(`/book/${book.id}`)}
                    onRead={() => navigate(`/read/${book.id}`)}
                  />
                ))}
              </div>
            ) : (
              <div className="book-list">
                {filteredBooks.map((book) => (
                  <BookListItem
                    key={book.id}
                    book={book}
                    onDetail={() => navigate(`/book/${book.id}`)}
                    onRead={() => navigate(`/read/${book.id}`)}
                  />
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
    </div>
  );
}
