import path from 'node:path';
import * as cheerio from 'cheerio';
import { marked } from 'marked';
import { createAssetSink, decodeImageDataUri } from './assets';
import type { ParsedBook, ParsedChapter, ParseContext } from './types';
import {
  ParserError,
  cleanBlock,
  cleanInline,
  countWords,
  decodeTextBuffer,
  escapeHtml,
  htmlToText,
  sanitizeChapterHtml,
} from './utils';

function parseFrontMatter(source: string): { body: string; data: Record<string, string> } {
  const match = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/.exec(source);
  if (!match) return { body: source, data: {} };
  const data: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.+?)\s*$/.exec(line);
    if (!kv) continue;
    data[kv[1].toLowerCase()] = kv[2].replace(/^['"]|['"]$/g, '');
  }
  return { body: source.slice(match[0].length), data };
}

export async function parseMarkdown(buffer: Buffer, ctx: ParseContext): Promise<ParsedBook> {
  const decoded = decodeTextBuffer(buffer).text;
  const { body: markdown, data } = parseFrontMatter(decoded);
  if (!markdown.trim()) throw new ParserError('EMPTY_BOOK', '这个 Markdown 文件是空的。');
  let rendered: string;
  try {
    const output = await marked.parse(markdown, { gfm: true, breaks: false, async: false });
    rendered = String(output);
  } catch {
    throw new ParserError('INVALID_MARKDOWN', 'Markdown 文档解析失败。');
  }

  const sink = createAssetSink(ctx);
  const $doc = cheerio.load(rendered);
  $doc('img').each((_, el) => {
    const $img = $doc(el);
    const src = ($img.attr('src') ?? '').trim();
    if (/^https?:\/\//i.test(src)) return;
    if (/^data:image\//i.test(src)) {
      const decodedImage = decodeImageDataUri(src);
      const saved = decodedImage ? sink.saveImage(decodedImage.data, 'md-image') : null;
      if (saved) $img.attr('src', saved.url);
      else $img.remove();
      return;
    }
    $img.remove();
  });
  $doc('script, style, iframe, object, embed, form, input').remove();
  let bodyHtml = sanitizeChapterHtml($doc('body').html() ?? rendered);
  const $ = cheerio.load(`<div id="md-root">${bodyHtml}</div>`, null, false);
  const root = $('#md-root');
  const firstH1 = root.children('h1').first();
  const fallbackTitle = path.basename(ctx.originalName).replace(/\.(?:md|markdown)$/i, '');
  const title = cleanInline(data.title ?? '', 180) || cleanInline(firstH1.text(), 180) || fallbackTitle || '未命名书籍';
  const author = cleanInline(data.author ?? data.authors ?? '', 120);
  const description = cleanBlock(data.description ?? data.summary ?? '', 3000);

  const chapters: ParsedChapter[] = [];
  // Split on top-level rendered h1/h2 headings. Code blocks have their angle brackets escaped, so this is safe.
  const segments = bodyHtml.split(/(?=<h[12](?:\s[^>]*)?>)/i);
  if (segments.length > 1) {
    let sectionIndex = 0;
    for (const segment of segments) {
      if (!segment.trim()) continue;
      const $seg = cheerio.load(`<div id="md-seg">${segment}</div>`, null, false);
      const heading = $seg('#md-seg > h1, #md-seg > h2').first();
      let sectionTitle = cleanInline(heading.text(), 100);
      if (heading.length && sectionTitle) heading.remove();
      let content = $seg('#md-seg').html() ?? '';
      if (!htmlToText(content) && !/<img/i.test(content)) continue;
      sectionIndex++;
      if (!sectionTitle) sectionTitle = sectionIndex === 1 ? '卷首' : `第 ${sectionIndex} 节`;
      const finalHtml = sanitizeChapterHtml(content);
      const text = htmlToText(finalHtml);
      chapters.push({ title: sectionTitle, html: finalHtml, text, wordCount: countWords(text) });
    }
  }
  if (!chapters.length) {
    const $root = cheerio.load(`<div id="md-single">${bodyHtml}</div>`, null, false);
    $root('#md-single > h1').first().remove();
    const finalHtml = sanitizeChapterHtml($root('#md-single').html() ?? '');
    const text = htmlToText(finalHtml);
    if (!finalHtml) throw new ParserError('EMPTY_BOOK', 'Markdown 文档没有可阅读的内容。');
    chapters.push({ title: title === fallbackTitle ? '正文' : title, html: finalHtml, text, wordCount: countWords(text) });
  }
  return {
    title: cleanInline(title, 180) || '未命名书籍',
    author,
    description,
    publisher: '',
    language: cleanInline(data.lang ?? data.language ?? '', 30),
    pubDate: cleanInline(data.date ?? '', 40),
    isbn: '',
    chapters,
  };
}
