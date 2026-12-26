import type {
  AuthStatus,
  BatchBooksPayload,
  Book,
  BookDetail,
  Bookmark,
  Chapter,
  Device,
  GlobalSearchResponse,
  HighlightColor,
  LibraryStats,
  Note,
  PairingCodeInfo,
  PairingStatus,
  Preferences,
  ProgressPayload,
  SearchResponse,
  SyncEvent,
} from '../shared/types';

const DEVICE_ID_KEY = 'goread.device.id.v1';
const DEVICE_NAME_KEY = 'goread.device.name.v1';

export class ApiError extends Error {
  status: number;
  code: string;
  bookId?: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, bookId?: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.bookId = bookId;
    this.details = details;
  }
}

function detectDeviceName(): string {
  const ua = navigator.userAgent;
  let os = '设备';
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) os = 'iPad';
  else if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/Android/i.test(ua) && /Mobile/i.test(ua)) os = 'Android 手机';
  else if (/Android/i.test(ua)) os = 'Android 平板';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'Mac';
  else if (/Linux/i.test(ua)) os = 'Linux';
  let browser = '浏览器';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua)) browser = 'Opera';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  return `${os} · ${browser}`;
}

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id || !/^[A-Za-z0-9_-]{6,80}$/.test(id)) {
      id = randomId();
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return randomId();
  }
}

function getDeviceName(): string {
  try {
    let name = localStorage.getItem(DEVICE_NAME_KEY);
    if (!name) {
      name = detectDeviceName();
      localStorage.setItem(DEVICE_NAME_KEY, name);
    }
    return name;
  } catch {
    return detectDeviceName();
  }
}

export const device = {
  id: getDeviceId(),
  name: getDeviceName(),
};

export function deviceHeaders(): Record<string, string> {
  return {
    'X-Device-Id': device.id,
    'X-Device-Name': encodeURIComponent(device.name),
  };
}

async function parseError(response: Response): Promise<ApiError> {
  let body: { error?: string; message?: string; bookId?: string; details?: unknown } = {};
  try {
    body = (await response.json()) as typeof body;
  } catch {
    // Non-JSON response (gateway error, server down, etc.)
  }
  return new ApiError(
    response.status,
    body.error || 'REQUEST_FAILED',
    body.message || (response.status >= 500 ? '服务器暂时无法处理请求。' : '请求失败，请稍后重试。'),
    body.bookId,
    body.details,
  );
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  const extra = deviceHeaders();
  for (const [key, value] of Object.entries(extra)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  let response: Response;
  try {
    response = await fetch(path, { ...options, headers });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', '无法连接到服务器，请检查网络或确认服务正在运行。');
  }
  if (!response.ok) {
    const error = await parseError(response);
    if (response.status === 401 && (error.code === 'AUTH_REQUIRED' || error.code === 'SETUP_REQUIRED')) {
      window.dispatchEvent(new CustomEvent('goread:auth-required', { detail: { code: error.code } }));
    }
    throw error;
  }
  if (response.status === 204) return undefined as T;
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(response.status, 'INVALID_RESPONSE', '服务器返回了无法识别的内容。');
  }
}

export function uploadBook(
  file: File,
  handlers: { onProgress?: (percent: number) => void; onParsing?: () => void } = {},
): Promise<{ book: BookDetail }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/books');
    const headers = deviceHeaders();
    for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
    let parsingNotified = false;
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
      handlers.onProgress?.(percent);
      if (percent >= 100 && !parsingNotified) {
        parsingNotified = true;
        handlers.onParsing?.();
      }
    };
    xhr.upload.onload = () => {
      if (!parsingNotified) {
        parsingNotified = true;
        handlers.onParsing?.();
      }
    };
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK_ERROR', '上传中断，请检查网络连接后重试。'));
    xhr.onabort = () => reject(new ApiError(0, 'UPLOAD_ABORTED', '上传已取消。'));
    xhr.onload = () => {
      let body: { book?: BookDetail; error?: string; message?: string; bookId?: string } = {};
      try {
        body = JSON.parse(xhr.responseText) as typeof body;
      } catch {
        // handled below
      }
      if (xhr.status >= 200 && xhr.status < 300 && body.book) {
        resolve({ book: body.book });
      } else {
        const error = new ApiError(
          xhr.status,
          body.error || 'UPLOAD_FAILED',
          body.message || (xhr.status === 0 ? '上传失败，请检查网络连接。' : '上传失败，请稍后重试。'),
          body.bookId,
        );
        if (xhr.status === 401 && (error.code === 'AUTH_REQUIRED' || error.code === 'SETUP_REQUIRED')) {
          window.dispatchEvent(new CustomEvent('goread:auth-required', { detail: { code: error.code } }));
        }
        reject(error);
      }
    };
    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}

export const api = {
  health: () => apiRequest<{ ok: boolean; version: string; maxUploadMb?: number }>('/api/health'),
  listBooks: () => apiRequest<{ books: Book[] }>('/api/books'),
  getBook: (id: string) => apiRequest<{ book: BookDetail }>(`/api/books/${id}`),
  updateBook: (
    id: string,
    fields: { title?: string; author?: string; description?: string; status?: Book['status']; tags?: string[] },
  ) => apiRequest<{ book: Book }>(`/api/books/${id}`, { method: 'PATCH', body: JSON.stringify(fields) }),
  batchBooks: (payload: BatchBooksPayload) =>
    apiRequest<{ ok: boolean; updated: Book[]; deletedIds: string[] }>('/api/books/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteBook: (id: string) => apiRequest<{ ok: boolean; id: string }>(`/api/books/${id}`, { method: 'DELETE' }),
  uploadCover: (id: string, file: File) => {
    const form = new FormData();
    form.append('cover', file, file.name);
    return apiRequest<{ book: Book }>(`/api/books/${id}/cover`, { method: 'PUT', body: form });
  },
  getChapter: (id: string, index: number) =>
    // Ask the HTTP cache to revalidate every time. After a parser upgrade the
    // response ETag changes and a previously cached old chapter is replaced
    // immediately; unchanged chapters still come back as cheap 304 responses.
    apiRequest<{ chapter: Chapter }>(`/api/books/${id}/chapters/${index}`, { cache: 'no-cache' }),
  search: (id: string, query: string) =>
    apiRequest<SearchResponse>(
      `/api/books/${id}/search?q=${encodeURIComponent(query)}`,
    ),
  searchGlobal: (query: string) =>
    apiRequest<GlobalSearchResponse>(`/api/search?q=${encodeURIComponent(query)}`),
  aiAssist: (payload: {
    baseUrl: string;
    apiKey: string;
    model: string;
    mode: 'recap' | 'explain' | 'ask';
    bookId: string;
    chapterIndex: number;
    selection?: string;
    question?: string;
  }) =>
    apiRequest<{ reply: string }>('/api/ai/assist', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveProgress: (id: string, payload: ProgressPayload, signal?: AbortSignal) =>
    apiRequest<{ book: Book; changed: boolean }>(`/api/books/${id}/progress`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),
  listBookmarks: (bookId?: string) =>
    apiRequest<{ bookmarks: Bookmark[] }>(`/api/bookmarks${bookId ? `?bookId=${encodeURIComponent(bookId)}` : ''}`),
  addBookmark: (
    bookId: string,
    payload: { chapterIndex: number; fraction: number; pageNumber: number; title: string; excerpt: string },
  ) =>
    apiRequest<{ bookmark: Bookmark }>(`/api/books/${bookId}/bookmarks`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteBookmark: (id: string) => apiRequest<{ ok: boolean }>(`/api/bookmarks/${id}`, { method: 'DELETE' }),
  listNotes: (bookId?: string) =>
    apiRequest<{ notes: Note[] }>(`/api/notes${bookId ? `?bookId=${encodeURIComponent(bookId)}` : ''}`),
  addNote: (
    bookId: string,
    payload: {
      chapterIndex: number;
      fraction: number;
      pageNumber: number;
      chapterTitle: string;
      quote: string;
      content: string;
      color?: HighlightColor;
    },
  ) =>
    apiRequest<{ note: Note }>(`/api/books/${bookId}/notes`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateNote: (id: string, payload: { content?: string; quote?: string; color?: HighlightColor }) =>
    apiRequest<{ note: Note }>(`/api/notes/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteNote: (id: string) => apiRequest<{ ok: boolean }>(`/api/notes/${id}`, { method: 'DELETE' }),
  getPreferences: () => apiRequest<{ preferences: Preferences }>('/api/preferences'),
  savePreferences: (preferences: Preferences) =>
    apiRequest<{ preferences: Preferences }>('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify(preferences),
    }),
  getDevices: () => apiRequest<{ devices: Device[] }>('/api/devices'),
  deleteDevice: (id: string) => apiRequest<{ ok: boolean }>(`/api/devices/${id}`, { method: 'DELETE' }),
  sendReadingTime: (payload: { bookId: string; seconds: number; day: string }) =>
    apiRequest<{ ok: boolean }>('/api/reading-time', { method: 'POST', body: JSON.stringify(payload) }),
  getStats: (from: string, to: string, today: string) =>
    apiRequest<{ stats: LibraryStats; range: { from: string; to: string; today: string } }>(
      `/api/stats?from=${from}&to=${to}&today=${today}`,
    ),
};

/**
 * Auth endpoints deliberately bypass apiRequest's global "session expired"
 * event: a wrong password must not look like a lost session. They still send
 * the stable per-browser device headers.
 */
async function authApiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  for (const [key, value] of Object.entries(deviceHeaders())) {
    if (!headers.has(key)) headers.set(key, value);
  }
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch(path, { ...options, headers, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', '无法连接到服务器，请检查网络或确认服务正在运行。');
  }
  if (!response.ok) throw await parseError(response);
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(response.status, 'INVALID_RESPONSE', '服务器返回了无法识别的内容。');
  }
}

export const authApi = {
  status: () => authApiRequest<AuthStatus>('/api/auth/status'),
  setup: (passphrase: string) =>
    authApiRequest<{ ok: true; authEnabled: true }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ password: passphrase }),
    }),
  verify: (passphrase: string) =>
    authApiRequest<{ ok: true; authEnabled: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password: passphrase }),
    }),
  logout: () => authApiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  createPairing: () => authApiRequest<PairingCodeInfo>('/api/auth/pair', { method: 'POST' }),
  pairingStatus: (code: string) =>
    authApiRequest<PairingStatus>(`/api/auth/pair/${encodeURIComponent(code)}`),
};

export function subscribeSync(handlers: {
  onEvent: (event: SyncEvent) => void;
  onStatus: (status: 'connected' | 'reconnecting') => void;
  onReconnect?: () => void;
}): () => void {
  let source: EventSource | null = null;
  let reconnectTimer: number | null = null;
  let hasConnectedOnce = false;
  let hadError = false;
  let closed = false;
  let lastEventId = '';

  const connect = () => {
    if (closed) return;
    // A hard server restart closes EventSource permanently; recreate it with the
    // last seen id so events published while we were disconnected are replayed.
    const url = lastEventId ? `/api/sync/stream?since=${encodeURIComponent(lastEventId)}` : '/api/sync/stream';
    source = new EventSource(url);
    source.onopen = () => {
      handlers.onStatus('connected');
      // Also reconcile when the very first attempt failed and events were
      // published before this first successful open (no Last-Event-ID then).
      if (hasConnectedOnce || hadError) handlers.onReconnect?.();
      hasConnectedOnce = true;
      hadError = false;
    };
    source.onmessage = (message) => {
      if (message.lastEventId) lastEventId = message.lastEventId;
      try {
        handlers.onEvent(JSON.parse(message.data) as SyncEvent);
      } catch {
        // Ignore malformed keep-alive or unknown frames.
      }
    };
    source.onerror = () => {
      hadError = true;
      handlers.onStatus('reconnecting');
      // EventSource reconnects by itself, but a hard server shutdown can close it permanently.
      if (source && source.readyState === EventSource.CLOSED && !closed) {
        source.close();
        reconnectTimer = window.setTimeout(connect, 2500);
      }
    };
  };
  connect();
  return () => {
    closed = true;
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    source?.close();
  };
}
