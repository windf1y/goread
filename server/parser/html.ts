import path from 'node:path';
import * as cheerio from 'cheerio';
import { createAssetSink, decodeImageDataUri } from './assets';
import type { ParsedBook, ParseContext } from './types';
import {
  ParserError,
  cleanBlock,
  cleanInline,
  countWords,
  decodeTextBuffer,
  htmlToText,
  sanitizeChapterHtml,
  stripLeadingHeading,
} from './utils';

export function parseHtml(buffer: Buffer, ctx: ParseContext): ParsedBook {
  const { text } = decodeTextBuffer(buffer);
  if (!text.trim()) throw new ParserError('EMPTY_BOOK', '这个 HTML 文件是空的。');
  const $ = cheerio.load(text);
  const fallbackTitle = path.basename(ctx.originalName).replace(/\.(?:x?html?)$/i, '');
  const title = cleanInline($('title').first().text(), 180) || cleanInline($('h1').first().text(), 180) || fallbackTitle;
  const author = cleanInline(
    $('meta[name="author"]').attr('content') ||
      $('meta[property="book:author"]').attr('content') ||
      $('meta[property="og:novel:author"]').attr('content') ||
      '',
    120,
  );
  const description = cleanBlock(
    $('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content') || '',
    3000,
  );
  const language = cleanInline($('html').attr('lang') ?? '', 30);

  $('script, style, noscript, iframe, object, embed, canvas, audio, video, form, input, button, select, textarea, template, nav, header, footer, aside').remove();
  const $body = $('body').first();
  const sink = createAssetSink(ctx);
  $body.find('img').each((_, el) => {
    const $img = $(el);
    const src = ($img.attr('src') ?? '').trim();
    if (/^https?:\/\//i.test(src)) {
      $img.attr('src', src);
      return;
    }
    if (/^data:image\//i.test(src)) {
      const decoded = decodeImageDataUri(src);
      const saved = decoded ? sink.saveImage(decoded.data, 'html-image') : null;
      if (saved) $img.attr('src', saved.url);
      else $img.remove();
      return;
    }
    $img.remove();
  });
  const html = sanitizeChapterHtml($body.html() ?? '');
  const textOut = htmlToText(html);
  if (!html || !textOut) throw new ParserError('EMPTY_BOOK', '没有从 HTML 文件中找到可阅读的正文。');
  const cleaned = stripLeadingHeading(html, title) || html;
  const finalText = htmlToText(cleaned);
  return {
    title: title || '未命名书籍',
    author,
    description,
    publisher: '',
    language,
    pubDate: '',
    isbn: '',
    chapters: [
      {
        title: title || '正文',
        html: cleaned,
        text: finalText,
        wordCount: countWords(finalText),
      },
    ],
  };
}
