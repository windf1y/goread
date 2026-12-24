import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Book } from '../../shared/types';
import { resolveCachedImage } from '../cache/mediaCache';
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
  const coverRef = useRef<HTMLDivElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const rawSrc = `/api/books/${book.id}/cover?v=${encodeURIComponent(book.updatedAt ?? '')}`;
  const showImage = book.hasCover && !failed;

  useEffect(() => {
    setFailed(false);
  }, [book.id, book.hasCover, book.updatedAt]);

  useEffect(() => {
    if (!showImage) {
      setResolvedSrc(null);
      return;
    }
    let active = true;
    setResolvedSrc(null);
    resolveCachedImage(rawSrc)
      .then((url) => {
        if (active) setResolvedSrc(url);
      })
      .catch(() => {
        if (active) setResolvedSrc(rawSrc);
      });
    return () => {
      active = false;
    };
  }, [rawSrc, showImage]);

  // Older WebViews lack container-query units (cqw); expose 1% of the cover width instead.
  useEffect(() => {
    const el = coverRef.current;
    if (!el) return;
    const apply = () => el.style.setProperty('--cq', `${el.clientWidth / 100}px`);
    apply();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const hash = hashString(`${book.title}|${book.id}`);
  const palette = hash % 6;
  const pattern = (hash >> 4) % 4;
  const titleLength = Array.from(book.title).length;
  const titleClass = titleLength > 24 ? 'is-xlong' : titleLength > 14 ? 'is-long' : '';
  const style = { '--cover-rotation': `${((hash >> 8) % 5) - 2}deg` } as CSSProperties;

  return (
    <div
      ref={coverRef}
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
          {resolvedSrc && (
            <img
              src={resolvedSrc}
              alt={`${book.title} 封面`}
              loading={eager ? 'eager' : 'lazy'}
              decoding="async"
              draggable={false}
              data-cover-src={rawSrc}
              data-local-cache={resolvedSrc.startsWith('blob:') ? 'hit' : 'network'}
              onError={() => setFailed(true)}
            />
          )}
          <span className="cover-spine" aria-hidden="true" />
        </>
      ) : (
        <div className="cover-fallback" aria-hidden="true">
          <div className="cover-frame" />
          <div className="cover-ornament cover-ornament-tl" />
          <div className="cover-ornament cover-ornament-br" />
          <div className="cover-topline">
            <span className="cover-series">灯下藏书</span>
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
            <div className="cover-imprint">DENGXIA · LIBRARY</div>
          </div>
        </div>
      )}
      <span className="cover-format-badge">{formatLabel(book.format)}</span>
    </div>
  );
}
