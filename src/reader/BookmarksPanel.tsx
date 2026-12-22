import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import {
  ArrowRight,
  Bookmark,
  BookmarkPlus,
  Check,
  Clock3,
  LoaderCircle,
  MessageSquareText,
  Pencil,
  Quote,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import type { BookFormat, Bookmark as BookmarkType, Note } from '../../shared/types';
import { api } from '../api';
import { useApp, useSyncEvent } from '../context/AppContext';
import { cn, quoteText, relativeTime } from '../utils';

export interface ReaderLocation {
  chapterIndex: number;
  fraction: number;
  pageNumber: number;
  chapterTitle: string;
  excerpt: string;
}

function currentSelection(): string {
  try {
    return (window.getSelection()?.toString() ?? '').replace(/\s+/g, ' ').trim().slice(0, 800);
  } catch {
    return '';
  }
}

function preserveSelection(event: MouseEvent) {
  // Keep the text selection alive while clicking toolbar-like buttons.
  event.preventDefault();
}

export function BookmarksPanel({
  bookId,
  format,
  location,
  onJump,
}: {
  bookId: string;
  format: BookFormat;
  location: ReaderLocation;
  onJump: (chapterIndex: number, fraction: number, pageNumber: number) => void;
}) {
  const { toast } = useApp();
  const isPdf = format === 'pdf';
  const [tab, setTab] = useState<'bookmarks' | 'notes'>('bookmarks');
  const [bookmarks, setBookmarks] = useState<BookmarkType[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [quote, setQuote] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [deleteBusyKey, setDeleteBusyKey] = useState<string | null>(null);

  const load = useCallback(
    async (showLoading = false) => {
      if (showLoading) setLoading(true);
      try {
        const [marks, noteList] = await Promise.all([api.listBookmarks(bookId), api.listNotes(bookId)]);
        setBookmarks(marks.bookmarks);
        setNotes(noteList.notes);
      } catch {
        // Keep whatever was loaded before; a later SSE event will retry.
      } finally {
        if (showLoading) setLoading(false);
      }
    },
    [bookId],
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  useSyncEvent((event) => {
    if (
      (event.type === 'bookmarks.updated' || event.type === 'notes.updated') &&
      ((event.payload.bookId as string | undefined) ?? event.bookId) === bookId
    ) {
      void load(false);
    }
  });

  const addBookmark = async () => {
    if (bookmarkBusy) return;
    setBookmarkBusy(true);
    const selection = currentSelection();
    const title = location.chapterTitle || (isPdf ? `第 ${location.pageNumber} 页` : `第 ${location.chapterIndex + 1} 章`);
    try {
      const { bookmark } = await api.addBookmark(bookId, {
        chapterIndex: location.chapterIndex,
        fraction: Number(location.fraction.toFixed(4)),
        pageNumber: location.pageNumber,
        title,
        excerpt: selection || location.excerpt,
      });
      setBookmarks((prev) => [bookmark, ...prev.filter((item) => item.id !== bookmark.id)]);
      toast(selection ? '已把选中的文字存为书签' : '已在当前位置添加书签', 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : '添加书签失败', 'error');
    } finally {
      setBookmarkBusy(false);
    }
  };

  const addNote = async () => {
    const content = noteText.trim();
    if (!content) return;
    setNoteBusy(true);
    try {
      const { note } = await api.addNote(bookId, {
        chapterIndex: location.chapterIndex,
        fraction: Number(location.fraction.toFixed(4)),
        pageNumber: location.pageNumber,
        chapterTitle:
          location.chapterTitle || (isPdf ? `第 ${location.pageNumber} 页` : `第 ${location.chapterIndex + 1} 章`),
        quote: quote.trim(),
        content,
      });
      setNotes((prev) => [note, ...prev.filter((item) => item.id !== note.id)]);
      setNoteText('');
      setQuote('');
      toast('笔记已保存', 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存笔记失败', 'error');
    } finally {
      setNoteBusy(false);
    }
  };

  const saveEdit = async (id: string) => {
    const content = editText.trim();
    if (!content) return;
    setEditBusy(true);
    try {
      const { note } = await api.updateNote(id, { content });
      setNotes((prev) => prev.map((item) => (item.id === id ? note : item)));
      setEditingId(null);
      setEditText('');
      toast('笔记已更新', 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : '更新笔记失败', 'error');
    } finally {
      setEditBusy(false);
    }
  };

  const removeItem = async (kind: 'bookmark' | 'note', id: string) => {
    const key = `${kind}:${id}`;
    setDeleteBusyKey(key);
    try {
      if (kind === 'bookmark') {
        await api.deleteBookmark(id);
        setBookmarks((prev) => prev.filter((item) => item.id !== id));
        toast('书签已删除', 'success');
      } else {
        await api.deleteNote(id);
        setNotes((prev) => prev.filter((item) => item.id !== id));
        toast('笔记已删除', 'success');
      }
      setConfirmKey(null);
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除失败', 'error');
    } finally {
      setDeleteBusyKey(null);
    }
  };

  const grabSelection = () => {
    const selection = currentSelection();
    if (!selection) {
      toast('先在正文里拖选想引用的文字', 'info');
      return;
    }
    setQuote(selection);
    toast('已引用选中的文字', 'success');
  };

  return (
    <div className="bookmarks-panel">
      <div className="panel-tabs" role="tablist" aria-label="书签和笔记">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'bookmarks'}
          className={cn('panel-tab', tab === 'bookmarks' && 'is-active')}
          onClick={() => setTab('bookmarks')}
        >
          <Bookmark size={15} />
          书签
          <span>{bookmarks.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'notes'}
          className={cn('panel-tab', tab === 'notes' && 'is-active')}
          onClick={() => setTab('notes')}
        >
          <StickyNote size={15} />
          笔记
          <span>{notes.length}</span>
        </button>
      </div>

      <div className="bookmarks-panel-body">
        {tab === 'bookmarks' && (
          <>
            <div className="panel-current-location">
              <div className="panel-current-icon">
                <BookmarkPlus size={18} />
              </div>
              <div className="panel-current-copy">
                <span>当前位置</span>
                <b>{location.chapterTitle || (isPdf ? `第 ${location.pageNumber} 页` : `第 ${location.chapterIndex + 1} 章`)}</b>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onMouseDown={preserveSelection}
                onClick={() => void addBookmark()}
                disabled={bookmarkBusy}
              >
                {bookmarkBusy ? <LoaderCircle size={14} className="spin" /> : <BookmarkPlus size={14} />}
                添加书签
              </button>
            </div>
            <p className="panel-tip">
              {isPdf ? '书签会记住当前页码，点击书签即可回到这一页。' : '先在正文中选中一段文字再添加书签，可以连同摘录一起保存。'}
            </p>

            {loading ? (
              <PanelLoading />
            ) : bookmarks.length === 0 ? (
              <EmptyPanel
                icon={<Bookmark size={24} />}
                title="还没有书签"
                text="遇到想反复回看的段落或页面，点一下“添加书签”，它会出现在所有设备上。"
              />
            ) : (
              <div className="panel-list">
                {bookmarks.map((bookmark) => {
                  const key = `bookmark:${bookmark.id}`;
                  const confirming = confirmKey === key;
                  return (
                    <article className="panel-card bookmark-card" key={bookmark.id}>
                      <div className="panel-card-head">
                        <div className="panel-card-location">
                          <Bookmark size={13} />
                          {isPdf
                            ? `第 ${bookmark.pageNumber || 1} 页`
                            : `${bookmark.chapterTitle || `第 ${bookmark.chapterIndex + 1} 章`}`}
                        </div>
                        <span className="panel-card-time">
                          <Clock3 size={12} /> {relativeTime(bookmark.createdAt)}
                        </span>
                      </div>
                      <h4 className="panel-card-title">{bookmark.title}</h4>
                      {bookmark.excerpt && <p className="panel-card-excerpt">{quoteText(bookmark.excerpt, 200)}</p>}
                      <div className="panel-card-actions">
                        <button
                          type="button"
                          className="panel-jump-btn"
                          onClick={() => onJump(bookmark.chapterIndex, bookmark.fraction, bookmark.pageNumber)}
                        >
                          回到这里 <ArrowRight size={13} />
                        </button>
                        {confirming ? (
                          <span className="panel-confirm">
                            <span>删除这枚书签？</span>
                            <button
                              type="button"
                              className="panel-danger-btn"
                              disabled={deleteBusyKey === key}
                              onClick={() => void removeItem('bookmark', bookmark.id)}
                            >
                              {deleteBusyKey === key ? '删除中…' : '确认删除'}
                            </button>
                            <button type="button" className="panel-text-btn" onClick={() => setConfirmKey(null)}>
                              取消
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="panel-icon-danger"
                            onClick={() => setConfirmKey(key)}
                            aria-label="删除书签"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {tab === 'notes' && (
          <>
            <div className="note-composer">
              <div className="note-composer-head">
                <span className="note-composer-icon">
                  <MessageSquareText size={16} />
                </span>
                <div>
                  <b>写下此刻的想法</b>
                  <small>
                    记录在 {location.chapterTitle || (isPdf ? `第 ${location.pageNumber} 页` : `第 ${location.chapterIndex + 1} 章`)}
                  </small>
                </div>
              </div>
              {quote && (
                <div className="note-composer-quote">
                  <Quote size={13} />
                  <span>{quote}</span>
                  <button type="button" onClick={() => setQuote('')} aria-label="移除引用">
                    <X size={13} />
                  </button>
                </div>
              )}
              <textarea
                className="note-composer-input"
                placeholder="这段话让你想到了什么？"
                value={noteText}
                onChange={(event) => setNoteText(event.target.value)}
                rows={3}
                maxLength={5000}
              />
              <div className="note-composer-actions">
                <button type="button" className="note-quote-btn" onMouseDown={preserveSelection} onClick={grabSelection}>
                  <Quote size={13} /> 引用选中文字
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void addNote()}
                  disabled={noteBusy || !noteText.trim()}
                >
                  {noteBusy ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />}
                  保存笔记
                </button>
              </div>
            </div>

            {loading ? (
              <PanelLoading />
            ) : notes.length === 0 ? (
              <EmptyPanel
                icon={<StickyNote size={24} />}
                title="还没有笔记"
                text="一句感想、一段摘录，都是阅读留下的刻度。写下第一条笔记吧。"
              />
            ) : (
              <div className="panel-list">
                {notes.map((note) => {
                  const key = `note:${note.id}`;
                  const confirming = confirmKey === key;
                  const editing = editingId === note.id;
                  return (
                    <article className="panel-card note-card-panel" key={note.id}>
                      <div className="panel-card-head">
                        <div className="panel-card-location">
                          <StickyNote size={13} />
                          {note.chapterTitle || `第 ${note.chapterIndex + 1} 章`}
                        </div>
                        <span className="panel-card-time">
                          <Clock3 size={12} /> {relativeTime(note.createdAt)}
                          {note.updatedAt !== note.createdAt && ' · 已编辑'}
                        </span>
                      </div>
                      {note.quote && (
                        <blockquote className="panel-note-quote">
                          <Quote size={12} />
                          <span>{note.quote}</span>
                        </blockquote>
                      )}
                      {editing ? (
                        <div className="panel-edit-form">
                          <textarea
                            className="note-composer-input"
                            value={editText}
                            onChange={(event) => setEditText(event.target.value)}
                            rows={3}
                            maxLength={5000}
                            autoFocus
                          />
                          <div className="panel-edit-actions">
                            <button
                              type="button"
                              className="panel-text-btn"
                              onClick={() => {
                                setEditingId(null);
                                setEditText('');
                              }}
                              disabled={editBusy}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              className="btn btn-primary btn-xs"
                              disabled={editBusy || !editText.trim()}
                              onClick={() => void saveEdit(note.id)}
                            >
                              {editBusy ? '保存中…' : '保存修改'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="panel-note-content">{note.content}</p>
                      )}
                      {!editing && (
                        <div className="panel-card-actions">
                          <button
                            type="button"
                            className="panel-jump-btn"
                            onClick={() => onJump(note.chapterIndex, note.fraction, note.pageNumber)}
                          >
                            回到原文 <ArrowRight size={13} />
                          </button>
                          <span className="panel-card-tools">
                            {confirming ? (
                              <span className="panel-confirm">
                                <span>删除这条笔记？</span>
                                <button
                                  type="button"
                                  className="panel-danger-btn"
                                  disabled={deleteBusyKey === key}
                                  onClick={() => void removeItem('note', note.id)}
                                >
                                  {deleteBusyKey === key ? '删除中…' : '确认删除'}
                                </button>
                                <button type="button" className="panel-text-btn" onClick={() => setConfirmKey(null)}>
                                  取消
                                </button>
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="panel-icon-btn"
                                  onClick={() => {
                                    setEditingId(note.id);
                                    setEditText(note.content);
                                    setConfirmKey(null);
                                  }}
                                  aria-label="编辑笔记"
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="panel-icon-danger"
                                  onClick={() => setConfirmKey(key)}
                                  aria-label="删除笔记"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </>
                            )}
                          </span>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function PanelLoading() {
  return (
    <div className="panel-loading">
      <LoaderCircle size={18} className="spin" />
      正在加载…
    </div>
  );
}

function EmptyPanel({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="panel-empty">
      <div className="panel-empty-icon">{icon}</div>
      <h4>{title}</h4>
      <p>{text}</p>
    </div>
  );
}
