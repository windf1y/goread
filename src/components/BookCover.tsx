import { useEffect, useState, type CSSProperties } from 'react';
import type { Book } from '../../shared/types';
import { cn, formatLabel, hashString } from '../utils';

type CoverBook = Pick<Book, 'id' | 'title' | 'author' | 'format' | 'hasCover'> & {
  updatedAt?: string;
};

export function BookCover({
  book,
  className,
  eager = false,
}: {
  book: CoverBook;
  className?: string;
  eager?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [book.id, book.hasCover, book.updatedAt]);

  const hash = hashString(`${book.title}|${book.id}`);
  const palette = hash % 6;
  const pattern = (hash >> 4) % 4;
  const titleLength = Array.from(book.title).length;
  const titleClass = titleLength > 24 ? 'is-xlong' : titleLength > 14 ? 'is-long' : '';
  const style = { '--cover-rotation': `${((hash >> 8) % 5) - 2}deg` } as CSSProperties;
  const showImage = book.hasCover && !failed;

  return (
    <div
      className={cn(
        'book-cover',
        `cover-p${palette}`,
        `cover-pat${pattern}`,
        !showImage && 'is-generated',
        className,
      )}
      style={style}
      aria-label={`${book.title} 封面`}
    >
      {showImage ? (
        <>
          <img
            src={`/api/books/${book.id}/cover?v=${encodeURIComponent(book.updatedAt ?? '')}`}
            alt={`${book.title} 封面`}
            loading={eager ? 'eager' : 'lazy'}
            draggable={false}
            onError={() => setFailed(true)}
          />
          <span className="cover-spine" aria-hidden="true" />
        </>
      ) : (
        <div className="cover-fallback" aria-hidden="true">
          <div className="cover-frame" />
          <div className="cover-ornament cover-ornament-tl" />
          <div className="cover-ornament cover-ornament-br" />
          <div className="cover-topline">
            <span className="cover-series">墨读藏书</span>
            <span className="cover-format-mark">{formatLabel(book.format)}</span>
          </div>
          <div className="cover-title-wrap">
            <div className={cn('cover-title', titleClass)}>{book.title}</div>
            <div className="cover-flourish">
              <i />
              <b>✦</b>
              <i />
            </div>
          </div>
          <div className="cover-bottomline">
            <div className="cover-author">{book.author || '佚名 著'}</div>
            <div className="cover-imprint">GOREAD · LIBRARY</div>
          </div>
        </div>
      )}
      <span className="cover-format-badge">{formatLabel(book.format)}</span>
    </div>
  );
}
