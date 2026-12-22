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
  FileText,
  Pencil,
  Quote,
  StickyNote,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type { Book, BookDetail, Bookmark as BookmarkType, Note, ReadingStatus } from '../../shared/types';
import { ApiError, api } from '../api';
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
  }, [loadBook, loadCollections]);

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
              <ArrowLeft size={16} /> 返回书架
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
      ? `共 ${book.pdfPageCount || '—'} 页 · 已读完`
      : book.pdfPageCount > 0
        ? `读到第 ${book.pdfPage} / ${book.pdfPageCount} 页`
        : '打开即可阅读 PDF 原文'
    : book.status === 'finished'
      ? `共 ${book.chaptersCount} 章 · 已全部读完`
      : book.status === 'reading' && chapter
        ? `读到第 ${book.currentChapter + 1} 章 · ${chapter.title}`
        : `共 ${book.chaptersCount} 章 · 尚未开始`;

  return (
    <div className="detail-page">
      <div className="detail-topbar">
        <Link to="/" className="back-link">
          <ArrowLeft size={17} />
          返回书架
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
              {coverBusy ? '正在上传…' : '更换封面'}
            </button>
          </div>
        </div>

        <div className="detail-info">
          <div className="detail-badges">
            <span className="format-badge">{formatLabel(book.format)}</span>
            <span className={`status-pill status-${book.status}`}>
              {book.status === 'finished' && <CheckCircle2 size={13} />}
              {STATUS_LABELS[book.status]}
            </span>
            <span className="detail-fact-chip">{formatBytes(book.fileSize)}</span>
          </div>
          <h1 className="detail-title">{book.title}</h1>
          <p className="detail-author">
            {book.author || '佚名'} <span>著</span>
          </p>
          <p className={cn('detail-description', !book.description && 'is-placeholder')}>
            {book.description ||
              '这本书还没有内容简介。可以点击“编辑信息”补充作者与简介，也可以直接开始阅读。'}
          </p>

          <div className="detail-progress-card">
            <div className="detail-progress-head">
              <div>
                <div className="detail-progress-eyebrow">阅读进度</div>
                <div className="detail-progress-value">{formatPercent(book.progress)}</div>
              </div>
              <div className="detail-progress-meta">
                <span>{progressDetail}</span>
                <span>
                  {book.lastReadAt ? `上次阅读 ${relativeTime(book.lastReadAt)}` : '还没有阅读记录'}
                </span>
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
              编辑信息
            </button>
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
            <div className="eyebrow">MARGINALIA · 阅读痕迹</div>
            <h2>书签与笔记</h2>
          </div>
          <div className="detail-section-counts">
            <span>
              <Bookmark size={15} /> {bookmarks.length} 个书签
            </span>
            <span>
              <StickyNote size={15} /> {notes.length} 条笔记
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
                <p>还没有书签。阅读时点击“书签与笔记”，把舍不得读完的那一页留住。</p>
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
                      回到这里 <ArrowRight size={13} />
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
                <p>还没有读书笔记。读到触动你的句子时，随手记下此刻的想法。</p>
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
                      回到原文 <ArrowRight size={13} />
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
          <>
            <p>
              将永久删除《<strong>{book.title}</strong>》的原文件、解析章节、阅读进度，以及它的全部书签与笔记。
            </p>
            <p className="confirm-warning">此操作无法撤销，其他设备上的记录也会一并删除。</p>
          </>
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
  const [status, setStatus] = useState<ReadingStatus>(book.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTitle(book.title);
      setAuthor(book.author);
      setDescription(book.description);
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
    try {
      const { book: updated } = await api.updateBook(book.id, {
        title: title.trim(),
        author: author.trim(),
        description: description.trim(),
        status,
      });
      onSaved(updated);
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : '保存失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="编辑书籍信息" subtitle="书籍详情会同步到所有设备。" dismissible={!busy}>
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
              <option value="unread">未读（同时重置进度）</option>
              <option value="reading">在读</option>
              <option value="finished">已读完</option>
            </select>
          </label>
        </div>
        <label className="field">
          <span className="field-label">内容简介</span>
          <textarea
            className="input textarea"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={5}
            maxLength={5000}
            placeholder="写下这本书的简介，或留给自己的阅读备注…"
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
