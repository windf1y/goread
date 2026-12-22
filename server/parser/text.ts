import path from 'node:path';
import type { ParsedBook, ParsedChapter, ParseContext } from './types';
import {
  ParserError,
  cleanInline,
  countWords,
  decodeTextBuffer,
  escapeHtml,
  normalizeText,
} from './utils';

const CN_NUM = '0-9０-９零〇一二两三四五六七八九十百千万亿';
const CHAPTER_HEADING = new RegExp(
  '^(?:' +
    `第[${CN_NUM}]{1,14}[章节回卷集部篇话幕](?:[\\s:：·、.\\-—]*.{0,40})?` +
    '|(?:序章|楔子|引子|前言|序言|后记|尾声|终章|番外篇?|尾声|引子)(?:[\\s:：·、.\\-—]+.{0,38})?' +
    `|(?:卷[${CN_NUM}]{1,8})(?:[\\s:：·、.\\-—]+.{0,36})?` +
    '|(?:Chapter|CHAPTER|Part|PART|Book|BOOK|Prologue|PROLOGUE|Epilogue|EPILOGUE)\\s+[A-Za-z0-9IVXLCDMivxlcdm]+(?:[\\s:：.\\-—]+.{0,42})?' +
    ')$',
);

function isHeadingLine(line: string): boolean {
  const trimmed = line.replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
  if (!trimmed || trimmed.length > 54) return false;
  if (/[。！？!?；;，,]$/.test(trimmed)) return false;
  return CHAPTER_HEADING.test(trimmed);
}

function splitParagraphs(text: string, cjk: boolean): string[] {
  const result: string[] = [];
  const lines = text.split('\n');
  if (cjk) {
    for (const line of lines) {
      const p = line.replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
      if (p) result.push(p);
    }
    return result;
  }
  // For Latin text, single newlines usually wrap a paragraph; blank lines separate paragraphs.
  let buffer: string[] = [];
  const flush = () => {
    if (!buffer.length) return;
    const p = buffer.join(' ').replace(/\s+/g, ' ').trim();
    if (p) result.push(p);
    buffer = [];
  };
  for (const line of lines) {
    if (!line.trim()) flush();
    else buffer.push(line.trim());
  }
  flush();
  return result;
}

function cjkRatio(text: string): number {
  const sample = text.slice(0, 30000);
  const visible = sample.replace(/\s/g, '');
  if (!visible.length) return 0;
  const cjk = visible.match(/[\u3400-\u9fff]/g)?.length ?? 0;
  return cjk / visible.length;
}

function makeChapter(title: string, paragraphs: string[]): ParsedChapter {
  const cleanParagraphs = paragraphs.map((p) => p.trim()).filter(Boolean);
  const text = cleanParagraphs.join('\n');
  const html = cleanParagraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('\n');
  return { title: cleanInline(title, 80) || '正文', html, text, wordCount: countWords(text) };
}

function metadataFromFilename(filename: string, fallbackTitle: string): { title: string; author: string } {
  const base = path.basename(filename).replace(/\.[^.]+$/, '').trim();
  const bookMatch = base.match(/《([^》]+)》/);
  const authorMatch = base.match(/(?:作者|作\s*者|author)\s*[:：]\s*([^\s【\[（(]+)/i);
  let title = bookMatch?.[1]?.trim() || '';
  if (!title) {
    const cleaned = base
      .replace(/(?:作者|作\s*者|author)\s*[:：].*$/i, '')
      .replace(/^\s*(?:全本|精校|完结|校对版|未删减|TXT|txt)\s*[·\-—_ ]*/g, '')
      .replace(/[\s._\-—]+(?:全本|精校|完结|校对版|未删减|TXT|txt)$/g, '')
      .replace(/[_]+/g, ' ')
      .trim();
    title = cleaned || fallbackTitle;
  }
  return { title: cleanInline(title, 150) || '未命名书籍', author: cleanInline(authorMatch?.[1] ?? '', 80) };
}

export function parseTxtBuffer(buffer: Buffer, ctx: ParseContext): ParsedBook {
  const { text: rawText, encoding } = decodeTextBuffer(buffer);
  const text = normalizeText(rawText);
  if (!text) throw new ParserError('EMPTY_BOOK', '这个 TXT 文件是空的，无法解析出正文。');

  const cjk = cjkRatio(text) > 0.12;
  const lines = text.split('\n');
  const headings: { line: number; title: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (isHeadingLine(lines[i])) {
      headings.push({
        line: i,
        title: lines[i].replace(/^[\s\u3000]+|[\s\u3000]+$/g, '').replace(/\s+/g, ' '),
      });
    }
  }

  const chapters: ParsedChapter[] = [];
  if (headings.length > 0) {
    const introText = lines.slice(0, headings[0].line).join('\n').trim();
    if (introText) {
      const introParagraphs = splitParagraphs(introText, cjk);
      if (introParagraphs.join('').length > 30) {
        chapters.push(makeChapter('卷首', introParagraphs));
      }
    }
    for (let i = 0; i < headings.length; i++) {
      const start = headings[i].line + 1;
      const end = i + 1 < headings.length ? headings[i + 1].line : lines.length;
      const body = lines.slice(start, end).join('\n').trim();
      if (!body) continue;
      const paragraphs = splitParagraphs(body, cjk);
      if (!paragraphs.length) continue;
      chapters.push(makeChapter(headings[i].title, paragraphs));
    }
  }

  if (chapters.length === 0) {
    // No chapter headings: split by paragraph groups of roughly 6,000 characters.
    const paragraphs = splitParagraphs(text, cjk);
    const chunks: string[][] = [];
    let current: string[] = [];
    let length = 0;
    for (const paragraph of paragraphs) {
      current.push(paragraph);
      length += paragraph.length;
      if (length >= 6000) {
        chunks.push(current);
        current = [];
        length = 0;
      }
    }
    if (current.length) chunks.push(current);
    const single = chunks.length === 1;
    chunks.forEach((chunk, i) => {
      chapters.push(makeChapter(single ? '正文' : `第 ${i + 1} 节`, chunk));
    });
  }

  if (!chapters.length) throw new ParserError('EMPTY_BOOK', '没有在文件中找到可阅读的正文内容。');

  const meta = metadataFromFilename(ctx.originalName, '未命名书籍');
  // Encoding information is intentionally kept in `language` only when unknown; it is not user-facing.
  return {
    ...meta,
    description: '',
    publisher: '',
    language: cjk ? 'zh' : '',
    pubDate: '',
    isbn: '',
    chapters,
  };
}
