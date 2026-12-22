import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CloudUpload,
  FilePlus2,
  LoaderCircle,
  RotateCcw,
} from 'lucide-react';
import type { BookDetail, BookFormat } from '../../shared/types';
import { ApiError, api, uploadBook } from '../api';
import { useApp } from '../context/AppContext';
import { cn, formatBytes, formatLabel } from '../utils';
import { Modal } from './Modal';

const EXT_TO_FORMAT: Record<string, BookFormat> = {
  epub: 'epub',
  txt: 'txt',
  pdf: 'pdf',
  mobi: 'mobi',
  azw3: 'azw3',
  fb2: 'fb2',
  html: 'html',
  htm: 'html',
  md: 'md',
  markdown: 'md',
};
const ACCEPT = '.epub,.txt,.pdf,.mobi,.azw3,.fb2,.html,.htm,.md,.markdown';

type UploadState = 'waiting' | 'uploading' | 'parsing' | 'success' | 'error';

interface UploadItem {
  id: number;
  file?: File;
  name: string;
  size: number;
  format: BookFormat | null;
  state: UploadState;
  progress: number;
  message?: string;
  book?: BookDetail;
  existingBookId?: string;
}

export function UploadModal({
  open,
  onClose,
  onOpenBook,
}: {
  open: boolean;
  onClose: () => void;
  onOpenBook: (bookId: string) => void;
}) {
  const { upsertBook, refreshBooks } = useApp();
  const [queue, setQueue] = useState<UploadItem[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [maxUploadMb, setMaxUploadMb] = useState(100);
  const inputRef = useRef<HTMLInputElement>(null);
  const idRef = useRef(1);
  const dragDepth = useRef(0);

  useEffect(() => {
    if (open) {
      setQueue([]);
      setDragActive(false);
      dragDepth.current = 0;
      api
        .health()
        .then((info) => {
          if (typeof info.maxUploadMb === 'number' && info.maxUploadMb > 0) setMaxUploadMb(info.maxUploadMb);
        })
        .catch(() => undefined);
    }
  }, [open]);

  const busy = queue.some((item) => ['waiting', 'uploading', 'parsing'].includes(item.state));
  const succeeded = queue.filter((item) => item.state === 'success');
  const failed = queue.filter((item) => item.state === 'error');

  const patchItem = useCallback((id: number, patch: Partial<UploadItem>) => {
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const processItem = useCallback(
    async (item: UploadItem) => {
      if (!item.file || !item.format) return;
      patchItem(item.id, { state: 'uploading', progress: 0, message: undefined });
      try {
        const { book } = await uploadBook(item.file, {
          onProgress: (percent) => patchItem(item.id, { progress: percent }),
          onParsing: () => patchItem(item.id, { state: 'parsing', progress: 100 }),
        });
        upsertBook(book, true);
        patchItem(item.id, { state: 'success', progress: 100, book });
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.code === 'DUPLICATE_BOOK' && error.bookId) {
            patchItem(item.id, {
              state: 'error',
              message: error.message,
              existingBookId: error.bookId,
            });
          } else {
            patchItem(item.id, { state: 'error', message: error.message });
          }
        } else {
          patchItem(item.id, { state: 'error', message: '上传失败，请稍后重试。' });
        }
      }
    },
    [patchItem, upsertBook],
  );

  const addFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (!files.length) return;
      const newItems: UploadItem[] = files.map((file) => {
        const ext = file.name.toLowerCase().split('.').pop() ?? '';
        const format = EXT_TO_FORMAT[ext] ?? null;
        let state: UploadState = 'waiting';
        let message: string | undefined;
        if (!format) {
          state = 'error';
          message = '不支持的格式';
        } else if (file.size > maxUploadMb * 1024 * 1024) {
          state = 'error';
          message = `文件超过 ${maxUploadMb}MB 上限（${formatBytes(file.size)}）`;
        } else if (file.size === 0) {
          state = 'error';
          message = '这个文件是空的';
        }
        return {
          id: idRef.current++,
          file,
          name: file.name,
          size: file.size,
          format,
          state,
          progress: 0,
          message,
        };
      });
      setQueue((prev) => [...prev, ...newItems]);
      // Process valid files one at a time so uploads stay predictable on modest servers.
      for (const item of newItems) {
        if (item.state === 'waiting') await processItem(item);
      }
      void refreshBooks();
    },
    [maxUploadMb, processItem, refreshBooks],
  );

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);
    if (busy) return;
    if (event.dataTransfer.files?.length) void addFiles(event.dataTransfer.files);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      dismissible={!busy}
      size="lg"
      className="upload-modal"
      icon={<CloudUpload size={22} />}
      title="上传到书架"
      subtitle="支持 EPUB、TXT、PDF、MOBI、AZW3、FB2、HTML 与 Markdown，可一次选择多本。"
      footer={
        <>
          <div className="upload-footer-note">
            {busy
              ? '正在上传并解析，请保持页面打开…'
              : succeeded.length > 0
                ? `已成功入库 ${succeeded.length} 本${failed.length ? `，${failed.length} 本未上传` : ''}`
                : '书籍原文件与解析结果都只保存在你的服务器上。'}
          </div>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            {busy ? '处理中…' : succeeded.length > 0 ? '完成' : '关闭'}
          </button>
        </>
      }
    >
      <div
        className={cn('upload-dropzone', dragActive && 'is-dragging', busy && 'is-busy')}
        onDragEnter={(event) => {
          event.preventDefault();
          dragDepth.current++;
          setDragActive(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          event.preventDefault();
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (dragDepth.current === 0) setDragActive(false);
        }}
        onDrop={onDrop}
        onClick={() => {
          if (!busy) inputRef.current?.click();
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => {
          if ((event.key === 'Enter' || event.key === ' ') && !busy) {
            event.preventDefault();
            inputRef.current?.click();
          }
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          multiple
          className="sr-only"
          disabled={busy}
          onChange={(event) => {
            if (event.target.files?.length) void addFiles(event.target.files);
            event.target.value = '';
          }}
        />
        <div className="upload-drop-icon">
          {busy ? <LoaderCircle size={28} className="spin" /> : <FilePlus2 size={28} />}
        </div>
        <div className="upload-drop-title">
          {dragActive ? '松开鼠标，把书放进书架' : busy ? '正在处理，请稍候' : '拖拽电子书到这里，或点击选择文件'}
        </div>
        <div className="upload-drop-hint">单本最大 {maxUploadMb} MB · 可同时选择多本 · 重复文件会自动识别</div>
        <div className="upload-format-chips">
          {(['epub', 'txt', 'pdf', 'mobi', 'azw3', 'fb2', 'html', 'md'] as BookFormat[]).map((format) => (
            <span key={format} className="format-chip">
              {format === 'md' ? 'MD' : formatLabel(format)}
            </span>
          ))}
        </div>
      </div>

      {queue.length > 0 && (
        <div className="upload-queue">
          <div className="upload-queue-head">
            <span>上传队列</span>
            <span className="upload-queue-count">{queue.length} 个文件</span>
          </div>
          <div className="upload-list">
            {queue.map((item) => (
              <div key={item.id} className={cn('upload-item', `upload-item-${item.state}`)}>
                <div className="upload-item-format">
                  {item.format ? formatLabel(item.format) : '?'}
                </div>
                <div className="upload-item-main">
                  <div className="upload-item-top">
                    <div className="upload-item-name" title={item.name}>
                      {item.name}
                    </div>
                    <div className="upload-item-size">{formatBytes(item.size)}</div>
                  </div>
                  {item.state === 'uploading' && (
                    <div className="upload-progress-row">
                      <div className="progress-track upload-progress-track">
                        <div className="progress-fill" style={{ width: `${item.progress}%` }} />
                      </div>
                      <span className="upload-progress-text">{item.progress}%</span>
                    </div>
                  )}
                  {item.state === 'parsing' && (
                    <div className="upload-progress-row">
                      <div className="progress-track upload-progress-track is-indeterminate">
                        <div className="progress-fill" />
                      </div>
                      <span className="upload-state-text">
                        <LoaderCircle size={13} className="spin" /> 正在提取目录与正文…
                      </span>
                    </div>
                  )}
                  {item.state === 'waiting' && <div className="upload-state-text">等待上传</div>}
                  {item.state === 'success' && item.book && (
                    <div className="upload-success-row">
                      <span className="upload-state-text upload-state-success">
                        <Check size={14} /> 已入库 · {item.book.chaptersCount > 0 ? `${item.book.chaptersCount} 章` : 'PDF 文档'}
                        {item.book.wordCount > 0 ? ` · ${item.book.wordCount.toLocaleString('zh-CN')} 字` : ''}
                      </span>
                      <button
                        type="button"
                        className="upload-open-btn"
                        onClick={() => {
                          onClose();
                          onOpenBook(item.book!.id);
                        }}
                      >
                        打开 <ArrowRight size={13} />
                      </button>
                    </div>
                  )}
                  {item.state === 'error' && (
                    <div className="upload-error-row">
                      <span className="upload-state-text upload-state-error">
                        <AlertCircle size={14} /> {item.message}
                      </span>
                      {item.existingBookId && (
                        <button
                          type="button"
                          className="upload-open-btn"
                          onClick={() => {
                            onClose();
                            onOpenBook(item.existingBookId!);
                          }}
                        >
                          查看这本书 <ArrowRight size={13} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {item.state === 'success' && <Check size={18} className="upload-result-icon success" />}
                {item.state === 'error' && (
                  <button
                    type="button"
                    className="icon-btn upload-retry"
                    title="从队列移除"
                    onClick={() => setQueue((prev) => prev.filter((q) => q.id !== item.id))}
                  >
                    <RotateCcw size={15} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
