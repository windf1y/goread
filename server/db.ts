import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_PREFERENCES,
  type Book,
  type BookDetail,
  type BookFormat,
  type Bookmark,
  type Chapter,
  type ChapterMeta,
  type Device,
  type GlobalSearchResult,
  type HighlightColor,
  type LibraryStats,
  type Note,
  type Preferences,
  type ProgressPayload,
  type ReadingStatus,
  type SearchResult,
  type SyncEvent,
  type SyncEventType,
} from '../shared/types';

export interface BookRow {
  id: string;
  title: string;
  author: string;
  description: string;
  format: BookFormat;
  original_name: string;
  file_path: string;
  file_size: number;
  file_hash: string;
  cover_path: string | null;
  chapters_count: number;
  word_count: number;
  publisher: string;
  language: string;
  pub_date: string;
  isbn: string;
  progress: number;
  current_chapter: number;
  current_fraction: number;
  pdf_page: number;
  pdf_page_count: number;
  status: ReadingStatus;
  last_read_at: string | null;
  added_at: string;
  updated_at: string;
  parser_version: number;
  tags?: string;
}

interface ChapterRow {
  book_id: string;
  idx: number;
  title: string;
  html: string;
  text: string;
  word_count: number;
}

interface BookmarkRow {
  id: string;
  book_id: string;
  chapter_index: number;
  fraction: number;
  page_number: number;
  title: string;
  excerpt: string;
  created_at: string;
  b_title?: string;
  b_format?: BookFormat;
  ch_title?: string | null;
}

interface NoteRow {
  id: string;
  book_id: string;
  chapter_index: number;
  fraction: number;
  page_number: number;
  chapter_title: string;
  quote: string;
  content: string;
  color?: string;
  created_at: string;
  updated_at: string;
  b_title?: string;
  b_format?: BookFormat;
}

export interface NewBookInput {
  id: string;
  title: string;
  author: string;
  description: string;
  format: BookFormat;
  originalName: string;
  fileName: string;
  fileSize: number;
  fileHash: string;
  coverPath: string | null;
  publisher: string;
  language: string;
  pubDate: string;
  isbn: string;
  chapters: { title: string; html: string; text: string; wordCount: number }[];
  pdfPageCount?: number;
  parserVersion?: number;
}

export interface BookFilters {
  query?: string;
  format?: string;
  status?: string;
  sort?: string;
}

export interface BookUpdateFields {
  title?: string;
  author?: string;
  description?: string;
  status?: ReadingStatus;
  tags?: string[];
}

export interface AuthConfigRecord {
  passwordHash: string;
  createdAt: string;
}

export interface AuthSessionRecord {
  id: string;
  tokenHash: string;
  name: string;
  createdAt: string;
  expiresAt: string;
}

export interface AuthPairingRecord {
  id: string;
  codeHash: string;
  createdBySessionId: string | null;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  usedBySessionId: string | null;
  deviceName: string;
}

export type ClaimPairingResult =
  | { status: 'missing' | 'used' | 'expired' }
  | { status: 'claimed'; session: AuthSessionRecord };

export interface ProgressResult {
  book: Book;
  changed: boolean;
}

function nowIso(): string {
  return new Date().toISOString();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface ChapterWeight {
  idx: number;
  words: number;
}

/**
 * Overall book progress is weighted by the actual text length of each
 * chapter instead of treating every chapter as an equal 1/N slice. A 40-page
 * preface therefore no longer advances the book as much as a 4-page one.
 */
export function weightedBookProgress(
  chapters: ChapterWeight[],
  currentChapter: number,
  currentFraction: number,
  finished = false,
): number {
  const fraction = clamp(Number.isFinite(currentFraction) ? currentFraction : 0, 0, 1);
  const totalWords = chapters.reduce((sum, chapter) => sum + Math.max(0, chapter.words), 0);
  if (finished) return 1;
  if (totalWords <= 0) {
    return clamp((currentChapter + fraction) / Math.max(1, chapters.length), 0, 0.9949);
  }
  let wordsBefore = 0;
  let wordsInChapter = 0;
  for (const chapter of chapters) {
    if (chapter.idx < currentChapter) wordsBefore += Math.max(0, chapter.words);
    else if (chapter.idx === currentChapter) wordsInChapter = Math.max(0, chapter.words);
  }
  // Keep an unfinished book strictly below 100%; only explicitly finishing the
  // final chapter (or the very end of it) marks it as finished.
  return clamp((wordsBefore + fraction * wordsInChapter) / totalWords, 0, 0.9949);
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function parseTagsJson(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 20);
  } catch {
    return [];
  }
}

function rowToBook(row: BookRow): Book {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    description: row.description,
    format: row.format,
    originalName: row.original_name,
    fileSize: Number(row.file_size),
    hasCover: Boolean(row.cover_path),
    chaptersCount: Number(row.chapters_count),
    wordCount: Number(row.word_count),
    publisher: row.publisher,
    language: row.language,
    pubDate: row.pub_date,
    isbn: row.isbn,
    progress: Number(row.progress),
    currentChapter: Number(row.current_chapter),
    currentFraction: Number(row.current_fraction),
    pdfPage: Number(row.pdf_page),
    pdfPageCount: Number(row.pdf_page_count),
    status: row.status,
    tags: parseTagsJson(row.tags),
    lastReadAt: row.last_read_at,
    addedAt: row.added_at,
    updatedAt: row.updated_at,
  };
}

function rowToChapter(row: ChapterRow, total: number): Chapter {
  return {
    bookId: row.book_id,
    index: Number(row.idx),
    title: row.title,
    html: row.html,
    text: row.text,
    wordCount: Number(row.word_count),
    total,
  };
}

function rowToBookmark(row: BookmarkRow): Bookmark {
  const bookmark: Bookmark = {
    id: row.id,
    bookId: row.book_id,
    chapterIndex: Number(row.chapter_index),
    fraction: Number(row.fraction),
    pageNumber: Number(row.page_number),
    title: row.title,
    excerpt: row.excerpt,
    createdAt: row.created_at,
  };
  if (row.b_title !== undefined) bookmark.bookTitle = row.b_title;
  if (row.b_format !== undefined) bookmark.bookFormat = row.b_format;
  if (row.ch_title) bookmark.chapterTitle = row.ch_title;
  return bookmark;
}

function rowToNote(row: NoteRow): Note {
  const note: Note = {
    id: row.id,
    bookId: row.book_id,
    chapterIndex: Number(row.chapter_index),
    fraction: Number(row.fraction),
    pageNumber: Number(row.page_number),
    chapterTitle: row.chapter_title,
    quote: row.quote,
    content: row.content,
    color: (row.color as HighlightColor) || 'amber',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.b_title !== undefined) note.bookTitle = row.b_title;
  if (row.b_format !== undefined) note.bookFormat = row.b_format;
  return note;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL,
  original_name TEXT NOT NULL DEFAULT '',
  file_path TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  file_hash TEXT NOT NULL UNIQUE,
  cover_path TEXT,
  chapters_count INTEGER NOT NULL DEFAULT 0,
  word_count INTEGER NOT NULL DEFAULT 0,
  publisher TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT '',
  pub_date TEXT NOT NULL DEFAULT '',
  isbn TEXT NOT NULL DEFAULT '',
  progress REAL NOT NULL DEFAULT 0,
  current_chapter INTEGER NOT NULL DEFAULT 0,
  current_fraction REAL NOT NULL DEFAULT 0,
  pdf_page INTEGER NOT NULL DEFAULT 1,
  pdf_page_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unread',
  last_read_at TEXT,
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  parser_version INTEGER NOT NULL DEFAULT 0,
  tags TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_books_last_read ON books(last_read_at);
CREATE INDEX IF NOT EXISTS idx_books_added ON books(added_at);

CREATE TABLE IF NOT EXISTS chapters (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  title TEXT NOT NULL,
  html TEXT NOT NULL,
  text TEXT NOT NULL,
  word_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (book_id, idx)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL DEFAULT 0,
  fraction REAL NOT NULL DEFAULT 0,
  page_number INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bookmarks_book ON bookmarks(book_id);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL DEFAULT 0,
  fraction REAL NOT NULL DEFAULT 0,
  page_number INTEGER NOT NULL DEFAULT 0,
  chapter_title TEXT NOT NULL DEFAULT '',
  quote TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'amber',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_book ON notes(book_id);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS preferences (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  book_id TEXT,
  device_id TEXT,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reading_days (
  day TEXT NOT NULL,
  book_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, book_id, device_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS auth_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions(expires_at);

CREATE TABLE IF NOT EXISTS auth_pairings (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  created_by_session_id TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  used_by_session_id TEXT,
  device_name TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_auth_pairings_created_by ON auth_pairings(created_by_session_id);
CREATE INDEX IF NOT EXISTS idx_auth_pairings_expires ON auth_pairings(expires_at);
`;

export class Store {
  readonly dataDir: string;
  readonly filesDir: string;
  readonly coversDir: string;
  readonly assetsDir: string;
  readonly tmpDir: string;
  readonly dbPath: string;
  private readonly db: DatabaseSync;
  private ftsAvailable = false;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    this.filesDir = path.join(this.dataDir, 'files');
    this.coversDir = path.join(this.dataDir, 'covers');
    this.assetsDir = path.join(this.dataDir, 'assets');
    this.tmpDir = path.join(this.dataDir, 'tmp');
    this.dbPath = path.join(this.dataDir, 'goread.db');
    for (const dir of [this.dataDir, this.filesDir, this.coversDir, this.assetsDir, this.tmpDir]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
    this.db.exec(SCHEMA);
    const bookColumns = this.db.prepare('PRAGMA table_info(books)').all() as unknown as { name: string }[];
    if (!bookColumns.some((column) => column.name === 'parser_version')) {
      this.db.exec('ALTER TABLE books ADD COLUMN parser_version INTEGER NOT NULL DEFAULT 0');
    }
    if (!bookColumns.some((column) => column.name === 'tags')) {
      this.db.exec("ALTER TABLE books ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'");
    }
    const noteColumns = this.db.prepare('PRAGMA table_info(notes)').all() as unknown as { name: string }[];
    if (!noteColumns.some((column) => column.name === 'color')) {
      this.db.exec("ALTER TABLE notes ADD COLUMN color TEXT NOT NULL DEFAULT 'amber'");
    }
    // Default preferences row.
    const existing = this.db.prepare('SELECT id FROM preferences WHERE id = 1').get();
    if (!existing) {
      this.db
        .prepare('INSERT INTO preferences (id, value, updated_at) VALUES (1, ?, ?)')
        .run(JSON.stringify(DEFAULT_PREFERENCES), nowIso());
    }
    this.migrateWeightedProgress();
    this.initFts();
  }

  private initFts(): void {
    try {
      this.db.exec(
        `CREATE VIRTUAL TABLE IF NOT EXISTS chapters_fts USING fts5(
          book_id UNINDEXED,
          idx UNINDEXED,
          title,
          text,
          tokenize='trigram'
        );`,
      );
      this.ftsAvailable = true;
      const chapCount = Number(
        (this.db.prepare('SELECT COUNT(*) AS c FROM chapters').get() as unknown as { c: number } | undefined)?.c ?? 0,
      );
      const ftsCount = Number(
        (this.db.prepare('SELECT COUNT(*) AS c FROM chapters_fts').get() as unknown as { c: number } | undefined)?.c ?? 0,
      );
      if (chapCount > 0 && ftsCount === 0) {
        this.db.exec('INSERT INTO chapters_fts (book_id, idx, title, text) SELECT book_id, idx, title, text FROM chapters');
      }
    } catch {
      this.ftsAvailable = false;
    }
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // already closed
    }
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback failure
      }
      throw error;
    }
  }

  private getChapterWeights(bookId: string): ChapterWeight[] {
    return (
      this.db
        .prepare('SELECT idx, word_count AS words FROM chapters WHERE book_id = ? ORDER BY idx ASC')
        .all(bookId) as unknown as ChapterWeight[]
    ).map((row) => ({ idx: Number(row.idx), words: Number(row.words) }));
  }

  /**
   * Older releases stored chapter-count-weighted progress. Recompute unfinished
   * flow-reader books once on startup so the shelf reflects the new precise
   * metric immediately; finished books keep their 100% state.
   */
  private migrateWeightedProgress(): void {
    const rows = this.db
      .prepare(
        "SELECT id, current_chapter, current_fraction, progress, status FROM books WHERE format <> 'pdf' AND status <> 'finished'",
      )
      .all() as unknown as {
      id: string;
      current_chapter: number;
      current_fraction: number;
      progress: number;
      status: string;
    }[];
    if (!rows.length) return;
    const update = this.db.prepare('UPDATE books SET progress = ? WHERE id = ?');
    for (const row of rows) {
      const weights = this.getChapterWeights(row.id);
      if (!weights.length) continue;
      const next = weightedBookProgress(weights, Number(row.current_chapter), Number(row.current_fraction));
      if (Math.abs(Number(row.progress) - next) > 1e-9) update.run(next, row.id);
    }
  }

  // ---------------------------------------------------------------------------
  // Books
  // ---------------------------------------------------------------------------

  listBooks(filters: BookFilters = {}): Book[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filters.query?.trim()) {
      clauses.push("(title LIKE ? ESCAPE '\\' OR author LIKE ? ESCAPE '\\' OR publisher LIKE ? ESCAPE '\\')");
      const pattern = `%${escapeLike(filters.query.trim())}%`;
      params.push(pattern, pattern, pattern);
    }
    if (filters.format && ['epub', 'txt', 'pdf', 'mobi', 'azw3', 'fb2', 'html', 'md'].includes(filters.format)) {
      clauses.push('format = ?');
      params.push(filters.format);
    }
    if (filters.status && ['unread', 'reading', 'finished'].includes(filters.status)) {
      clauses.push('status = ?');
      params.push(filters.status);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    let order = 'COALESCE(last_read_at, added_at) DESC, added_at DESC';
    switch (filters.sort) {
      case 'added':
        order = 'added_at DESC';
        break;
      case 'title':
        order = 'title COLLATE NOCASE ASC, added_at DESC';
        break;
      case 'author':
        order = "CASE WHEN author = '' THEN 1 ELSE 0 END ASC, author COLLATE NOCASE ASC, title COLLATE NOCASE ASC";
        break;
      case 'progress':
        order = 'progress DESC, COALESCE(last_read_at, added_at) DESC';
        break;
      case 'recent':
      default:
        order = 'COALESCE(last_read_at, added_at) DESC, added_at DESC';
        break;
    }
    const rows = this.db.prepare(`SELECT * FROM books ${where} ORDER BY ${order}`).all(...params) as unknown as BookRow[];
    return rows.map(rowToBook);
  }

  getBook(id: string): Book | null {
    const row = this.db.prepare('SELECT * FROM books WHERE id = ?').get(id) as unknown as BookRow | undefined;
    return row ? rowToBook(row) : null;
  }

  getBookByHash(hash: string): Book | null {
    const row = this.db.prepare('SELECT * FROM books WHERE file_hash = ?').get(hash) as unknown as BookRow | undefined;
    return row ? rowToBook(row) : null;
  }

  getBookDetail(id: string): BookDetail | null {
    const book = this.getBook(id);
    if (!book) return null;
    return { ...book, chapters: this.getChapterMetas(id) };
  }

  getBookRowForFiles(id: string): BookRow | null {
    return (this.db.prepare('SELECT * FROM books WHERE id = ?').get(id) as unknown as BookRow | undefined) ?? null;
  }

  insertBook(input: NewBookInput): BookDetail {
    const now = nowIso();
    const wordCount = input.chapters.reduce((sum, ch) => sum + ch.wordCount, 0);
    this.tx(() => {
      this.db
        .prepare(
          `INSERT INTO books (
            id, title, author, description, format, original_name, file_path, file_size, file_hash,
            cover_path, chapters_count, word_count, publisher, language, pub_date, isbn,
            progress, current_chapter, current_fraction, pdf_page, pdf_page_count, status,
            last_read_at, added_at, updated_at, parser_version
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 1, ?, 'unread', NULL, ?, ?, ?)`,
        )
        .run(
          input.id,
          input.title,
          input.author,
          input.description,
          input.format,
          input.originalName,
          input.fileName,
          input.fileSize,
          input.fileHash,
          input.coverPath,
          input.chapters.length,
          wordCount,
          input.publisher,
          input.language,
          input.pubDate,
          input.isbn,
          input.pdfPageCount ?? 0,
          now,
          now,
          input.parserVersion ?? 0,
        );
      const insertChapter = this.db.prepare(
        'INSERT INTO chapters (book_id, idx, title, html, text, word_count) VALUES (?, ?, ?, ?, ?, ?)',
      );
      const insertFts = this.ftsAvailable
        ? this.db.prepare('INSERT INTO chapters_fts (book_id, idx, title, text) VALUES (?, ?, ?, ?)')
        : null;
      input.chapters.forEach((chapter, index) => {
        insertChapter.run(input.id, index, chapter.title, chapter.html, chapter.text, chapter.wordCount);
        insertFts?.run(input.id, index, chapter.title, chapter.text);
      });
    });
    return this.getBookDetail(input.id)!;
  }

  /** EPUB rows whose stored chapter markup predates the current parser. */
  listBooksForEpubUpgrade(revision: number): BookRow[] {
    return this.db
      .prepare("SELECT * FROM books WHERE format = 'epub' AND parser_version < ? ORDER BY added_at ASC")
      .all(revision) as unknown as BookRow[];
  }

  /**
   * Replace only the rendered chapter bodies after an EPUB parser upgrade.
   * Reading progress, notes and bookmarks reference chapter indexes that this
   * presentation-only upgrade does not change, so they stay attached.
   */
  replaceBookChapters(bookId: string, chapters: NewBookInput['chapters'], parserVersion: number): boolean {
    const existing = this.getBookRowForFiles(bookId);
    if (!existing) return false;
    const wordCount = chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0);
    this.tx(() => {
      this.db.prepare('DELETE FROM chapters WHERE book_id = ?').run(bookId);
      if (this.ftsAvailable) {
        this.db.prepare('DELETE FROM chapters_fts WHERE book_id = ?').run(bookId);
      }
      const insertChapter = this.db.prepare(
        'INSERT INTO chapters (book_id, idx, title, html, text, word_count) VALUES (?, ?, ?, ?, ?, ?)',
      );
      const insertFts = this.ftsAvailable
        ? this.db.prepare('INSERT INTO chapters_fts (book_id, idx, title, text) VALUES (?, ?, ?, ?)')
        : null;
      chapters.forEach((chapter, index) => {
        insertChapter.run(bookId, index, chapter.title, chapter.html, chapter.text, chapter.wordCount);
        insertFts?.run(bookId, index, chapter.title, chapter.text);
      });
      this.db
        .prepare('UPDATE books SET chapters_count = ?, word_count = ?, parser_version = ? WHERE id = ?')
        .run(chapters.length, wordCount, parserVersion, bookId);
    });
    return true;
  }

  updateBookMetadata(id: string, fields: BookUpdateFields): Book | null {
    const existing = this.getBook(id);
    if (!existing) return null;
    const sets: string[] = [];
    const params: (string | number | null)[] = [];
    const now = nowIso();
    if (fields.title !== undefined) {
      sets.push('title = ?');
      params.push(fields.title);
    }
    if (fields.author !== undefined) {
      sets.push('author = ?');
      params.push(fields.author);
    }
    if (fields.description !== undefined) {
      sets.push('description = ?');
      params.push(fields.description);
    }
    if (fields.status !== undefined && ['unread', 'reading', 'finished'].includes(fields.status)) {
      sets.push('status = ?');
      params.push(fields.status);
      if (fields.status === 'unread') {
        sets.push('progress = 0', 'current_chapter = 0', 'current_fraction = 0', 'pdf_page = 1', 'last_read_at = NULL');
      } else if (fields.status === 'finished') {
        sets.push('progress = 1');
      } else if (existing.status === 'finished') {
        sets.push('progress = ?');
        params.push(Math.min(0.99, Math.max(0.001, existing.progress >= 1 ? 0.99 : existing.progress)));
      }
    }
    if (fields.tags !== undefined) {
      const cleaned = Array.from(
        new Set(fields.tags.map((t) => t.trim().slice(0, 24)).filter(Boolean)),
      ).slice(0, 20);
      sets.push('tags = ?');
      params.push(JSON.stringify(cleaned));
    }
    if (!sets.length) return existing;
    sets.push('updated_at = ?');
    params.push(now, id);
    this.db.prepare(`UPDATE books SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getBook(id);
  }

  updateBookCover(id: string, coverPath: string | null): Book | null {
    const result = this.db
      .prepare('UPDATE books SET cover_path = ?, updated_at = ? WHERE id = ?')
      .run(coverPath, nowIso(), id);
    if (Number(result.changes) === 0) return null;
    return this.getBook(id);
  }

  deleteBookRow(id: string): BookRow | null {
    const row = this.getBookRowForFiles(id);
    if (!row) return null;
    this.db.prepare('DELETE FROM books WHERE id = ?').run(id);
    if (this.ftsAvailable) {
      try {
        this.db.prepare('DELETE FROM chapters_fts WHERE book_id = ?').run(id);
      } catch {
        // ignore
      }
    }
    return row;
  }

  /** Create a consistent WAL-safe hot backup of the SQLite database. */
  createHotBackup(destPath: string): void {
    const escaped = destPath.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}'`);
  }

  private getChapterMetas(bookId: string): ChapterMeta[] {
    const rows = this.db
      .prepare('SELECT idx, title, word_count FROM chapters WHERE book_id = ? ORDER BY idx ASC')
      .all(bookId) as unknown as { idx: number; title: string; word_count: number }[];
    return rows.map((r) => ({ index: Number(r.idx), title: r.title, wordCount: Number(r.word_count) }));
  }

  getChapter(bookId: string, index: number): Chapter | null {
    const row = this.db
      .prepare('SELECT * FROM chapters WHERE book_id = ? AND idx = ?')
      .get(bookId, index) as unknown as ChapterRow | undefined;
    if (!row) return null;
    const countRow = this.db.prepare('SELECT COUNT(*) AS c FROM chapters WHERE book_id = ?').get(bookId) as unknown as { c: number };
    return rowToChapter(row, Number(countRow.c));
  }

  searchChapters(bookId: string, query: string, limit = 200): { results: SearchResult[]; truncated: boolean; limit: number } {
    const q = query.trim().slice(0, 100);
    if (!q) return { results: [], truncated: false, limit };
    const safeLimit = Math.min(500, Math.max(1, limit));
    let rows: { idx: number; title: string; text: string }[] = [];
    const useFts = this.ftsAvailable && q.length >= 3;
    if (useFts) {
      try {
        const ftsExpr = `"${q.replace(/"/g, '""')}"`;
        rows = this.db
          .prepare(
            `SELECT c.idx, c.title, c.text
             FROM chapters_fts f
             JOIN chapters c ON c.book_id = f.book_id AND c.idx = f.idx
             WHERE f.book_id = ? AND chapters_fts MATCH ?
             ORDER BY c.idx ASC LIMIT ?`,
          )
          .all(bookId, ftsExpr, safeLimit + 1) as unknown as { idx: number; title: string; text: string }[];
      } catch {
        rows = [];
      }
    }
    if (!useFts || rows.length === 0) {
      rows = this.db
        .prepare(
          `SELECT idx, title, text FROM chapters
           WHERE book_id = ? AND (instr(lower(text), lower(?)) > 0 OR instr(lower(title), lower(?)) > 0)
           ORDER BY idx ASC LIMIT ?`,
        )
        .all(bookId, q, q, safeLimit + 1) as unknown as { idx: number; title: string; text: string }[];
    }
    const truncated = rows.length > safeLimit;
    const lowerQ = q.toLowerCase();
    const results = rows.slice(0, safeLimit).map((row) => {
      const text = row.text.replace(/\s+/g, ' ').trim();
      const lowerText = text.toLowerCase();
      let at = lowerText.indexOf(lowerQ);
      if (at < 0) at = 0;
      const start = Math.max(0, at - 32);
      const end = Math.min(text.length, at + q.length + 76);
      let occurrences = 0;
      if (lowerQ) {
        let pos = 0;
        while ((pos = lowerText.indexOf(lowerQ, pos)) >= 0 && occurrences < 500) {
          occurrences++;
          pos += lowerQ.length;
        }
      }
      return {
        chapterIndex: Number(row.idx),
        chapterTitle: row.title,
        snippet: `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`,
        occurrences,
        fraction: text.length ? Math.min(1, Math.max(0, at / text.length)) : 0,
      };
    });
    return { results, truncated, limit: safeLimit };
  }

  /** Cross-book full-text search powered by SQLite FTS5 trigram index (with instr fallback). */
  searchGlobal(query: string, limit = 60): { results: GlobalSearchResult[]; truncated: boolean; limit: number } {
    const q = query.trim().slice(0, 100);
    if (!q) return { results: [], truncated: false, limit };
    const safeLimit = Math.min(200, Math.max(1, limit));
    type Row = {
      book_id: string;
      b_title: string;
      b_author: string;
      b_format: BookFormat;
      idx: number;
      title: string;
      text: string;
    };
    let rows: Row[] = [];
    const useFts = this.ftsAvailable && q.length >= 3;
    if (useFts) {
      try {
        const ftsExpr = `"${q.replace(/"/g, '""')}"`;
        rows = this.db
          .prepare(
            `SELECT c.book_id, b.title AS b_title, b.author AS b_author, b.format AS b_format, c.idx, c.title, c.text
             FROM chapters_fts f
             JOIN chapters c ON c.book_id = f.book_id AND c.idx = f.idx
             JOIN books b ON b.id = c.book_id
             WHERE chapters_fts MATCH ?
             ORDER BY b.last_read_at DESC, c.idx ASC LIMIT ?`,
          )
          .all(ftsExpr, safeLimit + 1) as unknown as Row[];
      } catch {
        rows = [];
      }
    }
    if (!useFts || rows.length === 0) {
      rows = this.db
        .prepare(
          `SELECT c.book_id, b.title AS b_title, b.author AS b_author, b.format AS b_format, c.idx, c.title, c.text
           FROM chapters c
           JOIN books b ON b.id = c.book_id
           WHERE instr(lower(c.text), lower(?)) > 0 OR instr(lower(c.title), lower(?)) > 0
           ORDER BY b.last_read_at DESC, c.idx ASC LIMIT ?`,
        )
        .all(q, q, safeLimit + 1) as unknown as Row[];
    }
    const truncated = rows.length > safeLimit;
    const lowerQ = q.toLowerCase();
    const results: GlobalSearchResult[] = rows.slice(0, safeLimit).map((row) => {
      const text = row.text.replace(/\s+/g, ' ').trim();
      const lowerText = text.toLowerCase();
      let at = lowerText.indexOf(lowerQ);
      if (at < 0) at = 0;
      const start = Math.max(0, at - 30);
      const end = Math.min(text.length, at + q.length + 72);
      let occurrences = 0;
      let pos = 0;
      while ((pos = lowerText.indexOf(lowerQ, pos)) >= 0 && occurrences < 200) {
        occurrences++;
        pos += lowerQ.length;
      }
      return {
        bookId: row.book_id,
        bookTitle: row.b_title,
        bookAuthor: row.b_author,
        bookFormat: row.b_format,
        chapterIndex: Number(row.idx),
        chapterTitle: row.title,
        snippet: `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`,
        occurrences: Math.max(1, occurrences),
        fraction: text.length ? Math.min(1, Math.max(0, at / text.length)) : 0,
      };
    });
    return { results, truncated, limit: safeLimit };
  }

  // ---------------------------------------------------------------------------
  // Progress
  // ---------------------------------------------------------------------------

  saveProgress(id: string, payload: ProgressPayload): ProgressResult | null {
    const row = this.db.prepare('SELECT * FROM books WHERE id = ?').get(id) as unknown as BookRow | undefined;
    if (!row) return null;
    const now = nowIso();
    let currentChapter = Number(row.current_chapter);
    let currentFraction = Number(row.current_fraction);
    let pdfPage = Number(row.pdf_page);
    let pdfPageCount = Number(row.pdf_page_count);
    let progress: number;
    let status: ReadingStatus;

    if (row.format === 'pdf') {
      pdfPageCount = Math.round(clamp(payload.pageCount ?? (pdfPageCount || 1), 1, 1_000_000));
      pdfPage = Math.round(clamp(payload.pageNumber ?? pdfPage, 1, pdfPageCount));
      progress = pdfPageCount <= 1 || pdfPage >= pdfPageCount ? 1 : pdfPage / pdfPageCount;
      currentChapter = 0;
      currentFraction = 0;
      status = progress >= 0.995 ? 'finished' : progress > 0 ? 'reading' : 'unread';
      if (status === 'finished') progress = 1;
    } else {
      const count = Math.max(1, Number(row.chapters_count));
      currentChapter = Math.round(clamp(payload.chapterIndex ?? currentChapter, 0, count - 1));
      currentFraction = clamp(Number.isFinite(payload.fraction) ? Number(payload.fraction) : currentFraction, 0, 1);
      const atEnd = currentChapter >= count - 1 && currentFraction >= 0.995;
      const finished = payload.finished === true || atEnd;
      progress = weightedBookProgress(this.getChapterWeights(id), currentChapter, currentFraction, finished);
      status = finished ? 'finished' : progress > 0 ? 'reading' : 'unread';
      if (progress === 0 && row.status === 'unread') status = 'unread';
    }

    const changed =
      Math.abs(Number(row.progress) - progress) > 1e-9 ||
      Number(row.current_chapter) !== currentChapter ||
      Math.abs(Number(row.current_fraction) - currentFraction) > 1e-9 ||
      Number(row.pdf_page) !== pdfPage ||
      Number(row.pdf_page_count) !== pdfPageCount ||
      row.status !== status;

    this.db
      .prepare(
        `UPDATE books SET progress = ?, current_chapter = ?, current_fraction = ?, pdf_page = ?,
         pdf_page_count = ?, status = ?, last_read_at = ?, updated_at = ? WHERE id = ?`,
      )
      .run(progress, currentChapter, currentFraction, pdfPage, pdfPageCount, status, now, now, id);
    return { book: this.getBook(id)!, changed };
  }

  // ---------------------------------------------------------------------------
  // Bookmarks and notes
  // ---------------------------------------------------------------------------

  listBookmarks(bookId?: string): Bookmark[] {
    const base = `SELECT bm.*, b.title AS b_title, b.format AS b_format, ch.title AS ch_title
      FROM bookmarks bm JOIN books b ON b.id = bm.book_id
      LEFT JOIN chapters ch ON ch.book_id = bm.book_id AND ch.idx = bm.chapter_index`;
    const rows = (
      bookId
        ? this.db.prepare(`${base} WHERE bm.book_id = ? ORDER BY bm.created_at DESC`).all(bookId)
        : this.db.prepare(`${base} ORDER BY bm.created_at DESC LIMIT 500`).all()
    ) as unknown as BookmarkRow[];
    return rows.map(rowToBookmark);
  }

  getBookmark(id: string): Bookmark | null {
    const row = this.db
      .prepare(
        `SELECT bm.*, b.title AS b_title, b.format AS b_format, ch.title AS ch_title
         FROM bookmarks bm JOIN books b ON b.id = bm.book_id
         LEFT JOIN chapters ch ON ch.book_id = bm.book_id AND ch.idx = bm.chapter_index WHERE bm.id = ?`,
      )
      .get(id) as unknown as BookmarkRow | undefined;
    return row ? rowToBookmark(row) : null;
  }

  addBookmark(input: Omit<Bookmark, 'createdAt' | 'id'>): Bookmark {
    const id = crypto.randomUUID();
    const createdAt = nowIso();
    this.db
      .prepare(
        `INSERT INTO bookmarks (id, book_id, chapter_index, fraction, page_number, title, excerpt, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.bookId, input.chapterIndex, input.fraction, input.pageNumber, input.title, input.excerpt, createdAt);
    return this.getBookmark(id)!;
  }

  deleteBookmark(id: string): Bookmark | null {
    const existing = this.getBookmark(id);
    if (!existing) return null;
    this.db.prepare('DELETE FROM bookmarks WHERE id = ?').run(id);
    return existing;
  }

  listNotes(bookId?: string): Note[] {
    const base = `SELECT n.*, b.title AS b_title, b.format AS b_format FROM notes n JOIN books b ON b.id = n.book_id`;
    const rows = (
      bookId
        ? this.db.prepare(`${base} WHERE n.book_id = ? ORDER BY n.created_at DESC`).all(bookId)
        : this.db.prepare(`${base} ORDER BY n.created_at DESC LIMIT 500`).all()
    ) as unknown as NoteRow[];
    return rows.map(rowToNote);
  }

  getNote(id: string): Note | null {
    const row = this.db
      .prepare(
        `SELECT n.*, b.title AS b_title, b.format AS b_format FROM notes n JOIN books b ON b.id = n.book_id WHERE n.id = ?`,
      )
      .get(id) as unknown as NoteRow | undefined;
    return row ? rowToNote(row) : null;
  }

  addNote(input: Omit<Note, 'id' | 'createdAt' | 'updatedAt'>): Note {
    const id = crypto.randomUUID();
    const now = nowIso();
    const color = input.color ?? 'amber';
    this.db
      .prepare(
        `INSERT INTO notes (id, book_id, chapter_index, fraction, page_number, chapter_title, quote, content, color, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.bookId, input.chapterIndex, input.fraction, input.pageNumber, input.chapterTitle, input.quote, input.content, color, now, now);
    return this.getNote(id)!;
  }

  updateNote(id: string, fields: { content?: string; quote?: string; chapterTitle?: string; color?: HighlightColor }): Note | null {
    const existing = this.getNote(id);
    if (!existing) return null;
    const content = fields.content !== undefined ? fields.content : existing.content;
    const quote = fields.quote !== undefined ? fields.quote : existing.quote;
    const chapterTitle = fields.chapterTitle !== undefined ? fields.chapterTitle : existing.chapterTitle;
    const color = fields.color !== undefined ? fields.color : (existing.color ?? 'amber');
    this.db
      .prepare('UPDATE notes SET content = ?, quote = ?, chapter_title = ?, color = ?, updated_at = ? WHERE id = ?')
      .run(content, quote, chapterTitle, color, nowIso(), id);
    return this.getNote(id);
  }

  deleteNote(id: string): Note | null {
    const existing = this.getNote(id);
    if (!existing) return null;
    this.db.prepare('DELETE FROM notes WHERE id = ?').run(id);
    return existing;
  }

  // ---------------------------------------------------------------------------
  // Preferences, devices, reading time, sync events
  // ---------------------------------------------------------------------------

  getPreferences(): Preferences {
    const row = this.db.prepare('SELECT value FROM preferences WHERE id = 1').get() as unknown as { value: string } | undefined;
    if (!row) return { ...DEFAULT_PREFERENCES };
    try {
      const stored = JSON.parse(row.value) as Partial<Preferences>;
      const merged: Preferences = { ...DEFAULT_PREFERENCES, ...stored };
      if (stored.themeRevision !== DEFAULT_PREFERENCES.themeRevision) {
        // The interface moved from a light paper default to a dark reading
        // room. Existing installations inherit the new palette once; users can
        // still explicitly switch to any reader theme afterwards.
        merged.readerTheme = DEFAULT_PREFERENCES.readerTheme;
        merged.themeRevision = DEFAULT_PREFERENCES.themeRevision;
        this.savePreferences(merged);
      }
      return merged;
    } catch {
      return { ...DEFAULT_PREFERENCES };
    }
  }

  savePreferences(prefs: Preferences): Preferences {
    const value: Preferences = { ...prefs, themeRevision: DEFAULT_PREFERENCES.themeRevision };
    this.db
      .prepare(
        `INSERT INTO preferences (id, value, updated_at) VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify(value), nowIso());
    return value;
  }

  touchDevice(id: string, name: string): void {
    if (!id) return;
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO devices (id, name, created_at, last_seen_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, last_seen_at = excluded.last_seen_at`,
      )
      .run(id, name || '未知设备', now, now);
  }

  listDevices(currentId?: string): Device[] {
    const rows = this.db
      .prepare('SELECT id, name, created_at, last_seen_at FROM devices ORDER BY last_seen_at DESC')
      .all() as unknown as { id: string; name: string; created_at: string; last_seen_at: string }[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      ...(currentId ? { isCurrent: r.id === currentId } : {}),
    }));
  }

  deleteDevice(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM devices WHERE id = ?').run(id).changes) > 0;
  }

  addReadingTime(bookId: string, deviceId: string, day: string, seconds: number): void {
    const safeSeconds = Math.round(clamp(seconds, 1, 600));
    this.db
      .prepare(
        `INSERT INTO reading_days (day, book_id, device_id, seconds) VALUES (?, ?, ?, ?)
         ON CONFLICT(day, book_id, device_id) DO UPDATE SET seconds = seconds + excluded.seconds`,
      )
      .run(day, bookId, deviceId, safeSeconds);
  }

  getStats(fromDay: string, toDay: string, today: string): LibraryStats {
    const counts = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
           SUM(CASE WHEN status = 'reading' THEN 1 ELSE 0 END) AS reading,
           SUM(CASE WHEN status = 'finished' THEN 1 ELSE 0 END) AS finished,
           COALESCE(SUM(word_count), 0) AS words
         FROM books`,
      )
      .get() as unknown as { total: number; reading: number | null; finished: number | null; words: number };
    const totals = this.db
      .prepare(
        `SELECT COALESCE(SUM(seconds), 0) AS total,
           COALESCE(SUM(CASE WHEN day = ? THEN seconds ELSE 0 END), 0) AS today,
           COALESCE(SUM(CASE WHEN day >= ? AND day <= ? THEN seconds ELSE 0 END), 0) AS range_sum,
           COUNT(DISTINCT CASE WHEN seconds > 0 THEN day END) AS active_days
         FROM reading_days`,
      )
      .get(today, fromDay, toDay) as unknown as {
      total: number;
      today: number;
      range_sum: number;
      active_days: number;
    };
    const dailyRows = this.db
      .prepare('SELECT day, SUM(seconds) AS seconds FROM reading_days WHERE day >= ? AND day <= ? GROUP BY day ORDER BY day ASC')
      .all(fromDay, toDay) as unknown as { day: string; seconds: number }[];
    const formatRows = this.db
      .prepare('SELECT format, COUNT(*) AS count FROM books GROUP BY format')
      .all() as unknown as { format: BookFormat; count: number }[];
    const formatCounts: Partial<Record<BookFormat, number>> = {};
    for (const row of formatRows) formatCounts[row.format] = Number(row.count);
    return {
      totalBooks: Number(counts.total),
      readingBooks: Number(counts.reading ?? 0),
      finishedBooks: Number(counts.finished ?? 0),
      totalWords: Number(counts.words),
      readingSecondsTotal: Number(totals.total),
      readingSecondsToday: Number(totals.today),
      readingSecondsWeek: Number(totals.range_sum),
      activeDays: Number(totals.active_days),
      daily: dailyRows.map((r) => ({ day: r.day, seconds: Number(r.seconds) })),
      formatCounts,
    };
  }

  recordEvent(type: SyncEventType, bookId: string | null, deviceId: string | null, payload: Record<string, unknown>): SyncEvent {
    const createdAt = nowIso();
    const result = this.db
      .prepare('INSERT INTO sync_events (type, book_id, device_id, payload, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(type, bookId, deviceId, JSON.stringify(payload), createdAt);
    const id = Number(result.lastInsertRowid);
    return { id, type, bookId, deviceId, payload, createdAt };
  }

  listEventsAfter(afterId: number, limit = 200): SyncEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM sync_events WHERE id > ? ORDER BY id ASC LIMIT ?')
      .all(afterId, limit) as unknown as { id: number; type: SyncEventType; book_id: string | null; device_id: string | null; payload: string; created_at: string }[];
    return rows.map((r) => ({
      id: Number(r.id),
      type: r.type,
      bookId: r.book_id,
      deviceId: r.device_id,
      payload: JSON.parse(r.payload) as Record<string, unknown>,
      createdAt: r.created_at,
    }));
  }

  latestEventId(): number {
    const row = this.db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM sync_events').get() as unknown as { id: number };
    return Number(row.id);
  }

  pruneEvents(keep = 3000): void {
    this.db.prepare('DELETE FROM sync_events WHERE id <= (SELECT MAX(id) - ? FROM sync_events)').run(keep);
  }

  // ---------------------------------------------------------------------------
  // Access passphrase, sessions and one-time pairing codes (no accounts)
  // ---------------------------------------------------------------------------

  getAuthConfig(): AuthConfigRecord | null {
    const row = this.db
      .prepare('SELECT password_hash, created_at FROM auth_config WHERE id = 1')
      .get() as unknown as { password_hash: string; created_at: string } | undefined;
    if (!row) return null;
    return { passwordHash: row.password_hash, createdAt: row.created_at };
  }

  /** INSERT is guarded by the singleton primary key, so setup is race-safe. */
  createAuthConfig(passwordHash: string): boolean {
    const now = nowIso();
    try {
      this.db
        .prepare(
          `INSERT INTO auth_config (id, password_hash, created_at, updated_at)
           VALUES (1, ?, ?, ?)`,
        )
        .run(passwordHash, now, now);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('PRIMARY KEY') || message.includes('UNIQUE constraint failed')) return false;
      throw error;
    }
  }

  createAuthSession(session: AuthSessionRecord): void {
    this.db
      .prepare('INSERT INTO auth_sessions (id, token_hash, name, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(session.id, session.tokenHash, session.name, session.createdAt, session.expiresAt);
  }

  getAuthSessionByTokenHash(tokenHash: string, now: string): AuthSessionRecord | null {
    const row = this.db
      .prepare(
        'SELECT id, token_hash, name, created_at, expires_at FROM auth_sessions WHERE token_hash = ? AND expires_at > ?',
      )
      .get(tokenHash, now) as unknown as
      | { id: string; token_hash: string; name: string; created_at: string; expires_at: string }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      tokenHash: row.token_hash,
      name: row.name,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    };
  }

  deleteAuthSessionByTokenHash(tokenHash: string): boolean {
    return Number(this.db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash).changes) > 0;
  }

  /**
   * Replaces any unused QR code generated by the same web session, so only the
   * code currently on screen remains valid.
   */
  createAuthPairing(input: {
    id: string;
    codeHash: string;
    createdBySessionId: string;
    createdAt: string;
    expiresAt: string;
  }): void {
    this.tx(() => {
      this.db
        .prepare('DELETE FROM auth_pairings WHERE created_by_session_id = ? AND used_at IS NULL')
        .run(input.createdBySessionId);
      this.db
        .prepare(
          `INSERT INTO auth_pairings (id, code_hash, created_by_session_id, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(input.id, input.codeHash, input.createdBySessionId, input.createdAt, input.expiresAt);
    });
  }

  getAuthPairingByCodeHash(codeHash: string): AuthPairingRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, code_hash, created_by_session_id, created_at, expires_at, used_at, used_by_session_id, device_name
         FROM auth_pairings WHERE code_hash = ?`,
      )
      .get(codeHash) as unknown as
      | {
          id: string;
          code_hash: string;
          created_by_session_id: string | null;
          created_at: string;
          expires_at: string;
          used_at: string | null;
          used_by_session_id: string | null;
          device_name: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      codeHash: row.code_hash,
      createdBySessionId: row.created_by_session_id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      usedAt: row.used_at,
      usedBySessionId: row.used_by_session_id,
      deviceName: row.device_name,
    };
  }

  /**
   * Atomically marks a pairing code as used and creates the app's session. A
   * second claim observes used_at and never receives a token.
   */
  claimAuthPairing(input: {
    codeHash: string;
    sessionId: string;
    tokenHash: string;
    deviceName: string;
    now: string;
    sessionExpiresAt: string;
  }): ClaimPairingResult {
    return this.tx(() => {
      const row = this.getAuthPairingByCodeHash(input.codeHash);
      if (!row) return { status: 'missing' } as const;
      if (row.usedAt) return { status: 'used' } as const;
      if (row.expiresAt <= input.now) return { status: 'expired' } as const;
      this.db
        .prepare('INSERT INTO auth_sessions (id, token_hash, name, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
        .run(input.sessionId, input.tokenHash, input.deviceName, input.now, input.sessionExpiresAt);
      const updated = this.db
        .prepare(
          `UPDATE auth_pairings
           SET used_at = ?, used_by_session_id = ?, device_name = ?
           WHERE id = ? AND used_at IS NULL AND expires_at > ?`,
        )
        .run(input.now, input.sessionId, input.deviceName, row.id, input.now);
      if (Number(updated.changes) !== 1) {
        // Let the surrounding transaction roll back the just-inserted session.
        throw new Error('Pairing code was claimed concurrently.');
      }
      return {
        status: 'claimed',
        session: {
          id: input.sessionId,
          tokenHash: input.tokenHash,
          name: input.deviceName,
          createdAt: input.now,
          expiresAt: input.sessionExpiresAt,
        },
      } as const;
    });
  }

  /** Removes expired sessions and old pairing rows; retain recent rows for status polling. */
  pruneAuth(now: string, pairingCutoff: string): void {
    this.db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').run(now);
    this.db.prepare('DELETE FROM auth_pairings WHERE expires_at <= ?').run(pairingCutoff);
  }
}
