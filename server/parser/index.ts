import fs from 'node:fs';
import path from 'node:path';
import type { BookFormat } from '../../shared/types';
import { parseEpub } from './epub';
import { parseFb2 } from './fb2';
import { parseHtml } from './html';
import { parseMarkdown } from './markdown';
import { parseMobi } from './mobi';
import { parsePdf } from './pdf';
import { parseTxtBuffer } from './text';
import type { ParsedBook, ParseContext } from './types';
import { ParserError, cleanBlock, cleanInline, formatFromFilename, safeFilename } from './utils';

export interface ParseInput {
  tmpPath: string;
  format: BookFormat;
  originalName: string;
  bookId: string;
  assetsDir: string;
}

export async function parseBookFile(input: ParseInput): Promise<ParsedBook> {
  const { tmpPath, format, bookId, assetsDir } = input;
  const ctx: ParseContext = {
    bookId,
    format,
    originalName: input.originalName,
    assetsDir,
    assetUrlBase: `/api/assets/${bookId}/`,
  };
  let parsed: ParsedBook;
  try {
    switch (format) {
      case 'txt':
        parsed = parseTxtBuffer(fs.readFileSync(tmpPath), ctx);
        break;
      case 'epub':
        parsed = parseEpub(tmpPath, ctx);
        break;
      case 'pdf':
        parsed = parsePdf(tmpPath, ctx);
        break;
      case 'fb2':
        parsed = parseFb2(fs.readFileSync(tmpPath), ctx);
        break;
      case 'html':
        parsed = parseHtml(fs.readFileSync(tmpPath), ctx);
        break;
      case 'md':
        parsed = await parseMarkdown(fs.readFileSync(tmpPath), ctx);
        break;
      case 'mobi':
      case 'azw3':
        parsed = await parseMobi(tmpPath, ctx);
        break;
      default:
        throw new ParserError('UNSUPPORTED_FORMAT', `暂不支持 ${String(format)} 格式。`, 415);
    }
  } catch (error) {
    if (error instanceof ParserError) throw error;
    console.error(`[parser] Failed to parse ${format} book:`, error);
    throw new ParserError('PARSE_FAILED', '解析书籍时发生错误。文件可能已损坏、受密码保护，或包含不支持的特性。');
  }
  parsed.title = cleanInline(parsed.title, 180) || cleanInline(path.basename(input.originalName).replace(/\.[^.]+$/, ''), 180) || '未命名书籍';
  parsed.author = cleanInline(parsed.author, 150);
  parsed.description = cleanBlock(parsed.description || '', 3000);
  parsed.publisher = cleanInline(parsed.publisher || '', 160);
  parsed.language = cleanInline(parsed.language || '', 30);
  parsed.pubDate = cleanInline(parsed.pubDate || '', 40);
  parsed.isbn = cleanInline(parsed.isbn || '', 40);
  if (!['pdf'].includes(format) && !parsed.chapters.length) {
    throw new ParserError('EMPTY_BOOK', '没有解析出可阅读的正文，请确认文件内容完整。');
  }
  return parsed;
}

export function validateFormatForFile(format: string, originalName: string): { format: BookFormat; ext: string } {
  const allowed: BookFormat[] = ['epub', 'txt', 'pdf', 'mobi', 'azw3', 'fb2', 'html', 'md'];
  const fromName = formatFromFilename(originalName);
  const normalized = formatFromFilename(format) as BookFormat;
  const chosen = allowed.includes(fromName as BookFormat) ? (fromName as BookFormat) : normalized;
  if (!allowed.includes(chosen)) {
    throw new ParserError(
      'UNSUPPORTED_FORMAT',
      '暂不支持这种书籍格式。目前支持 EPUB、TXT、PDF、MOBI、AZW3、FB2、HTML 和 Markdown。',
      415,
    );
  }
  const extAliases: Record<string, string> = { markdown: 'md', htm: 'html', xhtml: 'html', text: 'txt' };
  const rawExt = originalName.toLowerCase().split('.').pop() ?? chosen;
  return { format: chosen, ext: extAliases[rawExt] ?? chosen };
}

export { ParserError } from './utils';
export { safeFilename };
