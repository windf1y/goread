import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initKf8File, initMobiFile } from '@lingo-reader/mobi-parser';
import type { MobiTocItem } from '@lingo-reader/mobi-parser';
import type { CoverData, ParsedBook, ParsedChapter, ParseContext } from './types';
import {
  ParserError,
  cleanBlock,
  cleanInline,
  countWords,
  detectImage,
  firstHeadingText,
  htmlToText,
  sanitizeChapterHtml,
  stripHtml,
  stripLeadingHeading,
} from './utils';

interface LooseParser {
  getMetadata(): {
    title?: string;
    author?: string[];
    publisher?: string;
    language?: string;
    published?: string;
    description?: string;
  };
  getToc(): MobiTocItem[];
  getCoverImage(): string;
  getSpine(): { id: string }[];
  loadChapter(id: string): { html: string } | undefined;
  resolveHref(href: string): { id: string; selector: string } | undefined;
}

function rewriteAssetUrls(html: string, assetsDir: string, urlBase: string): string {
  if (!html) return '';
  let result = html;
  let files: string[];
  try {
    files = fs.readdirSync(assetsDir);
  } catch {
    return html;
  }
  for (const file of files) {
    const absolute = path.resolve(assetsDir, file);
    const url = `${urlBase}${encodeURIComponent(file)}`;
    const variants = new Set<string>([
      absolute,
      absolute.replace(/\\/g, '/'),
      pathToFileURL(absolute).href,
      absolute.replace(/\\/g, '\\\\'),
    ]);
    for (const variant of variants) {
      if (variant && result.includes(variant)) result = result.split(variant).join(url);
    }
  }
  // Some parser builds leave Windows file URLs with different drive-letter casing.
  result = result.replace(/file:\/\/\/[^"'<>]+?\/([^"'<>/\\]+\.(?:jpe?g|png|gif|webp|bmp|svg))/gi, (match, name: string) => {
    if (fs.existsSync(path.join(assetsDir, name))) return `${urlBase}${encodeURIComponent(name)}`;
    return match;
  });
  return result;
}

function flattenTocIds(items: MobiTocItem[], parser: LooseParser, out: Map<string, string>): void {
  for (const item of items) {
    const label = cleanInline(item.label, 100);
    if (label && item.href) {
      try {
        const resolved = parser.resolveHref(item.href);
        if (resolved && resolved.id !== undefined && resolved.id !== '' && !out.has(resolved.id)) out.set(resolved.id, label);
      } catch {
        // Unresolvable TOC anchors fall back to in-content headings.
      }
    }
    if (item.children?.length) flattenTocIds(item.children, parser, out);
  }
}

async function openParser(filePath: string, format: string, assetsDir: string): Promise<LooseParser> {
  if (format === 'azw3') {
    return (await initKf8File(filePath, assetsDir)) as unknown as LooseParser;
  }
  // Some distributors ship KF8/AZW3 content with a .mobi extension. Prefer the
  // KF8 reader when the file contains the KF8 FDXT structure, then fall back to MOBI.
  try {
    const kf8 = (await initKf8File(filePath, assetsDir)) as unknown as LooseParser;
    if (kf8.getSpine()?.length) return kf8;
  } catch {
    // Legacy MOBI files have no KF8 header; fall through.
  }
  try {
    const mobi = (await initMobiFile(filePath, assetsDir)) as unknown as LooseParser;
    if (mobi.getSpine()?.length) return mobi;
  } catch {
    // handled below
  }
  try {
    return (await initKf8File(filePath, assetsDir)) as unknown as LooseParser;
  } catch {
    throw new ParserError('INVALID_MOBI', '无法解析这个 Kindle 电子书，它可能已损坏或使用了 DRM 加密。');
  }
}

export async function parseMobi(tmpPath: string, ctx: ParseContext): Promise<ParsedBook> {
  fs.mkdirSync(ctx.assetsDir, { recursive: true });
  let parser: LooseParser;
  try {
    parser = await openParser(tmpPath, ctx.format, ctx.assetsDir);
  } catch (error) {
    if (error instanceof ParserError) throw error;
    throw new ParserError('INVALID_MOBI', '无法解析这个 Kindle 电子书，它可能已损坏或使用了 DRM 加密。');
  }

  let metadata: ReturnType<LooseParser['getMetadata']> = {};
  let spine: { id: string }[] = [];
  let toc: MobiTocItem[] = [];
  try {
    metadata = parser.getMetadata() ?? {};
    spine = parser.getSpine() ?? [];
    toc = parser.getToc() ?? [];
  } catch {
    // Handled by empty-chapter error below.
  }
  if (!spine.length) throw new ParserError('INVALID_MOBI', '没有在这个 Kindle 文件中找到可阅读的章节。');

  const tocById = new Map<string, string>();
  flattenTocIds(toc, parser, tocById);

  const chapters: ParsedChapter[] = [];
  for (const item of spine) {
    let processed: { html: string } | undefined;
    try {
      processed = parser.loadChapter(item.id);
    } catch {
      continue;
    }
    if (!processed?.html) continue;
    const body = rewriteAssetUrls(processed.html, ctx.assetsDir, ctx.assetUrlBase);
    const sanitized = sanitizeChapterHtml(body);
    const text = htmlToText(sanitized);
    if (!text && !/<img\b/i.test(sanitized)) continue;
    let title = tocById.get(item.id) ?? '';
    if (!title) title = firstHeadingText(sanitized);
    if (!title) title = `第 ${chapters.length + 1} 章`;
    const cleaned = stripLeadingHeading(sanitized, title);
    const html = cleaned || sanitized;
    const finalText = htmlToText(html);
    chapters.push({ title, html, text: finalText, wordCount: countWords(finalText) });
  }
  if (!chapters.length) {
    throw new ParserError('INVALID_MOBI', '没有从这个 Kindle 文件中解析出可阅读的正文。');
  }

  let cover: CoverData | null = null;
  try {
    const coverPath = parser.getCoverImage();
    if (coverPath && fs.existsSync(coverPath) && path.resolve(coverPath).startsWith(path.resolve(ctx.assetsDir))) {
      const data = fs.readFileSync(coverPath);
      const info = detectImage(data);
      if (info && data.length <= 20 * 1024 * 1024) cover = { data, ext: info.ext };
    }
  } catch {
    cover = null;
  }

  const descriptionRaw = metadata.description ?? '';
  const fallbackTitle = path.basename(ctx.originalName).replace(/\.(?:mobi|azw3|prc)$/i, '');
  return {
    title: cleanInline(metadata.title ?? '', 180) || fallbackTitle || '未命名书籍',
    author: (metadata.author ?? []).map((a) => cleanInline(a, 100)).filter(Boolean).join(' / '),
    description: descriptionRaw ? cleanBlock(stripHtml(descriptionRaw), 3000) : '',
    publisher: cleanInline(metadata.publisher ?? '', 160),
    language: cleanInline(metadata.language ?? '', 30),
    pubDate: cleanInline(metadata.published ?? '', 40),
    isbn: '',
    chapters,
    cover,
  };
}
