import fs from 'node:fs';
import path from 'node:path';
import type { ParsedBook, ParseContext } from './types';
import { ParserError, cleanInline } from './utils';

/**
 * PDFs are rendered natively in the browser with PDF.js. On import we only validate
 * the file signature and derive fallback metadata; the original bytes stay on disk.
 */
export function parsePdf(tmpPath: string, ctx: ParseContext): ParsedBook {
  const fd = fs.openSync(tmpPath, 'r');
  const header = Buffer.alloc(8);
  try {
    fs.readSync(fd, header, 0, 8, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (!header.subarray(0, 5).toString('ascii').startsWith('%PDF-')) {
    throw new ParserError('INVALID_PDF', '这个文件不是有效的 PDF（缺少 PDF 文件头）。');
  }
  const stat = fs.statSync(tmpPath);
  if (stat.size < 60) throw new ParserError('INVALID_PDF', '这个 PDF 文件不完整或已损坏。');
  const fallbackTitle = cleanInline(path.basename(ctx.originalName).replace(/\.pdf$/i, ''), 180);
  return {
    title: fallbackTitle || '未命名文档',
    author: '',
    description: '',
    publisher: '',
    language: '',
    pubDate: '',
    isbn: '',
    chapters: [],
  };
}
