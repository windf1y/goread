import type { BookFormat } from '../../shared/types';

export interface ParsedChapter {
  title: string;
  html: string;
  text: string;
  wordCount: number;
}

export interface CoverData {
  data: Buffer;
  ext: string;
}

export interface ParsedBook {
  title: string;
  author: string;
  description: string;
  publisher: string;
  language: string;
  pubDate: string;
  isbn: string;
  chapters: ParsedChapter[];
  cover?: CoverData | null;
  pdfPageCount?: number;
}

export interface ParseContext {
  bookId: string;
  format: BookFormat;
  originalName: string;
  /** Directory where extracted images / assets can be stored. Named after the book id. */
  assetsDir: string;
  /** Public URL prefix (ending with "/") that maps to assetsDir. */
  assetUrlBase: string;
}

export interface AssetSink {
  /** Save an image buffer under a unique safe filename and return its public URL. */
  saveImage(data: Buffer, preferredName?: string): { url: string; file: string } | null;
}
