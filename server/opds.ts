import type { Book, BookFormat } from '../shared/types';

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function opdsMimeForFormat(format: BookFormat): string {
  switch (format) {
    case 'epub':
      return 'application/epub+zip';
    case 'pdf':
      return 'application/pdf';
    case 'mobi':
      return 'application/x-mobipocket-ebook';
    case 'azw3':
      return 'application/vnd.amazon.ebook';
    case 'fb2':
      return 'application/x-fictionbook+xml';
    case 'html':
      return 'text/html';
    case 'md':
      return 'text/markdown';
    case 'txt':
    default:
      return 'text/plain; charset=utf-8';
  }
}

export function buildOpdsRootFeed(updatedIso: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog">
  <id>urn:goread:opds:root</id>
  <title>灯下 GoRead 书库</title>
  <updated>${xmlEscape(updatedIso)}</updated>
  <author><name>灯下 GoRead</name></author>
  <link rel="self" href="/opds" type="application/atom+xml;profile=opds-catalog;kind=navigation"/>
  <link rel="start" href="/opds" type="application/atom+xml;profile=opds-catalog;kind=navigation"/>
  <link rel="search" href="/opds/search?q={searchTerms}" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>
  <entry>
    <id>urn:goread:opds:all</id>
    <title>全部藏书</title>
    <updated>${xmlEscape(updatedIso)}</updated>
    <content type="text">浏览书库中的全部电子书</content>
    <link rel="subsection" href="/opds/all" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>
  </entry>
  <entry>
    <id>urn:goread:opds:recent</id>
    <title>最近添加</title>
    <updated>${xmlEscape(updatedIso)}</updated>
    <content type="text">按入库时间倒序浏览</content>
    <link rel="subsection" href="/opds/recent" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>
  </entry>
</feed>`;
}

export function buildOpdsAcquisitionFeed(
  feedId: string,
  title: string,
  selfHref: string,
  books: Book[],
  updatedIso: string,
): string {
  const entries = books
    .map((book) => {
      const mime = opdsMimeForFormat(book.format);
      const coverLink = book.hasCover
        ? `\n    <link rel="http://opds-spec.org/image" href="/api/books/${encodeURIComponent(book.id)}/cover" type="image/jpeg"/>`
        : '';
      const summary = book.description ? `\n    <summary type="text">${xmlEscape(book.description.slice(0, 600))}</summary>` : '';
      const categories = (book.tags ?? [])
        .map((tag) => `\n    <category term="${xmlEscape(tag)}" label="${xmlEscape(tag)}"/>`)
        .join('');
      return `  <entry>
    <id>urn:goread:book:${xmlEscape(book.id)}</id>
    <title>${xmlEscape(book.title)}</title>
    <author><name>${xmlEscape(book.author || '佚名')}</name></author>
    <updated>${xmlEscape(book.updatedAt || book.addedAt || updatedIso)}</updated>${summary}${categories}${coverLink}
    <link rel="http://opds-spec.org/acquisition" href="/api/books/${encodeURIComponent(book.id)}/file" type="${xmlEscape(mime)}"/>
  </entry>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog">
  <id>${xmlEscape(feedId)}</id>
  <title>${xmlEscape(title)}</title>
  <updated>${xmlEscape(updatedIso)}</updated>
  <author><name>灯下 GoRead</name></author>
  <link rel="self" href="${xmlEscape(selfHref)}" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>
  <link rel="start" href="/opds" type="application/atom+xml;profile=opds-catalog;kind=navigation"/>
${entries}
</feed>`;
}
