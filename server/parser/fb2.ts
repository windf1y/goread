import path from 'node:path';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import { createAssetSink } from './assets';
import type { CoverData, ParsedBook, ParsedChapter, ParseContext } from './types';
import {
  ParserError,
  cleanBlock,
  cleanInline,
  countWords,
  decodeTextBuffer,
  detectImage,
  escapeHtml,
  htmlToText,
  sanitizeChapterHtml,
  stripHtml,
} from './utils';

function localName(node: AnyNode): string {
  const name = (node as unknown as { name?: string }).name ?? '';
  return name.split(':').pop()?.toLowerCase() ?? '';
}

export function parseFb2(buffer: Buffer, ctx: ParseContext): ParsedBook {
  const decoded = decodeTextBuffer(buffer).text;
  if (!/<FictionBook[\s>]/i.test(decoded)) {
    throw new ParserError('INVALID_FB2', '这不是有效的 FB2 文件（缺少 FictionBook 根节点）。');
  }
  // FB2 is XML; remove a stray BOM and illegal control characters.
  const xml = decoded.replace(/^\ufeff/, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  let $: cheerio.CheerioAPI;
  try {
    $ = cheerio.load(xml, { xmlMode: true });
  } catch {
    throw new ParserError('INVALID_FB2', 'FB2 文件解析失败，XML 结构可能已损坏。');
  }

  const titleInfo = $('title-info').first();
  const pickText = (name: string) => cleanInline(titleInfo.find(name).first().text(), 300);
  const title = pickText('book-title') || path.basename(ctx.originalName).replace(/\.fb2$/i, '');
  const authors: string[] = [];
  titleInfo.find('author').each((_, el) => {
    const $a = $(el);
    const nameParts = ['first-name', 'middle-name', 'last-name']
      .map((n) => cleanInline($a.find(n).first().text(), 80))
      .filter(Boolean);
    // CJK names are written without spaces; Latin names keep the word spacing.
    const cjkName = nameParts.some((part) => /[\u3400-\u9fff]/.test(part));
    const name = nameParts.join(cjkName ? '' : ' ');
    const nickname = cleanInline($a.find('nickname').first().text(), 80);
    const author = name || nickname;
    if (author && !authors.includes(author)) authors.push(author);
  });
  const annotationHtml = titleInfo.find('annotation').first().html() ?? '';
  const description = annotationHtml ? cleanBlock(stripHtml(annotationHtml), 3000) : '';
  const publisher = cleanInline($('publish-info publisher').first().text(), 160) ||
    cleanInline($('document-info publisher').first().text(), 160);
  const lang = pickText('lang');
  const pubDate = cleanInline($('publish-info year').first().text(), 40);
  const isbn = cleanInline($('publish-info isbn').first().text(), 40);

  const binaryCache = new Map<string, Buffer | null>();
  const loadBinary = (id: string): Buffer | null => {
    if (binaryCache.has(id)) return binaryCache.get(id) ?? null;
    let result: Buffer | null = null;
    $('binary').each((_, el) => {
      if (result) return;
      const $b = $(el);
      if (($b.attr('id') ?? '') === id) {
        const raw = $b.text().replace(/\s+/g, '');
        if (raw.length <= 30 * 1024 * 1024) {
          try {
            const data = Buffer.from(raw, 'base64');
            if (data.length <= 20 * 1024 * 1024) result = data;
          } catch {
            result = null;
          }
        }
      }
    });
    binaryCache.set(id, result);
    return result;
  };

  let cover: CoverData | null = null;
  const coverImage = titleInfo.find('coverpage image').first();
  const coverHref = coverImage.attr('l:href') ?? coverImage.attr('xlink:href') ?? coverImage.attr('href') ?? '';
  if (coverHref) {
    const data = loadBinary(coverHref.replace(/^#/, ''));
    const info = data ? detectImage(data) : null;
    if (data && info) cover = { data, ext: info.ext };
  }

  const sink = createAssetSink(ctx);
  const savedImages = new Map<string, string | null>();
  const saveBinaryImage = (href: string): string | null => {
    const id = href.replace(/^#/, '');
    if (savedImages.has(id)) return savedImages.get(id) ?? null;
    const data = loadBinary(id);
    const saved = data ? sink.saveImage(data, id) : null;
    savedImages.set(id, saved?.url ?? null);
    return saved?.url ?? null;
  };

  const chapters: ParsedChapter[] = [];
  const body = $('body').filter((_, el) => !$(el).attr('name')).first().length
    ? $('body').filter((_, el) => !$(el).attr('name')).first()
    : $('body').first();
  if (!body.length) throw new ParserError('INVALID_FB2', 'FB2 文件中没有正文内容。');

  const consumeSection = (section: AnyNode) => {
    const $section = $(section);
    const ownTitle = $section.children().filter((_, c) => localName(c) === 'title').first();
    const titleText = cleanInline(ownTitle.text(), 100) || (chapters.length === 0 ? title : `第 ${chapters.length + 1} 节`);
    const chunks: string[] = [];
    $section.children().each((_, child) => {
      const name = localName(child);
      if (name === 'title' || name === 'section') return;
      if (name === 'image') {
        const $img = $(child);
        const href = $img.attr('l:href') ?? $img.attr('xlink:href') ?? $img.attr('href') ?? '';
        const url = href ? saveBinaryImage(href) : null;
        if (url) chunks.push(`<img src="${url}" alt="">`);
        return;
      }
      if (name === 'empty-line') {
        chunks.push('<p><br></p>');
        return;
      }
      let serialized = $.html(child) ?? '';
      const $node = cheerio.load(`<div id="fb2node">${serialized}</div>`, null, false);
      $node('#fb2node').find('image').each((__, imageEl) => {
        const $image = $node(imageEl);
        const href = $image.attr('l:href') ?? $image.attr('xlink:href') ?? $image.attr('href') ?? '';
        const url = href ? saveBinaryImage(href) : null;
        if (url) $image.replaceWith(`<img src="${url}" alt="">`);
        else $image.remove();
      });
      $node('#fb2node').find('a').each((__, aEl) => {
        const $a = $node(aEl);
        const href = $a.attr('l:href') ?? $a.attr('xlink:href') ?? $a.attr('href') ?? '';
        if (href.startsWith('#')) $a.attr('href', href);
        else $a.removeAttr('href');
        $a.removeAttr('l:href').removeAttr('xlink:href');
      });
      // FB2 uses its own emphasis tags; map them to their semantic HTML counterparts.
      $node('#fb2node')
        .find('emphasis')
        .each((_, emphasisEl) => {
          const $el = $node(emphasisEl);
          $el.replaceWith(`<em>${$el.html() ?? ''}</em>`);
        });
      $node('#fb2node')
        .find('strikethrough')
        .each((_, strikeEl) => {
          const $el = $node(strikeEl);
          $el.replaceWith(`<s>${$el.html() ?? ''}</s>`);
        });
      $node('#fb2node').find('style').each((_, styleEl) => {
        const $el = $node(styleEl);
        const styleName = ($el.attr('name') ?? '').toLowerCase();
        if (styleName === 'italic') $el.replaceWith(`<em>${$el.html() ?? ''}</em>`);
        else if (styleName === 'bold') $el.replaceWith(`<strong>${$el.html() ?? ''}</strong>`);
        else $el.replaceWith($el.html() ?? '');
      });
      $node('#fb2node').find('title').remove();
      serialized = $node('#fb2node').html() ?? '';
      chunks.push(serialized);
    });
    const html = sanitizeChapterHtml(`<div>${chunks.join('')}</div>`);
    const text = htmlToText(html);
    if (html && text) {
      chapters.push({
        title: titleText || escapeHtml(`第 ${chapters.length + 1} 节`),
        html,
        text,
        wordCount: countWords(text),
      });
    }
    $section.children().each((_, child) => {
      if (localName(child) === 'section') consumeSection(child);
    });
  };

  body.children().each((_, child) => {
    if (localName(child) === 'section') consumeSection(child);
  });
  if (!chapters.length) throw new ParserError('INVALID_FB2', '没有从 FB2 文件中解析出可阅读的章节。');

  return {
    title: cleanInline(title, 180) || '未命名书籍',
    author: authors.join(' / '),
    description,
    publisher,
    language: lang,
    pubDate,
    isbn,
    chapters,
    cover,
  };
}
