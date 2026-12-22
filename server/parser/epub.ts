import path from 'node:path';
import AdmZip from 'adm-zip';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import { createAssetSink } from './assets';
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

interface ManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties: string;
  fullPath: string;
}

// A 0.4MB archive can expand to tens of MB of repeated markup, and the parser
// keeps parsed chapters in memory. Keep these ceilings modest for a 512MB
// container / 384MB V8 heap; see docs/DEPLOYMENT.md.
const MAX_ENTRIES = 4000;
const MAX_UNCOMPRESSED = 40 * 1024 * 1024;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

function localName(node: AnyNode): string {
  const name = (node as unknown as { name?: string }).name ?? '';
  return name.split(':').pop()?.toLowerCase() ?? '';
}

function decodeHref(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

function resolveZipPath(baseDir: string, href: string): string | null {
  const clean = decodeHref(href.trim()).split(/[?#]/)[0].replace(/\\/g, '/');
  if (!clean) return null;
  const joined = clean.startsWith('/') ? clean.slice(1) : path.posix.join(baseDir || '.', clean);
  const normalized = path.posix.normalize(joined).replace(/^\.\//, '');
  if (!normalized || normalized === '.' || normalized.startsWith('../') || normalized.startsWith('/')) {
    return null;
  }
  return normalized;
}

function safeXml(xml: string): string {
  // XHTML in the wild may contain HTML named entities that are undefined in XML.
  return xml
    .replace(/&nbsp;/g, '&#160;')
    .replace(/&mdash;/g, '&#8212;')
    .replace(/&ndash;/g, '&#8211;')
    .replace(/&ldquo;/g, '&#8220;')
    .replace(/&rdquo;/g, '&#8221;')
    .replace(/&lsquo;/g, '&#8216;')
    .replace(/&rsquo;/g, '&#8217;')
    .replace(/&hellip;/g, '&#8230;');
}

export function parseEpub(tmpPath: string, ctx: ParseContext): ParsedBook {
  let zip: AdmZip;
  try {
    zip = new AdmZip(tmpPath);
  } catch {
    throw new ParserError('INVALID_EPUB', '无法打开这个 EPUB 文件，它可能已损坏。');
  }
  const entries = zip.getEntries();
  if (!entries.length) throw new ParserError('INVALID_EPUB', '这个 EPUB 文件是空的。');
  if (entries.length > MAX_ENTRIES) throw new ParserError('INVALID_EPUB', 'EPUB 包含的条目过多，无法安全解析。');
  let uncompressed = 0;
  for (const entry of entries) uncompressed += entry.header.size;
  if (uncompressed > MAX_UNCOMPRESSED) throw new ParserError('INVALID_EPUB', 'EPUB 解压后的体积过大，已停止解析。');

  const entryByPath = new Map<string, AdmZip.IZipEntry>();
  const entryByLower = new Map<string, AdmZip.IZipEntry>();
  for (const entry of entries) {
    const name = entry.entryName.replace(/\\/g, '/').replace(/^\.\//, '');
    entryByPath.set(name, entry);
    if (!entryByLower.has(name.toLowerCase())) entryByLower.set(name.toLowerCase(), entry);
  }
  const findEntry = (p: string | null) => {
    if (!p) return undefined;
    return entryByPath.get(p) ?? entryByLower.get(p.toLowerCase());
  };
  const readText = (entry: AdmZip.IZipEntry) => entry.getData().toString('utf8').replace(/^\ufeff/, '');

  const containerEntry = findEntry('META-INF/container.xml');
  if (!containerEntry) throw new ParserError('INVALID_EPUB', 'EPUB 缺少 META-INF/container.xml，不是有效的电子书。');
  const $container = cheerio.load(safeXml(readText(containerEntry)), { xmlMode: true });
  let opfPath: string | null = null;
  $container('rootfile').each((_, el) => {
    if (!opfPath && $container(el).attr('full-path')) opfPath = $container(el).attr('full-path')!.replace(/\\/g, '/');
  });
  if (!opfPath) throw new ParserError('INVALID_EPUB', 'EPUB 的 container.xml 中没有指向内容清单。');
  const opfEntry = findEntry(opfPath);
  if (!opfEntry) throw new ParserError('INVALID_EPUB', '找不到 EPUB 的内容清单文件（OPF）。');
  const opfDir = path.posix.dirname(opfPath) === '.' ? '' : path.posix.dirname(opfPath);
  const $opf = cheerio.load(safeXml(readText(opfEntry)), { xmlMode: true });

  const metadataEl = $opf('metadata').first();
  const metaText = (name: string): string => {
    const nodes = metadataEl.find('*').filter((_, el) => localName(el) === name);
    for (let i = 0; i < nodes.length; i++) {
      const text = cleanInline(nodes.eq(i).text(), 300);
      if (text) return text;
    }
    return '';
  };
  const allMetaTexts = (name: string): string[] => {
    const result: string[] = [];
    metadataEl.find('*').each((_, el) => {
      if (localName(el) === name) {
        const text = cleanInline($opf(el).text(), 300);
        if (text) result.push(text);
      }
    });
    return result;
  };
  const creators = allMetaTexts('creator');
  const title = metaText('title') || path.basename(ctx.originalName).replace(/\.epub$/i, '');
  const author = creators.join(' / ');
  const descriptionRaw = metadataEl.find('*').filter((_, el) => localName(el) === 'description').first().text();
  const description = descriptionRaw ? cleanBlock(stripHtml(descriptionRaw), 3000) : '';
  const publisher = metaText('publisher');
  const language = metaText('language');
  const pubDate = metaText('date');
  const identifiers = allMetaTexts('identifier');
  const isbn = identifiers.find((v) => /^(?:97[89][-\s]?)?\d[-\s]?[\d\s-]{8,18}$/.test(v)) ?? identifiers[0] ?? '';

  const manifest = new Map<string, ManifestItem>();
  $opf('manifest').children().each((_, el) => {
    if (localName(el) !== 'item') return;
    const $item = $opf(el);
    const id = $item.attr('id') ?? '';
    const href = $item.attr('href') ?? '';
    if (!id || !href) return;
    const fullPath = resolveZipPath(opfDir, href);
    if (!fullPath) return;
    manifest.set(id, {
      id,
      href,
      mediaType: ($item.attr('media-type') ?? '').toLowerCase(),
      properties: ($item.attr('properties') ?? '').toLowerCase(),
      fullPath,
    });
  });

  const spineEl = $opf('spine').first();
  const spineTokens = spineEl.attr('toc') ?? '';
  const spineItems: ManifestItem[] = [];
  spineEl.children().each((_, el) => {
    if (localName(el) !== 'itemref') return;
    const $ref = $opf(el);
    if (($ref.attr('linear') ?? '').toLowerCase() === 'no') return;
    const item = manifest.get($ref.attr('idref') ?? '');
    if (!item) return;
    if (!/html|xml/.test(item.mediaType) && !/\.x?html?$/i.test(item.fullPath)) return;
    spineItems.push(item);
  });
  if (!spineItems.length) throw new ParserError('INVALID_EPUB', 'EPUB 的阅读顺序（spine）为空，无法生成章节。');

  // Table of contents labels, indexed by the content document they point to.
  const tocTitles = new Map<string, string>();
  const addTocLabel = (baseDir: string, href: string, label: string) => {
    const full = resolveZipPath(baseDir, href);
    const cleanLabel = cleanInline(label, 100);
    if (full && cleanLabel && !tocTitles.has(full)) tocTitles.set(full, cleanLabel);
  };
  const navItem = [...manifest.values()].find((i) => i.properties.split(/\s+/).includes('nav'));
  if (navItem) {
    const navEntry = findEntry(navItem.fullPath);
    if (navEntry) {
      try {
        const $nav = cheerio.load(safeXml(readText(navEntry)), { xmlMode: true });
        const navDir = path.posix.dirname(navItem.fullPath) === '.' ? '' : path.posix.dirname(navItem.fullPath);
        let tocNav: cheerio.Cheerio<AnyNode> | null = null;
        $nav('nav').each((_, el) => {
          const $el = $nav(el);
          const typeAttr = Object.entries(el.attribs ?? {}).find(([k]) => k.toLowerCase() === 'epub:type')?.[1] ?? '';
          if (!tocNav && /\btoc\b/i.test(typeAttr)) tocNav = $el;
        });
        if (!tocNav) tocNav = $nav('nav').first();
        (tocNav as cheerio.Cheerio<AnyNode>).find('a').each((_, el) => {
          const $a = $nav(el);
          addTocLabel(navDir, $a.attr('href') ?? '', $a.text());
        });
      } catch {
        // A malformed nav document is not fatal when spine content is readable.
      }
    }
  }
  const ncxItem = manifest.get(spineTokens) ?? [...manifest.values()].find((i) => i.mediaType === 'application/x-dtbncx+xml');
  if (ncxItem) {
    const ncxEntry = findEntry(ncxItem.fullPath);
    if (ncxEntry) {
      try {
        const $ncx = cheerio.load(safeXml(readText(ncxEntry)), { xmlMode: true });
        const ncxDir = path.posix.dirname(ncxItem.fullPath) === '.' ? '' : path.posix.dirname(ncxItem.fullPath);
        $ncx('navPoint').each((_, el) => {
          const $point = $ncx(el);
          const label = $point.children().filter((__, c) => localName(c) === 'navlabel').find('text').first().text() || $point.find('navLabel text').first().text();
          const src = $point.children().filter((__, c) => localName(c) === 'content').first().attr('src') ?? '';
          addTocLabel(ncxDir, src, label);
        });
      } catch {
        // Ignore a damaged NCX; headings in the content still provide titles.
      }
    }
  }

  const sink = createAssetSink(ctx);
  const savedAssets = new Map<string, string | null>();
  const saveZipImage = (fullPath: string, preferredName: string): string | null => {
    if (savedAssets.has(fullPath)) return savedAssets.get(fullPath) ?? null;
    const entry = findEntry(fullPath);
    if (!entry || entry.header.size > MAX_IMAGE_BYTES) {
      savedAssets.set(fullPath, null);
      return null;
    }
    const data = entry.getData();
    if (!detectImage(data)) {
      savedAssets.set(fullPath, null);
      return null;
    }
    const saved = sink.saveImage(data, preferredName);
    savedAssets.set(fullPath, saved?.url ?? null);
    return saved?.url ?? null;
  };

  const chapters: ParsedChapter[] = [];
  const imageOnlyChapters: ParsedChapter[] = [];
  for (const item of spineItems) {
    const entry = findEntry(item.fullPath);
    if (!entry) continue;
    const itemDir = path.posix.dirname(item.fullPath) === '.' ? '' : path.posix.dirname(item.fullPath);
    let raw: string;
    try {
      raw = readText(entry);
    } catch {
      continue;
    }
    const $ = cheerio.load(/<body[\s>]/i.test(raw) ? raw : `<body>${raw}</body>`);
    $('script, style, link, iframe, object, embed, canvas, audio, video, form, input, button').remove();
    const $body = $('body').first();

    $body.find('img').each((_, el) => {
      const $img = $(el);
      const src = ($img.attr('src') ?? '').trim();
      if (!src) {
        $img.remove();
        return;
      }
      if (/^(?:https?:)?\/\//i.test(src) || /^data:image\//i.test(src)) return;
      const resolved = resolveZipPath(itemDir, src);
      const url = resolved ? saveZipImage(resolved, path.posix.basename(resolved)) : null;
      if (url) $img.attr('src', url);
      else $img.remove();
    });
    // Many EPUB covers/illustrations are SVG wrappers around an <image>.
    $body.find('image').each((_, el) => {
      const $image = $(el);
      const href = $image.attr('xlink:href') ?? $image.attr('href') ?? '';
      if (!href || /^data:/i.test(href)) return;
      const resolved = resolveZipPath(itemDir, href);
      const url = resolved ? saveZipImage(resolved, path.posix.basename(resolved)) : null;
      if (url) $image.replaceWith(`<img src="${url}" alt="">`);
    });
    $body.find('svg').each((_, el) => {
      const $svg = $(el);
      if ($svg.find('img').length === 0) $svg.remove();
      else $svg.replaceWith($svg.html() ?? '');
    });
    // Strip ids from body-level wrappers only if they collide; harmless ids are left alone.
    const sanitized = sanitizeChapterHtml($body.html() ?? '');
    const text = htmlToText(sanitized);
    const hasText = text.trim().length > 0;
    let chapterTitle = tocTitles.get(item.fullPath) ?? '';
    if (!chapterTitle) chapterTitle = firstHeadingText(sanitized);
    if (!chapterTitle) chapterTitle = `第 ${chapters.length + imageOnlyChapters.length + 1} 章`;
    const cleaned = stripLeadingHeading(sanitized, chapterTitle);
    const finalHtml = cleaned || sanitized;
    const finalText = htmlToText(finalHtml);
    if (!finalHtml) continue;
    const parsedChapter = {
      title: chapterTitle,
      html: finalHtml,
      text: finalText,
      wordCount: countWords(finalText),
    };
    if (!hasText) {
      // Cover/title pages are usually images only. Keep them as a fallback for
      // image-only books (comics), but leave them out of normal novel spines.
      if (/<img\b/i.test(finalHtml)) imageOnlyChapters.push(parsedChapter);
      continue;
    }
    chapters.push(parsedChapter);
  }
  if (!chapters.length && imageOnlyChapters.length) chapters.push(...imageOnlyChapters);
  if (!chapters.length) throw new ParserError('INVALID_EPUB', '没有从 EPUB 中解析出可阅读的正文章节。');

  // Cover: EPUB3 cover-image property → EPUB2 <meta name="cover"> → guide → heuristic.
  let coverEntry: AdmZip.IZipEntry | undefined;
  const metaCoverId = $opf('meta').filter((_, el) => ($opf(el).attr('name') ?? '').toLowerCase() === 'cover').first().attr('content');
  const guideCoverHref = $opf('reference').filter((_, el) => ($opf(el).attr('type') ?? '').toLowerCase() === 'cover').first().attr('href');
  const guideCoverPath = guideCoverHref ? resolveZipPath(opfDir, guideCoverHref.replace(/#.*$/, '')) : null;
  const candidates: (ManifestItem | undefined)[] = [
    [...manifest.values()].find((i) => i.properties.split(/\s+/).includes('cover-image') && i.mediaType.startsWith('image/')),
    metaCoverId ? manifest.get(metaCoverId) : undefined,
    guideCoverPath ? [...manifest.values()].find((i) => i.fullPath === guideCoverPath) : undefined,
    [...manifest.values()].find((i) => /cover/i.test(i.id) && i.mediaType.startsWith('image/')),
    [...manifest.values()].find((i) => /cover/i.test(i.href) && i.mediaType.startsWith('image/')),
  ];
  for (const candidate of candidates) {
    if (!candidate || !candidate.mediaType.startsWith('image/')) continue;
    const entry = findEntry(candidate.fullPath);
    if (entry && entry.header.size <= MAX_IMAGE_BYTES && detectImage(entry.getData())) {
      coverEntry = entry;
      break;
    }
  }
  let cover: CoverData | null = null;
  if (coverEntry) {
    const data = coverEntry.getData();
    const info = detectImage(data);
    if (info) cover = { data, ext: info.ext };
  }

  return {
    title: cleanInline(title, 180) || '未命名书籍',
    author,
    description,
    publisher,
    language,
    pubDate,
    isbn,
    chapters,
    cover,
  };
}
