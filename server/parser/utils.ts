import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';
import jschardet from 'jschardet';
import sanitizeHtml from 'sanitize-html';

export class ParserError extends Error {
  code: string;
  status: number;

  constructor(code: string, message: string, status = 422) {
    super(message);
    this.name = 'ParserError';
    this.code = code;
    this.status = status;
  }
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodeEntitiesLite(value: string): string {
  if (!value || !/[&<>]/.test(value)) return value ?? '';
  const $ = cheerio.load(`<span id="__v">${value}</span>`);
  return $('#__v').text();
}

export function normalizeText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .trim();
}

export function cleanInline(value: unknown, max = 300): string {
  return normalizeText(String(value ?? ''))
    .replace(/\s+/g, ' ')
    .slice(0, max)
    .trim();
}

export function cleanBlock(value: string, max = 3000): string {
  return normalizeText(value)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .slice(0, max)
    .trim();
}

/** Counts CJK characters individually and Latin-script words as one each. */
export function countWords(text: string): number {
  const cjk =
    text.match(
      /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g,
    )?.length ?? 0;
  const latin =
    text.replace(
      /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g,
      ' ',
    ).match(/[A-Za-z0-9\u00c0-\u024f]+(?:['’\-][A-Za-z0-9\u00c0-\u024f]+)*/g)
      ?.length ?? 0;
  return cjk + latin;
}

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'p', 'br', 'hr', 'div', 'span', 'section', 'article', 'aside', 'header',
    'footer', 'main', 'blockquote', 'pre', 'code', 'em', 'strong', 'b', 'i',
    'u', 's', 'del', 'ins', 'sub', 'sup', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot',
    'tr', 'th', 'td', 'caption', 'colgroup', 'col', 'figure', 'figcaption',
    'img', 'a', 'ruby', 'rt', 'rp', 'small', 'mark', 'abbr', 'cite', 'q', 'kbd',
    'samp', 'details', 'summary', 'center',
  ],
  allowedAttributes: {
    a: ['href', 'name', 'id', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding'],
    td: ['colspan', 'rowspan', 'align', 'valign'],
    th: ['colspan', 'rowspan', 'align', 'valign', 'scope'],
    ol: ['start', 'type', 'reversed'],
    li: ['value'],
    '*': ['id', 'lang', 'dir', 'title'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowProtocolRelative: false,
  allowVulnerableTags: false,
  parser: { lowerCaseAttributeNames: true },
  transformTags: {
    a: (tagName, attribs) => {
      const next: Record<string, string> = { ...attribs };
      if (!next.href) delete next.href;
      if (/^https?:\/\//i.test(next.href ?? '')) {
        next.target = '_blank';
        next.rel = 'noopener noreferrer nofollow';
      }
      return { tagName, attribs: next };
    },
    img: (tagName, attribs) => {
      const next: Record<string, string> = { ...attribs };
      if (!next.src) delete next.src;
      next.loading = 'lazy';
      next.decoding = 'async';
      return { tagName, attribs: next };
    },
  },
  nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'template', 'svg', 'math', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'canvas', 'audio', 'video'],
};

export function sanitizeChapterHtml(raw: string): string {
  if (!raw || !raw.trim()) return '';
  // Unwrap a complete document to its body before sanitizing fragments.
  if (/<(?:html|body)[\s>]/i.test(raw)) {
    const $doc = cheerio.load(raw);
    raw = $doc('body').html() || raw;
  }
  const body = sanitizeHtml(raw, SANITIZE_OPTIONS);
  return body
    .replace(/<p>(?:\s|&nbsp;|<br\s*\/?>)*<\/p>/gi, '')
    .replace(/<div>(?:\s|&nbsp;|<br\s*\/?>)*<\/div>/gi, '')
    .trim();
}

export function htmlToText(html: string): string {
  if (!html) return '';
  const $ = cheerio.load(`<div id="__goread_root">${html}</div>`, null, false);
  const root = $('#__goread_root');
  root.find('script, style, svg').remove();
  root.find('br').replaceWith('\n');
  root
    .find('p, div, li, h1, h2, h3, h4, h5, h6, blockquote, pre, tr, figcaption, dd, dt')
    .each((_, el) => {
      $(el).append('\n');
    });
  return normalizeText(
    root
      .text()
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n'),
  );
}

export function stripLeadingHeading(html: string, title: string): string {
  const wanted = cleanInline(title, 120).toLowerCase();
  if (!wanted) return html;
  const $ = cheerio.load(`<div id="__goread_root">${html}</div>`, null, false);
  const root = $('#__goread_root');
  const first = root.children().first();
  if (first.is('h1, h2, h3, h4, p')) {
    const candidate = cleanInline(first.text(), 160).toLowerCase();
    const onlyChild = first.children().length === 0 || first.children('img').length === 0;
    if (onlyChild && candidate && (candidate === wanted || candidate.replace(/[\s·:：.\-—]/g, '') === wanted.replace(/[\s·:：.\-—]/g, ''))) {
      first.remove();
    }
  }
  return (root.html() ?? '').trim();
}

export function firstHeadingText(html: string): string {
  const $ = cheerio.load(`<div id="__goread_root">${html}</div>`, null, false);
  const heading = $('#__goread_root').find('h1, h2, h3, h4').first();
  return cleanInline(heading.text(), 100);
}

export function stripHtml(value: string): string {
  if (!value) return '';
  return cleanBlock(cheerio.load(`<div>${value}</div>`).text().replace(/\u00a0/g, ' '), 4000);
}

export interface ImageInfo {
  ext: 'jpg' | 'png' | 'webp' | 'gif' | 'bmp';
  mime: string;
}

export function detectImage(buffer: Buffer | Uint8Array): ImageInfo | null {
  const b = Buffer.from(buffer);
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (b.subarray(0, 6).toString('ascii') === 'GIF87a' || b.subarray(0, 6).toString('ascii') === 'GIF89a') {
    return { ext: 'gif', mime: 'image/gif' };
  }
  if (b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  if (b[0] === 0x42 && b[1] === 0x4d) return { ext: 'bmp', mime: 'image/bmp' };
  return null;
}

export const IMAGE_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
};

/** Detects BOMs and common Chinese/Latin encodings used by TXT novels. */
export function decodeTextBuffer(input: Buffer): { text: string; encoding: string } {
  const buffer = Buffer.from(input);
  let text: string;
  let encoding = 'utf-8';

  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    text = buffer.subarray(3).toString('utf8');
    encoding = 'utf-8';
  } else if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    text = iconv.decode(buffer.subarray(2), 'utf16-le');
    encoding = 'utf-16le';
  } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    text = iconv.decode(buffer.subarray(2), 'utf16-be');
    encoding = 'utf-16be';
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      encoding = 'utf-8';
    } catch {
      const sample = buffer.subarray(0, Math.min(buffer.length, 128 * 1024));
      let detected = 'GB18030';
      try {
        detected = jschardet.detect(sample)?.encoding || 'GB18030';
      } catch {
        detected = 'GB18030';
      }
      const normalized = detected.toLowerCase().replace(/[^a-z0-9]/g, '');
      const map: Record<string, string> = {
        utf8: 'utf-8',
        gb2312: 'gb18030',
        gbk: 'gb18030',
        gb18030: 'gb18030',
        hzgb2312: 'gb18030',
        big5: 'big5',
        big5hkscs: 'big5',
        shiftjis: 'shift_jis',
        eucjp: 'euc-jp',
        euckr: 'euc-kr',
        windows1252: 'windows-1252',
        iso88591: 'windows-1252',
        windows1251: 'windows-1251',
        koi8r: 'koi8-r',
        utf16le: 'utf16-le',
        utf16be: 'utf16-be',
      };
      const iconvName = map[normalized] || 'gb18030';
      encoding = iconvName;
      text = iconv.decode(buffer, iconvName);
    }
  }
  return { text: normalizeText(text.replace(/^\ufeff/, '')), encoding };
}

export function formatFromFilename(filename: string): string {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (ext === 'markdown') return 'md';
  if (ext === 'htm' || ext === 'xhtml') return 'html';
  if (ext === 'text') return 'txt';
  return ext;
}

export function safeFilename(value: string): string {
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim() || 'book';
}

export function parsePositiveInt(value: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}
