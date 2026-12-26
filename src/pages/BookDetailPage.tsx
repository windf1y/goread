import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bookmark,
  CalendarDays,
  Camera,
  CheckCircle2,
  CloudDownload,
  FileText,
  LoaderCircle,
  Pencil,
  Quote,
  StickyNote,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type { Book, BookDetail, Bookmark as BookmarkType, Note, ReadingStatus } from '../../shared/types';
import { ApiError, api } from '../api';
import { downloadBookOffline, evictBookChapters, getCachedChapterCount } from '../cache/chapterCache';
import { BookCover } from '../components/BookCover';
import { ConfirmDialog, Modal } from '../components/Modal';
import { GlobalSpinner } from '../components/Layout';
import { useApp, useSyncEvent } from '../context/AppContext';
import {
  cn,
  formatBytes,
  formatDate,
  formatLabel,
  formatPercent,
  formatWords,
  quoteText,
  relativeTime,
  STATUS_LABELS,
} from '../utils';

function mergeBookDetail(detail: BookDetail, patch: Book): BookDetail {
  return { ...detail, ...patch, chapters: detail.chapters };
}

export function BookDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { upsertBook, removeBook, toast } = useApp();
  const [book, setBook] = useState<BookDetail | null>(null);
  const [bookmarks, setBookmarks] = useState<BookmarkType[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [cachedChapters, setCachedChapters] = useState(0);
  const [cachingOffline, setCachingOffline] = useState(false);
  const offlineAbortRef = useRef<AbortController | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);

  const loadBook = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { book: detail } = await api.getBook(id);
      setBook(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : '书籍加载失败。');
    } finally {
      setLoading(false);
    }
  }, [id]);

  const loadCollections = useCallback(async () => {
    try {
      const [marks, noteList] = await Promise.all([api.listBookmarks(id), api.listNotes(id)]);
      setBookmarks(marks.bookmarks);
      setNotes(noteList.notes);
    } catch {
      // Collections are supplementary; the detail page still works if they fail.
    }
  }, [id]);

  useEffect(() => {
    void loadBook();
    void loadCollections();
    void getCachedChapterCount(id).then(setCachedChapters).catch(() => undefined);
    return () => {
      offlineAbortRef.current?.abort();
    };
  }, [id, loadBook, loadCollections]);

  useSyncEvent((event) => {
    if (event.bookId !== id && (event.payload.bookId as string | undefined) !== id) return;
    if (event.type === 'book.updated' || event.type === 'progress.updated') {
      const patch = event.payload.book as Book | undefined;
      if (patch) setBook((prev) => (prev ? mergeBookDetail(prev, patch) : prev));
    } else if (event.type === 'bookmarks.updated' || event.type === 'notes.updated') {
      void loadCollections();
    } else if (event.type === 'book.deleted') {
      removeBook(id);
      toast('这本书已被删除', 'info');
      navigate('/', { replace: true });
    }
  });

  // SSE reconnects ask open views to reconcile anything missed while offline.
  useEffect(() => {
    const onResync = () => {
      void api
        .getBook(id)
        .then(({ book: detail }) => setBook(detail))
        .catch(() => undefined);
      void loadCollections();
    };
    window.addEventListener('goread:sync-resync', onResync);
    return () => window.removeEventListener('goread:sync-resync', onResync);
  }, [id, loadCollections]);

  const applyBook = (patch: Book, prepend = false) => {
    setBook((prev) => (prev ? mergeBookDetail(prev, patch) : prev));
    upsertBook(patch, prepend);
  };

  const readBook = () => {
    if (!book) return;
    navigate(`/read/${book.id}`);
  };

  const handleOfflineToggle = async () => {
    if (!book || book.format === 'pdf') return;
    if (cachingOffline) {
      offlineAbortRef.current?.abort();
      setCachingOffline(false);
      toast('已暂停离线缓存', 'info');
      return;
    }
    if (book.chaptersCount > 0 && cachedChapters >= book.chaptersCount) {
      await evictBookChapters(book.id);
      setCachedChapters(0);
      toast('已清理本书离线缓存', 'info');
      return;
    }
    const controller = new AbortController();
    offlineAbortRef.current = controller;
    setCachingOffline(true);
    try {
      const result = await downloadBookOffline(
        book,
        (done) => setCachedChapters(done),
        controller.signal,
      );
      if (!controller.signal.aborted) {
        toast(`已缓存全部 ${result.cached} 章，断网也可阅读`, 'success');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : '离线缓存失败，请稍后重试', 'error');
    } finally {
      setCachingOffline(false);
      offlineAbortRef.current = null;
    }
  };

  const handleCoverUpload = async (file: File | undefined) => {
    if (!file || !book) return;
    if (file.size > 10 * 1024 * 1024) {
      toast('封面图片不能超过 10MB', 'error');
      return;
    }
    setCoverBusy(true);
    try {
      const { book: updated } = await api.uploadCover(book.id, file);
      applyBook(updated);
      toast('封面已更新', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '封面上传失败', 'error');
    } finally {
      setCoverBusy(false);
      if (coverInputRef.current) coverInputRef.current.value = '';
    }
  };

  const handleDelete = async () => {
    if (!book) return;
    setDeleting(true);
    try {
      await api.deleteBook(book.id);
      removeBook(book.id);
      setDeleteOpen(false);
      toast(`已删除《${book.title}》`, 'success');
      navigate('/', { replace: true });
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败，请稍后重试', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const jumpTo = (chapterIndex: number, fraction: number, pageNumber: number) => {
    if (!book) return;
    if (book.format === 'pdf') navigate(`/read/${book.id}?page=${Math.max(1, pageNumber || 1)}`);
    else navigate(`/read/${book.id}?at=${chapterIndex}:${clampFraction(fraction)}`);
  };

  if (loading) return <GlobalSpinner label="正在翻开这本书…" />;

  if (error || !book) {
    return (
      <div className="library-page">
        <div className="state-card error-state">
          <div className="state-icon">
            <FileText size={26} />
          </div>
          <h2>找不到这本书</h2>
          <p>{error ?? '它可能已从书架中移除，或者链接不正确。'}</p>
          <div className="state-actions">
            <Link to="/" className="btn btn-primary">
              <ArrowLeft size={16} /> <span>返回书架</span>
            </Link>
            <button type="button" className="btn btn-secondary" onClick={() => void loadBook()}>
              重试
            </button>
          </div>
        </div>
      </div>
    );
  }

  const cta = book.status === 'finished' ? '重温这本书' : book.status === 'unread' ? '开始阅读' : '继续阅读';
  const chapter =
    book.chaptersCount > 0 ? book.chapters[Math.min(book.currentChapter, book.chapters.length - 1)] : null;
  const isPdf = book.format === 'pdf';
  const progressDetail = isPdf
    ? book.status === 'finished'
      ? `共 ${book.pdfPageCount || '—'} 页`
      : book.pdfPageCount > 0
        ? `第 ${book.pdfPage} / ${book.pdfPageCount} 页`
        : ''
    : book.status === 'finished'
      ? `共 ${book.chaptersCount} 章`
      : book.status === 'reading' && chapter
        ? `第 ${book.currentChapter + 1} 章 · ${chapter.title}`
        : `共 ${book.chaptersCount} 章`;

  return (
    <div className="detail-page">
      <div className="detail-topbar">
        <Link to="/" className="back-link">
          <ArrowLeft size={17} />
          <span>返回书架</span>
        </Link>
        <span className="detail-topbar-sep">/</span>
        <span className="detail-topbar-current">书籍详情</span>
      </div>

      <section className="detail-hero">
        <div className="detail-cover-stage">
          <div className="detail-cover-halo" />
          <div className="detail-cover-lines" aria-hidden="true" />
          <div className="detail-cover-wrap">
            <BookCover book={book} className="detail-cover" eager />
          </div>
          <div className="detail-cover-actions">
            <input
              ref={coverInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/bmp"
              className="sr-only"
              onChange={(event) => void handleCoverUpload(event.target.files?.[0])}
            />
            <button
              type="button"
              className="btn btn-quiet-on-warm btn-sm"
              disabled={coverBusy}
              onClick={() => coverInputRef.current?.click()}
            >
              {coverBusy ? <UploadCloud size={15} className="bounce-soft" /> : <Camera size={15} />}
              <span>{coverBusy ? '正在上传…' : '更换封面'}</span>
            </button>
          </div>
        </div>

        <div className="detail-info">
          <div className="detail-badges">
            <span className="format-badge">{formatLabel(book.format)}</span>
            <span className={`status-pill status-${book.status}`}>
              {book.status === 'finished' && <CheckCircle2 size={13} />}
              <span>{STATUS_LABELS[book.status]}</span>
            </span>
            <span className="detail-fact-chip">{formatBytes(book.fileSize)}</span>
            {(book.tags ?? []).map((tag) => (
              <span key={tag} className="detail-tag-chip">#{tag}</span>
            ))}
          </div>
          <h1 className="detail-title">{book.title}</h1>
          <p className="detail-author">
            {book.author || '佚名'} <span>著</span>
          </p>
          <p className={cn('detail-description', !book.description && 'is-placeholder')}>
            {book.description || '暂无简介'}
          </p>

          <div className="detail-progress-card">
            <div className="detail-progress-head">
              <div>
                <div className="detail-progress-eyebrow">阅读进度</div>
                <div className="detail-progress-value">{formatPercent(book.progress)}</div>
              </div>
              <div className="detail-progress-meta">
                <span>{progressDetail}</span>
                {book.lastReadAt && <span>{relativeTime(book.lastReadAt)}读过</span>}
              </div>
            </div>
            <div className="progress-track detail-progress-track">
              <div
                className={cn('progress-fill', book.status === 'finished' && 'is-done')}
                style={{ width: `${Math.round(book.progress * 100)}%` }}
              />
            </div>
          </div>

          <div className="detail-actions">
            <button type="button" className="btn btn-primary btn-lg detail-read-btn" onClick={readBook}>
              <BookOpen size={19} />
              {cta}
              <ArrowRight size={17} />
            </button>
            <button type="button" className="btn btn-secondary btn-lg" onClick={() => setEditOpen(true)}>
              <Pencil size={16} />
              <span>编辑信息</span>
            </button>
            {!isPdf && book.chaptersCount > 0 && (
              <button
                type="button"
                className={cn(
                  'btn btn-secondary btn-lg',
                  cachedChapters >= book.chaptersCount && !cachingOffline && 'is-cached',
                )}
                onClick={() => void handleOfflineToggle()}
                title={cachedChapters >= book.chaptersCount ? '点击清理本书离线缓存' : '缓存全部章节以便离线阅读'}
              >
                {cachingOffline ? (
                  <LoaderCircle size={16} className="spin" />
                ) : cachedChapters >= book.chaptersCount ? (
                  <CheckCircle2 size={16} />
                ) : (
                  <CloudDownload size={16} />
                )}
                <span>
                  {cachingOffline
                    ? `缓存中 ${cachedChapters}/${book.chaptersCount}`
                    : cachedChapters >= book.chaptersCount
                      ? '已离线缓存'
                      : cachedChapters > 0
                        ? `离线缓存 (${cachedChapters}/${book.chaptersCount})`
                        : '离线缓存'}
                </span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost-danger btn-lg"
              onClick={() => setDeleteOpen(true)}
              aria-label="删除这本书"
            >
              <Trash2 size={17} />
              <span className="detail-delete-label">删除</span>
            </button>
          </div>

          <dl className="detail-facts">
            {!isPdf && (
              <div>
                <dt>章节</dt>
                <dd>{book.chaptersCount} 章</dd>
              </div>
            )}
            <div>
              <dt>字数</dt>
              <dd>{book.wordCount > 0 ? formatWords(book.wordCount) : '—'}</dd>
            </div>
            <div>
              <dt>加入时间</dt>
              <dd>{formatDate(book.addedAt)}</dd>
            </div>
            {book.publisher && (
              <div>
                <dt>出版社</dt>
                <dd>{book.publisher}</dd>
              </div>
            )}
            {book.pubDate && (
              <div>
                <dt>出版日期</dt>
                <dd>{book.pubDate}</dd>
              </div>
            )}
            {book.isbn && (
              <div>
                <dt>ISBN</dt>
                <dd>{book.isbn}</dd>
              </div>
            )}
            <div>
              <dt>原始文件</dt>
              <dd title={book.originalName}>{quoteText(book.originalName, 34)}</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="detail-marginalia">
        <div className="detail-section-head">
          <div>
            <h2>书签与笔记</h2>
          </div>
          <div className="detail-section-counts">
            <span>
              <Bookmark size={15} /> <span>{bookmarks.length} 个书签</span>
            </span>
            <span>
              <StickyNote size={15} /> <span>{notes.length} 条笔记</span>
            </span>
          </div>
        </div>

        <div className="detail-marginalia-grid">
          <div className="marginalia-column">
            <h3 className="marginalia-column-title">
              <span className="marginalia-title-icon clay">
                <Bookmark size={16} />
              </span>
              书签
              <b>{bookmarks.length}</b>
            </h3>
            {bookmarks.length === 0 ? (
              <div className="marginalia-empty">
                <Bookmark size={22} />
                <p>暂无书签</p>
              </div>
            ) : (
              <div className="marginalia-list">
                {bookmarks.map((bookmark) => (
                  <button
                    key={bookmark.id}
                    type="button"
                    className="marginalia-item"
                    onClick={() => jumpTo(bookmark.chapterIndex, bookmark.fraction, bookmark.pageNumber)}
                  >
                    <div className="marginalia-item-top">
                      <span className="marginalia-location">
                        {isPdf
                          ? `第 ${bookmark.pageNumber || 1} 页`
                          : `第 ${bookmark.chapterIndex + 1} 章${bookmark.chapterTitle ? ` · ${bookmark.chapterTitle}` : ''}`}
                      </span>
                      <span className="marginalia-time">{relativeTime(bookmark.createdAt)}</span>
                    </div>
                    <div className="marginalia-item-title">{bookmark.title}</div>
                    {bookmark.excerpt && <p className="marginalia-excerpt">{quoteText(bookmark.excerpt, 130)}</p>}
                    <span className="marginalia-jump">
                      <span>回到这里</span> <ArrowRight size={13} />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="marginalia-column">
            <h3 className="marginalia-column-title">
              <span className="marginalia-title-icon sage">
                <StickyNote size={16} />
              </span>
              笔记
              <b>{notes.length}</b>
            </h3>
            {notes.length === 0 ? (
              <div className="marginalia-empty">
                <Quote size={22} />
                <p>暂无笔记</p>
              </div>
            ) : (
              <div className="marginalia-list">
                {notes.map((note) => (
                  <button
                    key={note.id}
                    type="button"
                    className="marginalia-item"
                    onClick={() => jumpTo(note.chapterIndex, note.fraction, note.pageNumber)}
                  >
                    <div className="marginalia-item-top">
                      <span className="marginalia-location">
                        {isPdf ? `第 ${note.pageNumber || 1} 页` : note.chapterTitle || `第 ${note.chapterIndex + 1} 章`}
                      </span>
                      <span className="marginalia-time">{relativeTime(note.createdAt)}</span>
                    </div>
                    {note.quote && (
                      <blockquote className="marginalia-quote">“{quoteText(note.quote, 120)}”</blockquote>
                    )}
                    <p className="marginalia-note-content">{quoteText(note.content, 180)}</p>
                    <span className="marginalia-jump">
                      <span>回到原文</span> <ArrowRight size={13} />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      <EditBookModal
        open={editOpen}
        book={book}
        onClose={() => setEditOpen(false)}
        onSaved={(updated) => {
          applyBook(updated);
          setEditOpen(false);
          toast('书籍信息已更新', 'success');
        }}
      />

      <ConfirmDialog
        open={deleteOpen}
        title="删除这本书？"
        description={
          <p>
            将永久删除《<strong>{book.title}</strong>》的原文件、阅读进度、书签和笔记，且无法恢复。
          </p>
        }
        confirmLabel="永久删除"
        busy={deleting}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}

function clampFraction(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, Number(value.toFixed(4))));
}

function EditBookModal({
  open,
  book,
  onClose,
  onSaved,
}: {
  open: boolean;
  book: BookDetail;
  onClose: () => void;
  onSaved: (book: Book) => void;
}) {
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(book.author);
  const [description, setDescription] = useState(book.description);
  const [tagsText, setTagsText] = useState((book.tags ?? []).join('，'));
  const [status, setStatus] = useState<ReadingStatus>(book.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTitle(book.title);
      setAuthor(book.author);
      setDescription(book.description);
      setTagsText((book.tags ?? []).join('，'));
      setStatus(book.status);
      setError(null);
      setBusy(false);
    }
  }, [open, book]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) {
      setError('书名不能为空。');
      return;
    }
    setBusy(true);
    setError(null);
    const parsedTags = Array.from(
      new Set(
        tagsText
          .split(/[,，、;\s]+/)
          .map((item) => item.trim().slice(0, 24))
          .filter(Boolean),
      ),
    ).slice(0, 20);
    try {
      const { book: updated } = await api.updateBook(book.id, {
        title: title.trim(),
        author: author.trim(),
        description: description.trim(),
        status,
        tags: parsedTags,
      });
      onSaved(updated);
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : '保存失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="编辑书籍信息" dismissible={!busy}>
      <form className="form-stack" onSubmit={(event) => void submit(event)}>
        <label className="field">
          <span className="field-label">书名</span>
          <input
            className="input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={180}
            autoFocus
          />
        </label>
        <div className="form-row-2">
          <label className="field">
            <span className="field-label">作者</span>
            <input
              className="input"
              value={author}
              onChange={(event) => setAuthor(event.target.value)}
              placeholder="佚名"
              maxLength={120}
            />
          </label>
          <label className="field">
            <span className="field-label">阅读状态</span>
            <select
              className="input select-input"
              value={status}
              onChange={(event) => setStatus(event.target.value as ReadingStatus)}
            >
              <option value="unread">未读（重置进度）</option>
              <option value="reading">在读</option>
              <option value="finished">已读完</option>
            </select>
          </label>
        </div>
        <label className="field">
          <span className="field-label">标签 / 书单（用逗号或空格分隔）</span>
          <input
            className="input"
            value={tagsText}
            onChange={(event) => setTagsText(event.target.value)}
            placeholder="例如：科幻，历史，在读清单"
            maxLength={200}
          />
        </label>
        <label className="field">
          <span className="field-label">内容简介</span>
          <textarea
            className="input textarea"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={5}
            maxLength={5000}
            placeholder="暂无简介"
          />
          <span className="field-hint">{description.length} / 5000</span>
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? '正在保存…' : '保存修改'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
