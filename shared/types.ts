export const BOOK_FORMATS = ['epub', 'txt', 'pdf', 'mobi', 'azw3', 'fb2', 'html', 'md'] as const;
export type BookFormat = (typeof BOOK_FORMATS)[number];

export type ReadingStatus = 'unread' | 'reading' | 'finished';
export type ReaderTheme = 'paper' | 'sepia' | 'green' | 'night' | 'ink';
export type ReadingMode = 'paged' | 'scroll';
export type SyncFollowMode = 'auto' | 'prompt';
export type FontFamilyKey = 'serif' | 'sans' | 'kai';
export type HighlightColor = 'amber' | 'sage' | 'sky' | 'rose';
export const HIGHLIGHT_COLORS: HighlightColor[] = ['amber', 'sage', 'sky', 'rose'];

export interface Preferences {
  readerTheme: ReaderTheme;
  fontFamily: FontFamilyKey;
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  pageWidth: number;
  readingMode: ReadingMode;
  letterSpacing: number;
  keepScreenAwake: boolean;
  /** Whether remote reading progress jumps immediately or prompts first. */
  syncFollowMode?: SyncFollowMode;
  /**
   * Internal palette revision. Bumping it lets existing installations migrate
   * from the old light default to the dark reading room exactly once.
   */
  themeRevision: number;
}

export const DEFAULT_PREFERENCES: Preferences = {
  readerTheme: 'night',
  fontFamily: 'serif',
  fontSize: 19,
  lineHeight: 1.85,
  paragraphSpacing: 0.9,
  pageWidth: 760,
  readingMode: 'paged',
  letterSpacing: 0.01,
  keepScreenAwake: true,
  syncFollowMode: 'auto',
  themeRevision: 2,
};

export interface Book {
  id: string;
  title: string;
  author: string;
  description: string;
  format: BookFormat;
  originalName: string;
  fileSize: number;
  hasCover: boolean;
  chaptersCount: number;
  wordCount: number;
  publisher: string;
  language: string;
  pubDate: string;
  isbn: string;
  progress: number;
  currentChapter: number;
  currentFraction: number;
  pdfPage: number;
  pdfPageCount: number;
  status: ReadingStatus;
  tags?: string[];
  lastReadAt: string | null;
  addedAt: string;
  updatedAt: string;
}

export interface ChapterMeta {
  index: number;
  title: string;
  wordCount: number;
}

export interface BookDetail extends Book {
  chapters: ChapterMeta[];
}

export interface Chapter extends ChapterMeta {
  bookId: string;
  html: string;
  text: string;
  total: number;
}

export interface Bookmark {
  id: string;
  bookId: string;
  chapterIndex: number;
  fraction: number;
  pageNumber: number;
  title: string;
  excerpt: string;
  createdAt: string;
  bookTitle?: string;
  bookFormat?: BookFormat;
  chapterTitle?: string;
}

export interface Note {
  id: string;
  bookId: string;
  chapterIndex: number;
  fraction: number;
  pageNumber: number;
  chapterTitle: string;
  quote: string;
  content: string;
  color?: HighlightColor;
  createdAt: string;
  updatedAt: string;
  bookTitle?: string;
  bookFormat?: BookFormat;
}

export interface Device {
  id: string;
  name: string;
  lastSeenAt: string;
  createdAt: string;
  isCurrent?: boolean;
}

export interface DailyReading {
  day: string;
  seconds: number;
}

export interface LibraryStats {
  totalBooks: number;
  readingBooks: number;
  finishedBooks: number;
  totalWords: number;
  readingSecondsTotal: number;
  readingSecondsToday: number;
  readingSecondsWeek: number;
  activeDays: number;
  daily: DailyReading[];
  formatCounts: Partial<Record<BookFormat, number>>;
}

export interface SearchResult {
  chapterIndex: number;
  chapterTitle: string;
  snippet: string;
  occurrences: number;
  /** Approximate position within the chapter (0..1), used to jump near the hit. */
  fraction: number;
}

export interface SearchResponse {
  query: string;
  results: SearchResult[];
  /** True when more chapters matched than this response includes. */
  truncated: boolean;
  limit: number;
}

export interface GlobalSearchResult extends SearchResult {
  bookId: string;
  bookTitle: string;
  bookAuthor: string;
  bookFormat: BookFormat;
}

export interface GlobalSearchResponse {
  query: string;
  results: GlobalSearchResult[];
  truncated: boolean;
  limit: number;
}

export type SyncEventType =
  | 'book.added'
  | 'book.updated'
  | 'book.deleted'
  | 'progress.updated'
  | 'bookmarks.updated'
  | 'notes.updated'
  | 'preferences.updated';

export interface SyncEvent {
  id: number;
  type: SyncEventType;
  bookId: string | null;
  deviceId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface ProgressPayload {
  chapterIndex?: number;
  fraction?: number;
  pageNumber?: number;
  pageCount?: number;
  finished?: boolean;
}

export interface BatchBooksPayload {
  ids: string[];
  action: 'delete' | 'status' | 'addTag' | 'removeTag';
  status?: ReadingStatus;
  tag?: string;
}

export interface ApiErrorBody {
  error: string;
  message: string;
  details?: unknown;
  bookId?: string;
}

/** Public view of the optional access-verification gate. Never includes secrets. */
export interface AuthStatus {
  /** False only when the operator explicitly started the server with GOREAD_AUTH=off. */
  authEnabled: boolean;
  /** Whether an access passphrase has been set up. */
  configured: boolean;
  authenticated: boolean;
  setupRequired: boolean;
}

export interface PairingCodeInfo {
  code: string;
  expiresAt: string;
  ttlSeconds: number;
}

export interface PairingStatus {
  code: string;
  expiresAt: string;
  used: boolean;
  expired: boolean;
  deviceName?: string;
  usedAt?: string;
}

/** Payload returned to the native app for a claimed pairing code. */
export interface PairingClaimResult {
  token: string;
  expiresAt: string;
  authEnabled: true;
}

export const FORMAT_LABELS: Record<BookFormat, string> = {
  epub: 'EPUB',
  txt: 'TXT',
  pdf: 'PDF',
  mobi: 'MOBI',
  azw3: 'AZW3',
  fb2: 'FB2',
  html: 'HTML',
  md: 'Markdown',
};
