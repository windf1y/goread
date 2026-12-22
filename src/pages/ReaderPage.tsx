import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, BookOpen, RefreshCw } from 'lucide-react';
import type { BookDetail } from '../../shared/types';
import { api } from '../api';
import { LogoMark } from '../components/Logo';
import { useApp, useSyncEvent } from '../context/AppContext';
import { FlowReader } from '../reader/FlowReader';
import { PdfReader } from '../reader/PdfReader';

export function ReaderPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { toast, removeBook } = useApp();
  const [book, setBook] = useState<BookDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { book: detail } = await api.getBook(id);
      if (detail.format !== 'pdf' && detail.chapters.length === 0) {
        setError('这本书暂时没有可阅读的章节。');
        setBook(null);
      } else {
        setBook(detail);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '书籍加载失败。');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useSyncEvent((event) => {
    if (event.type === 'book.deleted' && event.bookId === id) {
      removeBook(id);
      toast('这本书已被删除', 'info');
      navigate('/', { replace: true });
    }
  });

  if (loading) {
    return (
      <div className="reader-boot">
        <div className="reader-boot-mark">
          <LogoMark size={48} />
        </div>
        <div className="reader-boot-text">
          <BookOpen size={17} />
          正在翻开书页…
        </div>
      </div>
    );
  }

  if (error || !book) {
    return (
      <div className="reader-boot reader-boot-error">
        <div className="reader-boot-mark">
          <BookOpen size={26} />
        </div>
        <h1>没能打开这本书</h1>
        <p>{error ?? '书籍不存在，可能已从书架中移除。'}</p>
        <div className="reader-error-actions">
          <button type="button" className="btn btn-primary" onClick={() => void load()}>
            <RefreshCw size={15} /> 重试
          </button>
          <Link to="/" className="btn btn-secondary">
            <ArrowLeft size={15} /> 返回书架
          </Link>
        </div>
      </div>
    );
  }

  return book.format === 'pdf' ? <PdfReader book={book} /> : <FlowReader book={book} />;
}
