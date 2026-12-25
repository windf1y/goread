import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  BOOK_FORMATS,
  DEFAULT_PREFERENCES,
  type AuthStatus,
  type BookFormat,
  type Note,
  type PairingCodeInfo,
  type PairingStatus,
  type Preferences,
  type ReadingStatus,
  type SyncEventType,
} from '../shared/types';
import {
  compactPairingCode,
  FailureLimiter,
  generatePairingCode,
  generateSessionToken,
  hashPassword,
  LOGIN_LIMIT_PER_IP,
  LOGIN_WINDOW_MS,
  normalizePairingCode,
  PAIR_CLAIM_LIMIT_PER_IP,
  PAIRING_TTL_MS,
  parseSessionCookie,
  SESSION_COOKIE,
  SESSION_MAX_AGE_MS,
  sha256Hex,
  validatePassword,
  verifyPassword,
} from './auth';
import { Store, type AuthSessionRecord, type BookRow, type BookUpdateFields } from './db';
import { assetMimeForFile } from './parser/assets';
import { EPUB_CONTENT_REVISION } from './parser/epub';
import { parseBookFile, ParserError, validateFormatForFile } from './parser/index';
import {
  cleanBlock,
  cleanInline,
  detectImage,
  formatFromFilename,
  parsePositiveInt,
} from './parser/utils';
import { SyncHub } from './sync';
import { repairLegacyEpubChapters } from './repair';

export interface AppOptions {
  dataDir: string;
  clientDir?: string | null;
  maxUploadMb?: number;
  quiet?: boolean;
  /**
   * Account protection is on by default. Only an operator explicitly opting
   * into trusted-LAN open mode should pass false (GOREAD_AUTH=off).
   */
  auth?: boolean;
  /** Internal hooks used by auth tests; production uses the defaults. */
  authSessionTtlMs?: number;
  authPairingTtlMs?: number;
}

export interface AppContext {
  app: express.Express;
  store: Store;
  sync: SyncHub;
  options: Required<Omit<AppOptions, 'clientDir'>> & { clientDir: string | null };
  /** Resolves after one-time migrations (including legacy EPUB reparsing). */
  ready: Promise<void>;
  close(): Promise<void>;
}

const DEVICE_ID_RE = /^[A-Za-z0-9_-]{6,80}$/;
const BOOK_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Text-like formats are expanded in memory during parsing, so they get a lower
// ceiling than raw PDF/MOBI uploads even when the operator raises MAX_UPLOAD_MB.
const FORMAT_MEMORY_LIMITS_MB: Partial<Record<BookFormat, number>> = {
  txt: 30,
  html: 15,
  md: 10,
  fb2: 40,
  epub: 40,
  mobi: 60,
  azw3: 60,
};

function localDay(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftDay(day: string, offset: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + offset);
  return localDay(date);
}

function fixUploadFilename(original: string): string {
  if (!original) return '未命名文件';
  // Busboy decodes the multipart filename as latin1. Re-interpret bytes as UTF-8 when valid.
  if (/[\u0080-\u00ff]/.test(original) && !/[\u0100-\uffff]/.test(original)) {
    try {
      const decoded = Buffer.from(original, 'latin1').toString('utf8');
      if (!decoded.includes('\ufffd')) return path.basename(decoded);
    } catch {
      // keep original
    }
  }
  return path.basename(original);
}

function safeRemove(filePath: string | undefined | null, root: string): void {
  if (!filePath) return;
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(filePath);
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) return;
  try {
    fs.rmSync(resolved, { recursive: true, force: true });
  } catch {
    // best-effort cleanup
  }
}

async function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function errorResponse(res: Response, status: number, error: string, message: string, details?: Record<string, unknown>): void {
  res.status(status).json({ error, message, ...(details ?? {}) });
}

function requireString(value: unknown, field: string, max: number, min = 1): string {
  if (typeof value !== 'string') throw new ParserError('VALIDATION_ERROR', `${field} 必须是字符串。`, 400);
  const trimmed = value.trim();
  if (trimmed.length < min) throw new ParserError('VALIDATION_ERROR', `${field} 不能为空。`, 400);
  if (trimmed.length > max) throw new ParserError('VALIDATION_ERROR', `${field} 不能超过 ${max} 个字符。`, 400);
  return trimmed;
}

function optionalString(value: unknown, max: number): string | undefined {
  if (value === undefined) return undefined;
  if (value === null) return '';
  if (typeof value !== 'string') throw new ParserError('VALIDATION_ERROR', '字段格式不正确。', 400);
  return value.trim().slice(0, max);
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

export function createApp(options: AppOptions): AppContext {
  const resolved: AppContext['options'] = {
    dataDir: path.resolve(options.dataDir),
    clientDir: options.clientDir ? path.resolve(options.clientDir) : null,
    // Parsing a giant book can transiently use several times its size in RAM.
    // The default is deliberately modest for low-memory self-hosted servers;
    // operators can raise it with MAX_UPLOAD_MB when they have more headroom.
    maxUploadMb: options.maxUploadMb ?? 100,
    quiet: options.quiet ?? false,
    auth: options.auth ?? true,
    authSessionTtlMs: options.authSessionTtlMs ?? SESSION_MAX_AGE_MS,
    authPairingTtlMs: options.authPairingTtlMs ?? PAIRING_TTL_MS,
  };
  const store = new Store(resolved.dataDir);
  const sync = new SyncHub(store);
  const authEnabled = resolved.auth;
  const loginIpLimiter = new FailureLimiter(LOGIN_LIMIT_PER_IP, LOGIN_WINDOW_MS);
  const pairClaimLimiter = new FailureLimiter(PAIR_CLAIM_LIMIT_PER_IP, LOGIN_WINDOW_MS);
  // Remove expired sessions / old pairing rows at boot; no unbounded growth.
  store.pruneAuth(new Date().toISOString(), new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
  const app = express();
  const ready = repairLegacyEpubChapters(store, resolved.quiet ? undefined : console)
    .then(() => undefined)
    .catch((error: unknown) => {
      if (!resolved.quiet) console.error('[repair] EPUB chapter upgrade failed:', error);
    });
  app.disable('x-powered-by');
  app.set('etag', 'strong');
  app.use(compression({ threshold: 1024 }));
  app.use(express.json({ limit: '1mb' }));
  // Until chapter repair has finished, old rows are still in SQLite. Hold
  // requests briefly rather than serving half-upgraded chapter markup.
  app.use((_req, _res, next) => {
    void ready.then(next);
  });

  // Security and request context -------------------------------------------------
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    const rawId = req.header('x-device-id') ?? '';
    const rawName = req.header('x-device-name') ?? '';
    const deviceId = DEVICE_ID_RE.test(rawId) ? rawId : '';
    let decodedName = '';
    if (rawName) {
      try {
        decodedName = decodeURIComponent(rawName);
      } catch {
        decodedName = rawName;
      }
    }
    const deviceName = cleanInline(decodedName, 60) || '未知设备';
    res.locals.deviceId = deviceId || null;
    res.locals.deviceName = deviceName;
    (req as Request & { deviceId?: string }).deviceId = deviceId || undefined;
    (req as Request & { deviceName?: string }).deviceName = deviceName;
    if (deviceId && req.path.startsWith('/api/') && req.path !== '/api/sync/stream') {
      try {
        store.touchDevice(deviceId, deviceName);
      } catch {
        // Device telemetry must not block reading.
      }
    } else if (deviceId && req.path === '/api/sync/stream') {
      try {
        store.touchDevice(deviceId, deviceName);
      } catch {
        // ignore
      }
    }
    if (!resolved.quiet) {
      const started = Date.now();
      res.on('finish', () => {
        if (req.path.startsWith('/api/')) {
          console.log(`${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${Date.now() - started}ms`);
        }
      });
    }
    next();
  });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        fs.mkdirSync(store.tmpDir, { recursive: true });
        cb(null, store.tmpDir);
      },
      filename: (_req, _file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.upload`),
    }),
    limits: { fileSize: resolved.maxUploadMb * 1024 * 1024, files: 1, fields: 10 },
  });

  const deviceId = (req: Request): string | null =>
    ((req as Request & { deviceId?: string }).deviceId as string | null | undefined) ?? null;

  // Authentication helpers -------------------------------------------------------

  function requestIsHttps(req: Request): boolean {
    if (req.secure) return true;
    return (req.header('x-forwarded-proto') ?? '').split(',')[0]?.trim().toLowerCase() === 'https';
  }

  function sessionFromRequest(req: Request): AuthSessionRecord | null {
    if (!authEnabled) return null;
    const token = parseSessionCookie(req.header('cookie'));
    if (!token) return null;
    return store.getAuthSessionByTokenHash(sha256Hex(token), new Date().toISOString());
  }

  function authStatus(req: Request): AuthStatus {
    if (!authEnabled) {
      return { authEnabled: false, configured: false, authenticated: true, setupRequired: false };
    }
    if (!store.getAuthConfig()) {
      return { authEnabled: true, configured: false, authenticated: false, setupRequired: true };
    }
    return {
      authEnabled: true,
      configured: true,
      authenticated: Boolean(sessionFromRequest(req)),
      setupRequired: false,
    };
  }

  function setSessionCookie(req: Request, res: Response, token: string): void {
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: requestIsHttps(req),
      maxAge: resolved.authSessionTtlMs,
      path: '/',
    });
  }

  function clearSessionCookie(req: Request, res: Response): void {
    res.clearCookie(SESSION_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      secure: requestIsHttps(req),
      path: '/',
    });
  }

  function issueSession(name: string): { token: string; expiresAt: string } {
    const token = generateSessionToken();
    const now = Date.now();
    const session: AuthSessionRecord = {
      id: crypto.randomUUID(),
      tokenHash: sha256Hex(token),
      name: cleanInline(name, 60) || '未命名设备',
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + resolved.authSessionTtlMs).toISOString(),
    };
    store.createAuthSession(session);
    return { token, expiresAt: session.expiresAt };
  }

  function requestIp(req: Request): string {
    return req.ip || req.socket.remoteAddress || 'unknown';
  }

  function tooManyAttempts(res: Response, retryAfterSec: number): void {
    const waitMinutes = Math.max(1, Math.ceil(retryAfterSec / 60));
    res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
    errorResponse(
      res,
      429,
      'TOO_MANY_ATTEMPTS',
      `尝试次数过多，请在 ${waitMinutes} 分钟后重试。`,
      { retryAfter: Math.max(1, retryAfterSec) },
    );
  }

  // Auth endpoints ----------------------------------------------------------------
  // Keep these definitions before the auth middleware below. The health route is
  // public too; every other /api route is protected when authEnabled is true.

  app.use('/api/auth', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/auth/status', (req, res) => {
    res.json(authStatus(req));
  });

  app.post('/api/auth/setup', async (req, res) => {
    if (!authEnabled) {
      errorResponse(res, 409, 'AUTH_DISABLED', '此服务器已关闭访问校验。');
      return;
    }
    if (store.getAuthConfig()) {
      errorResponse(res, 409, 'AUTH_ALREADY_CONFIGURED', '访问校验口令已经设置，请直接校验。');
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const password = validatePassword(body.password);
    if (!password.ok) {
      errorResponse(res, 400, 'VALIDATION_ERROR', password.message);
      return;
    }
    const passwordHash = await hashPassword(password.value);
    const created = store.createAuthConfig(passwordHash);
    if (!created) {
      // Another first-run setup completed while this request was hashing.
      errorResponse(res, 409, 'AUTH_ALREADY_CONFIGURED', '访问校验口令已经设置，请直接校验。');
      return;
    }
    const session = issueSession(String(res.locals.deviceName || '网页端'));
    setSessionCookie(req, res, session.token);
    res.status(201).json({
      ok: true,
      authEnabled: true,
      expiresAt: session.expiresAt,
    });
  });

  app.post('/api/auth/login', async (req, res) => {
    if (!authEnabled) {
      res.json({ ok: true, authEnabled: false, expiresAt: null });
      return;
    }
    const config = store.getAuthConfig();
    if (!config) {
      errorResponse(res, 409, 'AUTH_NOT_CONFIGURED', '服务器尚未设置访问校验口令，请先在网页端完成首次设置。');
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const passwordRaw = typeof body.password === 'string' ? body.password : '';

    const ipKey = `login:${requestIp(req)}`;
    const state = loginIpLimiter.check(ipKey);
    if (!state.allowed) {
      tooManyAttempts(res, state.retryAfterSec);
      return;
    }
    if (!passwordRaw) {
      errorResponse(res, 400, 'VALIDATION_ERROR', '请输入校验口令。');
      return;
    }

    const passwordOk = passwordRaw.length <= 512 ? await verifyPassword(passwordRaw, config.passwordHash) : false;
    if (!passwordOk) {
      loginIpLimiter.recordFailure(ipKey);
      errorResponse(res, 401, 'INVALID_CREDENTIALS', '校验口令不正确。');
      return;
    }
    loginIpLimiter.reset(ipKey);
    const session = issueSession(String(res.locals.deviceName || '网页端'));
    setSessionCookie(req, res, session.token);
    res.json({
      ok: true,
      authEnabled: true,
      expiresAt: session.expiresAt,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (authEnabled) {
      const token = parseSessionCookie(req.header('cookie'));
      if (token) store.deleteAuthSessionByTokenHash(sha256Hex(token));
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Public: the native app redeems a one-time code shown by an authenticated
  // web session. A successful claim returns the raw session token exactly once.
  app.post('/api/auth/pair/claim', (req, res) => {
    if (!authEnabled) {
      errorResponse(res, 409, 'AUTH_DISABLED', '此服务器未启用访问校验，无需扫码校验。');
      return;
    }
    if (!store.getAuthConfig()) {
      errorResponse(res, 409, 'AUTH_NOT_CONFIGURED', '服务器尚未设置访问校验口令，请先在网页端完成首次设置。');
      return;
    }
    const ipKey = `pair:${requestIp(req)}`;
    const state = pairClaimLimiter.check(ipKey);
    if (!state.allowed) {
      tooManyAttempts(res, state.retryAfterSec);
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const normalized = normalizePairingCode(body.code);
    if (!normalized) {
      pairClaimLimiter.recordFailure(ipKey);
      errorResponse(res, 400, 'PAIR_CODE_INVALID', '配对码无效，请检查后重试。');
      return;
    }

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    store.pruneAuth(nowIso, new Date(now - 24 * 60 * 60 * 1000).toISOString());
    const token = generateSessionToken();
    const expiresAt = new Date(now + resolved.authSessionTtlMs).toISOString();
    const bodyDeviceName = typeof body.deviceName === 'string' ? cleanInline(body.deviceName, 60) : '';
    const deviceName = bodyDeviceName || cleanInline(String(res.locals.deviceName || ''), 60) || 'Android 设备';
    const claimed = store.claimAuthPairing({
      codeHash: sha256Hex(compactPairingCode(normalized)),
      sessionId: crypto.randomUUID(),
      tokenHash: sha256Hex(token),
      deviceName,
      now: nowIso,
      sessionExpiresAt: expiresAt,
    });
    if (claimed.status !== 'claimed') {
      pairClaimLimiter.recordFailure(ipKey);
      if (claimed.status === 'used') {
        errorResponse(res, 410, 'PAIR_CODE_USED', '这个二维码已经使用过，请在网页端刷新后重试。');
      } else if (claimed.status === 'expired') {
        errorResponse(res, 410, 'PAIR_CODE_EXPIRED', '二维码已过期，请在网页端刷新后重试。');
      } else {
        errorResponse(res, 400, 'PAIR_CODE_INVALID', '配对码无效，请检查后重试。');
      }
      return;
    }
    pairClaimLimiter.reset(ipKey);
    res.json({ token, expiresAt, authEnabled: true });
  });

  // Public: lets the Android WebView adopt a session token it already holds. Some
  // vendor WebViews refuse CookieManager.setCookie(), so the cookie is issued by a
  // normal HTTP response instead. The token travels in a POST body, never in a URL.
  app.post('/api/auth/session/exchange', express.urlencoded({ extended: false, limit: '4kb' }), (req, res) => {
    const home = '/';
    if (!authEnabled) {
      res.redirect(303, home);
      return;
    }
    const ipKey = `exchange:${requestIp(req)}`;
    if (!pairClaimLimiter.check(ipKey).allowed) {
      res.redirect(303, home);
      return;
    }
    const raw = (req.body as Record<string, unknown> | undefined)?.token;
    const token = typeof raw === 'string' ? raw : '';
    if (/^[A-Za-z0-9_-]{32,128}$/.test(token) && store.getAuthSessionByTokenHash(sha256Hex(token), new Date().toISOString())) {
      setSessionCookie(req, res, token);
    } else {
      pairClaimLimiter.recordFailure(ipKey);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(303, home);
  });
  function bookExistsOr404(id: string, res: Response): boolean {
    if (!BOOK_ID_RE.test(id) || !store.getBook(id)) {
      errorResponse(res, 404, 'BOOK_NOT_FOUND', '这本书不存在，可能已从书架中移除。');
      return false;
    }
    return true;
  }

  // Health -----------------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      name: 'goread',
      version: '1.0.0',
      time: new Date().toISOString(),
      maxUploadMb: resolved.maxUploadMb,
    });
  });

  // Every route defined below this line (except the public health route above)
  // requires a verified session when the access gate is enabled.
  app.use('/api', (_req, res, next) => {
    if (!authEnabled) {
      next();
      return;
    }
    if (!store.getAuthConfig()) {
      errorResponse(res, 401, 'SETUP_REQUIRED', '请先在网页端设置访问校验口令。');
      return;
    }
    const session = sessionFromRequest(_req);
    if (!session) {
      errorResponse(res, 401, 'AUTH_REQUIRED', '请先完成访问校验。');
      return;
    }
    res.locals.authSessionId = session.id;
    next();
  });

  // Protected: only a verified web session can mint a one-time app QR code.
  app.post('/api/auth/pair', (req, res) => {
    if (!authEnabled) {
      errorResponse(res, 400, 'AUTH_DISABLED', '当前服务器未启用访问校验。');
      return;
    }
    const sessionId = String(res.locals.authSessionId ?? '');
    if (!sessionId) {
      errorResponse(res, 401, 'AUTH_REQUIRED', '请先完成访问校验。');
      return;
    }
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    store.pruneAuth(nowIso, new Date(now - 24 * 60 * 60 * 1000).toISOString());
    const code = generatePairingCode();
    const expiresAt = new Date(now + resolved.authPairingTtlMs).toISOString();
    store.createAuthPairing({
      id: crypto.randomUUID(),
      codeHash: sha256Hex(compactPairingCode(code)),
      createdBySessionId: sessionId,
      createdAt: nowIso,
      expiresAt,
    });
    const payload: PairingCodeInfo = {
      code,
      expiresAt,
      ttlSeconds: Math.max(1, Math.round(resolved.authPairingTtlMs / 1000)),
    };
    res.status(201).json(payload);
  });

  app.get('/api/auth/pair/:code', (req, res) => {
    const code = normalizePairingCode(req.params.code);
    if (!code) {
      errorResponse(res, 400, 'PAIR_CODE_INVALID', '配对码格式不正确。');
      return;
    }
    const row = store.getAuthPairingByCodeHash(sha256Hex(compactPairingCode(code)));
    if (!row) {
      errorResponse(res, 404, 'PAIR_CODE_NOT_FOUND', '没有找到这个配对码，请刷新二维码。');
      return;
    }
    const nowIso = new Date().toISOString();
    const payload: PairingStatus = {
      code,
      expiresAt: row.expiresAt,
      used: Boolean(row.usedAt),
      expired: !row.usedAt && row.expiresAt <= nowIso,
    };
    if (row.usedAt) {
      payload.usedAt = row.usedAt;
      if (row.deviceName) payload.deviceName = row.deviceName;
    }
    res.json(payload);
  });

  // Books ------------------------------------------------------------------------
  app.get('/api/books', (req, res) => {
    const q = req.query as Record<string, string | undefined>;
    const books = store.listBooks({
      query: typeof q.q === 'string' ? q.q : typeof q.query === 'string' ? q.query : undefined,
      format: typeof q.format === 'string' ? q.format : undefined,
      status: typeof q.status === 'string' ? q.status : undefined,
      sort: typeof q.sort === 'string' ? q.sort : undefined,
    });
    res.json({ books });
  });

  app.post('/api/books', upload.single('file'), async (req, res) => {
    const file = req.file;
    if (!file) {
      errorResponse(res, 400, 'NO_FILE', '请选择要上传的书籍文件。');
      return;
    }
    let assetsDirForCleanup: string | null = null;
    let finalFile: string | null = null;
    let coverFile: string | null = null;
    try {
      const originalName = fixUploadFilename(req.file!.originalname);
      let fmt: { format: BookFormat; ext: string };
      try {
        fmt = validateFormatForFile(formatFromFilename(originalName), originalName);
      } catch (error) {
        if (error instanceof ParserError) {
          errorResponse(res, error.status, error.code, error.message);
          return;
        }
        throw error;
      }
      const hash = await hashFile(file.path);
      const formatLimitMb = FORMAT_MEMORY_LIMITS_MB[fmt.format];
      if (formatLimitMb && file.size > formatLimitMb * 1024 * 1024) {
        errorResponse(
          res,
          413,
          'FORMAT_SIZE_LIMIT',
          `${fmt.format.toUpperCase()} 解析最多支持 ${formatLimitMb}MB，这个文件有 ${Math.ceil(file.size / 1024 / 1024)}MB。请尝试精简或拆分后再上传。`,
        );
        return;
      }
      const existing = store.getBookByHash(hash);
      if (existing) {
        errorResponse(res, 409, 'DUPLICATE_BOOK', `《${existing.title}》已经在书架中了。`, { bookId: existing.id });
        return;
      }

      const bookId = crypto.randomUUID();
      const assetsDir = path.join(store.assetsDir, bookId);
      assetsDirForCleanup = assetsDir;
      fs.mkdirSync(assetsDir, { recursive: true });
      const parsed = await parseBookFile({
        tmpPath: file.path,
        format: fmt.format,
        originalName,
        bookId,
        assetsDir,
      });

      const fileName = `${bookId}.${fmt.ext}`;
      finalFile = path.join(store.filesDir, fileName);
      fs.renameSync(file.path, finalFile);

      let coverPath: string | null = null;
      if (parsed.cover) {
        const coverExt = parsed.cover.ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
        coverFile = path.join(store.coversDir, `${bookId}.${coverExt}`);
        fs.writeFileSync(coverFile, parsed.cover.data);
        coverPath = path.basename(coverFile);
      }
      // Drop the assets directory if the parser did not extract any resources.
      try {
        if (fs.existsSync(assetsDir) && fs.readdirSync(assetsDir).length === 0) fs.rmdirSync(assetsDir);
      } catch {
        // harmless
      }

      const detail = store.insertBook({
        id: bookId,
        title: parsed.title,
        author: parsed.author,
        description: parsed.description,
        format: fmt.format,
        originalName,
        fileName,
        fileSize: file.size,
        fileHash: hash,
        coverPath,
        publisher: parsed.publisher,
        language: parsed.language,
        pubDate: parsed.pubDate,
        isbn: parsed.isbn,
        chapters: parsed.chapters,
        pdfPageCount: parsed.pdfPageCount ?? 0,
        parserVersion: fmt.format === 'epub' ? EPUB_CONTENT_REVISION : 0,
      });
      // Publish the lightweight summary; chapter bodies and TOC metadata are fetched on demand.
      sync.publish('book.added', bookId, deviceId(req), { book: store.getBook(bookId) ?? detail });
      res.status(201).json({ book: detail });
    } catch (error) {
      if (finalFile) safeRemove(finalFile, store.filesDir);
      if (coverFile) safeRemove(coverFile, store.coversDir);
      if (assetsDirForCleanup) safeRemove(assetsDirForCleanup, store.assetsDir);
      throw error;
    } finally {
      if (file && fs.existsSync(file.path)) fs.rmSync(file.path, { force: true });
    }
  });

  app.get('/api/books/:id', (req, res) => {
    const detail = BOOK_ID_RE.test(String(req.params.id)) ? store.getBookDetail(String(req.params.id)) : null;
    if (!detail) {
      errorResponse(res, 404, 'BOOK_NOT_FOUND', '这本书不存在，可能已从书架中移除。');
      return;
    }
    res.json({ book: detail });
  });

  app.patch('/api/books/:id', (req, res) => {
    const id = String(req.params.id);
    if (!bookExistsOr404(id, res)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const fields: BookUpdateFields = {};
    if (body.title !== undefined) fields.title = requireString(body.title, '书名', 180);
    if (body.author !== undefined) fields.author = optionalString(body.author, 120);
    if (body.description !== undefined) fields.description = optionalString(body.description, 5000);
    if (body.status !== undefined) {
      if (!['unread', 'reading', 'finished'].includes(String(body.status))) {
        errorResponse(res, 400, 'VALIDATION_ERROR', '阅读状态不正确。');
        return;
      }
      fields.status = body.status as ReadingStatus;
    }
    if (!Object.keys(fields).length) {
      errorResponse(res, 400, 'VALIDATION_ERROR', '没有可更新的内容。');
      return;
    }
    const book = store.updateBookMetadata(id, fields);
    if (!book) {
      errorResponse(res, 404, 'BOOK_NOT_FOUND', '这本书不存在。');
      return;
    }
    sync.publish('book.updated', id, deviceId(req), { book });
    res.json({ book });
  });

  app.put('/api/books/:id/cover', upload.single('cover'), (req, res) => {
    const id = String(req.params.id);
    const file = req.file;
    try {
      if (!file) {
        errorResponse(res, 400, 'NO_FILE', '请选择封面图片。');
        return;
      }
      if (!bookExistsOr404(id, res)) return;
      if (file.size > 10 * 1024 * 1024) {
        errorResponse(res, 413, 'COVER_TOO_LARGE', '封面图片不能超过 10MB。');
        return;
      }
      const data = fs.readFileSync(file.path);
      const info = detectImage(data);
      if (!info) {
        errorResponse(res, 415, 'INVALID_IMAGE', '封面仅支持 JPG、PNG、WebP、GIF 或 BMP 图片。');
        return;
      }
      const row = store.getBookRowForFiles(id)!;
      const oldCover = row.cover_path ? path.join(store.coversDir, row.cover_path) : null;
      const newName = `${id}.${info.ext}`;
      fs.writeFileSync(path.join(store.coversDir, newName), data);
      const book = store.updateBookCover(id, newName);
      if (oldCover && path.basename(oldCover) !== newName) safeRemove(oldCover, store.coversDir);
      sync.publish('book.updated', id, deviceId(req), { book });
      res.json({ book });
    } finally {
      if (file && fs.existsSync(file.path)) fs.rmSync(file.path, { force: true });
    }
  });

  app.delete('/api/books/:id', (req, res) => {
    const id = String(req.params.id);
    if (!bookExistsOr404(id, res)) return;
    const row = store.deleteBookRow(id);
    if (!row) {
      errorResponse(res, 404, 'BOOK_NOT_FOUND', '这本书不存在。');
      return;
    }
    safeRemove(path.join(store.filesDir, row.file_path), store.filesDir);
    if (row.cover_path) safeRemove(path.join(store.coversDir, row.cover_path), store.coversDir);
    safeRemove(path.join(store.assetsDir, id), store.assetsDir);
    sync.publish('book.deleted', id, deviceId(req), { bookId: id });
    res.json({ ok: true, id });
  });

  app.get('/api/books/:id/cover', (req, res) => {
    const id = String(req.params.id);
    const row = BOOK_ID_RE.test(id) ? store.getBookRowForFiles(id) : null;
    if (!row?.cover_path) {
      res.status(404).end();
      return;
    }
    const fileName = path.basename(row.cover_path);
    const full = path.join(store.coversDir, fileName);
    if (!fs.existsSync(full)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', assetMimeForFile(fileName));
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.sendFile(full, { dotfiles: 'allow' });
  });

  app.get('/api/books/:id/file', (req, res) => {
    const id = String(req.params.id);
    const row = BOOK_ID_RE.test(id) ? store.getBookRowForFiles(id) : null;
    if (!row) {
      errorResponse(res, 404, 'BOOK_NOT_FOUND', '这本书不存在。');
      return;
    }
    if (row.format !== 'pdf') {
      errorResponse(res, 400, 'NOT_PDF', '只有 PDF 书籍提供原始文件流。');
      return;
    }
    const full = path.join(store.filesDir, path.basename(row.file_path));
    if (!fs.existsSync(full)) {
      errorResponse(res, 404, 'FILE_MISSING', '书籍原文件丢失。');
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${row.id}.pdf"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(full, { dotfiles: 'allow' });
  });

  app.get('/api/books/:id/chapters/:index', (req, res) => {
    const id = String(req.params.id);
    if (!bookExistsOr404(id, res)) return;
    const rawIndex = String(req.params.index);
    if (!/^\d{1,8}$/.test(rawIndex)) {
      errorResponse(res, 404, 'CHAPTER_NOT_FOUND', '章节不存在。');
      return;
    }
    const index = Number(rawIndex);
    const chapter = store.getChapter(id, index);
    if (!chapter) {
      errorResponse(res, 404, 'CHAPTER_NOT_FOUND', '章节不存在。');
      return;
    }
    // Revalidate so chapter markup repaired on the server replaces a copy
    // cached before an upgrade; unchanged chapters still answer 304 via ETag.
    res.setHeader('Cache-Control', 'private, no-cache');
    res.json({ chapter });
  });

  app.get('/api/books/:id/search', (req, res) => {
    const id = String(req.params.id);
    if (!bookExistsOr404(id, res)) return;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const search = q ? store.searchChapters(id, q) : { results: [], truncated: false, limit: 200 };
    res.json({ query: q, ...search });
  });

  app.post('/api/books/:id/progress', (req, res) => {
    const id = String(req.params.id);
    if (!bookExistsOr404(id, res)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const chapterIndex = parseFiniteNumber(body.chapterIndex);
    const fraction = parseFiniteNumber(body.fraction);
    const pageNumber = parseFiniteNumber(body.pageNumber);
    const pageCount = parseFiniteNumber(body.pageCount);
    const result = store.saveProgress(id, {
      ...(chapterIndex !== null ? { chapterIndex } : {}),
      ...(fraction !== null ? { fraction } : {}),
      ...(pageNumber !== null ? { pageNumber } : {}),
      ...(pageCount !== null ? { pageCount } : {}),
      ...(body.finished === true ? { finished: true } : {}),
    });
    if (!result) {
      errorResponse(res, 404, 'BOOK_NOT_FOUND', '这本书不存在。');
      return;
    }
    if (result.changed) {
      sync.publish('progress.updated', id, deviceId(req), { book: result.book });
    }
    res.json({ book: result.book, changed: result.changed });
  });

  // Assets -----------------------------------------------------------------------
  app.get('/api/assets/:bookId/:file', (req, res) => {
    const bookId = String(req.params.bookId);
    const file = String(req.params.file);
    if (!BOOK_ID_RE.test(bookId) || !file || file.includes('/') || file.includes('\\') || file.includes('..')) {
      res.status(404).end();
      return;
    }
    const full = path.join(store.assetsDir, bookId, path.basename(file));
    const mime = assetMimeForFile(full);
    if (!fs.existsSync(full) || !mime.startsWith('image/')) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.sendFile(full, { dotfiles: 'allow' });
  });

  // Bookmarks --------------------------------------------------------------------
  app.get('/api/bookmarks', (req, res) => {
    const bookId = typeof req.query.bookId === 'string' ? req.query.bookId : undefined;
    res.json({ bookmarks: store.listBookmarks(bookId) });
  });

  app.get('/api/books/:id/bookmarks', (req, res) => {
    const id = String(req.params.id);
    if (!bookExistsOr404(id, res)) return;
    res.json({ bookmarks: store.listBookmarks(id) });
  });

  app.post('/api/books/:id/bookmarks', (req, res) => {
    const id = String(req.params.id);
    if (!bookExistsOr404(id, res)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const title = requireString(body.title ?? '阅读书签', '书签标题', 100);
    const excerpt = optionalString(body.excerpt ?? '', 300) ?? '';
    const chapterIndex = parsePositiveInt(body.chapterIndex, 0, 0, 10_000_000);
    const fraction = Math.min(1, Math.max(0, parseFiniteNumber(body.fraction) ?? 0));
    const pageNumber = parsePositiveInt(body.pageNumber, 0, 0, 10_000_000);
    const bookmark = store.addBookmark({ bookId: id, chapterIndex, fraction, pageNumber, title, excerpt });
    sync.publish('bookmarks.updated', id, deviceId(req), { bookId: id, bookmarkId: bookmark.id, action: 'added' });
    res.status(201).json({ bookmark });
  });

  app.delete('/api/bookmarks/:id', (req, res) => {
    const bookmark = UUID_RE.test(String(req.params.id)) ? store.deleteBookmark(String(req.params.id)) : null;
    if (!bookmark) {
      errorResponse(res, 404, 'BOOKMARK_NOT_FOUND', '书签不存在或已被删除。');
      return;
    }
    sync.publish('bookmarks.updated', bookmark.bookId, deviceId(req), {
      bookId: bookmark.bookId,
      bookmarkId: bookmark.id,
      action: 'deleted',
    });
    res.json({ ok: true, id: bookmark.id });
  });

  // Notes ------------------------------------------------------------------------
  app.get('/api/notes', (req, res) => {
    const bookId = typeof req.query.bookId === 'string' ? req.query.bookId : undefined;
    res.json({ notes: store.listNotes(bookId) });
  });

  app.get('/api/books/:id/notes', (req, res) => {
    const id = String(req.params.id);
    if (!bookExistsOr404(id, res)) return;
    res.json({ notes: store.listNotes(id) });
  });

  app.post('/api/books/:id/notes', (req, res) => {
    const id = String(req.params.id);
    if (!bookExistsOr404(id, res)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const content = requireString(body.content, '笔记内容', 5000);
    const quote = optionalString(body.quote ?? '', 1000) ?? '';
    const chapterTitle = optionalString(body.chapterTitle ?? '', 120) ?? '';
    const chapterIndex = parsePositiveInt(body.chapterIndex, 0, 0, 10_000_000);
    const fraction = Math.min(1, Math.max(0, parseFiniteNumber(body.fraction) ?? 0));
    const pageNumber = parsePositiveInt(body.pageNumber, 0, 0, 10_000_000);
    const note = store.addNote({ bookId: id, chapterIndex, fraction, pageNumber, chapterTitle, quote, content });
    sync.publish('notes.updated', id, deviceId(req), { bookId: id, noteId: note.id, action: 'added' });
    res.status(201).json({ note });
  });

  app.patch('/api/notes/:id', (req, res) => {
    const id = String(req.params.id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const fields: { content?: string; quote?: string; chapterTitle?: string } = {};
    if (body.content !== undefined) fields.content = requireString(body.content, '笔记内容', 5000);
    if (body.quote !== undefined) fields.quote = optionalString(body.quote, 1000) ?? '';
    if (body.chapterTitle !== undefined) fields.chapterTitle = optionalString(body.chapterTitle, 120) ?? '';
    if (!Object.keys(fields).length) {
      errorResponse(res, 400, 'VALIDATION_ERROR', '没有可更新的内容。');
      return;
    }
    const note = UUID_RE.test(id) ? store.updateNote(id, fields) : null;
    if (!note) {
      errorResponse(res, 404, 'NOTE_NOT_FOUND', '笔记不存在或已被删除。');
      return;
    }
    sync.publish('notes.updated', note.bookId, deviceId(req), { bookId: note.bookId, noteId: note.id, action: 'updated' });
    res.json({ note });
  });

  app.delete('/api/notes/:id', (req, res) => {
    const note = UUID_RE.test(String(req.params.id)) ? store.deleteNote(String(req.params.id)) : null;
    if (!note) {
      errorResponse(res, 404, 'NOTE_NOT_FOUND', '笔记不存在或已被删除。');
      return;
    }
    sync.publish('notes.updated', note.bookId, deviceId(req), { bookId: note.bookId, noteId: note.id, action: 'deleted' });
    res.json({ ok: true, id: note.id });
  });

  // Preferences ------------------------------------------------------------------
  app.get('/api/preferences', (_req, res) => {
    res.json({ preferences: store.getPreferences() });
  });

  function coercePreferences(input: Partial<Record<keyof Preferences, unknown>>, base: Preferences): Preferences {
    const next: Preferences = { ...base };
    const clampNum = (v: unknown, min: number, max: number, fallback: number): number => {
      const n = parseFiniteNumber(v);
      return n === null ? fallback : Math.min(max, Math.max(min, n));
    };
    if (['paper', 'sepia', 'green', 'night', 'ink'].includes(String(input.readerTheme))) {
      next.readerTheme = input.readerTheme as Preferences['readerTheme'];
    }
    if (['serif', 'sans', 'kai'].includes(String(input.fontFamily))) {
      next.fontFamily = input.fontFamily as Preferences['fontFamily'];
    }
    if (['paged', 'scroll'].includes(String(input.readingMode))) {
      next.readingMode = input.readingMode as Preferences['readingMode'];
    }
    next.fontSize = Math.round(clampNum(input.fontSize, 14, 34, base.fontSize));
    next.lineHeight = Math.round(clampNum(input.lineHeight, 1.4, 2.4, base.lineHeight) * 100) / 100;
    next.paragraphSpacing = Math.round(clampNum(input.paragraphSpacing, 0.2, 2.2, base.paragraphSpacing) * 100) / 100;
    next.pageWidth = Math.round(clampNum(input.pageWidth, 520, 1100, base.pageWidth));
    next.letterSpacing = Math.round(clampNum(input.letterSpacing, 0, 0.12, base.letterSpacing) * 1000) / 1000;
    if (typeof input.keepScreenAwake === 'boolean') next.keepScreenAwake = input.keepScreenAwake;
    return next;
  }

  const savePreferencesHandler = (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Partial<Record<keyof Preferences, unknown>>;
    const preferences = coercePreferences(body, store.getPreferences());
    store.savePreferences(preferences);
    sync.publish('preferences.updated', null, deviceId(req), { preferences });
    res.json({ preferences });
  };
  app.put('/api/preferences', savePreferencesHandler);
  // sendBeacon can only POST; used to flush the final preference change on pagehide.
  app.post('/api/preferences', savePreferencesHandler);

  // Devices and reading stats ----------------------------------------------------
  app.get('/api/devices', (req, res) => {
    res.json({ devices: store.listDevices(deviceId(req) ?? undefined) });
  });

  app.delete('/api/devices/:id', (req, res) => {
    const id = String(req.params.id);
    if (!DEVICE_ID_RE.test(id)) {
      errorResponse(res, 400, 'INVALID_DEVICE', '设备标识不正确。');
      return;
    }
    if (id === deviceId(req)) {
      errorResponse(res, 400, 'CURRENT_DEVICE', '不能移除当前正在使用的设备。');
      return;
    }
    store.deleteDevice(id);
    res.json({ ok: true });
  });

  app.post('/api/reading-time', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const bookId = typeof body.bookId === 'string' ? body.bookId : '';
    const seconds = parseFiniteNumber(body.seconds);
    const day = typeof body.day === 'string' && DATE_RE.test(body.day) ? body.day : localDay();
    if (!bookExistsOr404(bookId, res)) return;
    if (seconds === null || seconds <= 0) {
      errorResponse(res, 400, 'VALIDATION_ERROR', '阅读时长不正确。');
      return;
    }
    store.addReadingTime(bookId, deviceId(req) || 'anonymous', day, seconds);
    res.json({ ok: true });
  });

  app.get('/api/stats', (req, res) => {
    const todayParam = typeof req.query.today === 'string' && DATE_RE.test(req.query.today) ? req.query.today : localDay();
    const to = typeof req.query.to === 'string' && DATE_RE.test(req.query.to) ? req.query.to : todayParam;
    const from = typeof req.query.from === 'string' && DATE_RE.test(req.query.from) ? req.query.from : shiftDay(to, -6);
    const stats = store.getStats(from, to, todayParam);
    res.json({ stats, range: { from, to, today: todayParam } });
  });

  // Sync stream ------------------------------------------------------------------
  app.get('/api/sync/stream', (req, res) => {
    const header = req.header('last-event-id');
    const sinceRaw = header ?? (typeof req.query.since === 'string' ? req.query.since : '');
    const since = sinceRaw !== '' && Number.isFinite(Number(sinceRaw)) ? Number(sinceRaw) : null;
    sync.connect(req, res, since);
  });

  // Unknown API routes must return JSON, never the SPA shell.
  app.use('/api', (_req, res) => {
    errorResponse(res, 404, 'API_NOT_FOUND', '接口不存在。');
  });

  // Static frontend --------------------------------------------------------------
  if (resolved.clientDir && fs.existsSync(path.join(resolved.clientDir, 'index.html'))) {
    app.use(
      express.static(resolved.clientDir, {
        index: false,
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(resolved.clientDir!, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.type('text/plain; charset=utf-8').send('GoRead API is running. Start the Vite dev server or build the frontend with `npm run build`.');
    });
  }

  // Error handling ---------------------------------------------------------------
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    const file = (req as Request & { file?: Express.Multer.File }).file;
    if (file?.path) safeRemove(file.path, store.tmpDir);
    if (res.headersSent) {
      res.end();
      return;
    }
    if (error instanceof ParserError) {
      errorResponse(res, error.status, error.code, error.message);
      return;
    }
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        errorResponse(res, 413, 'FILE_TOO_LARGE', `文件超过大小限制（最大 ${resolved.maxUploadMb}MB）。`);
      } else {
        errorResponse(res, 400, 'UPLOAD_ERROR', '文件上传失败，请重试。');
      }
      return;
    }
    if (error instanceof SyntaxError && 'body' in error) {
      errorResponse(res, 400, 'INVALID_JSON', '请求内容不是有效的 JSON。');
      return;
    }
    if (typeof error === 'object' && error && (error as { code?: string }).code === 'ERR_SQLITE_ERROR') {
      const message = String((error as { message?: string }).message ?? '');
      if (message.includes('UNIQUE constraint failed: books.file_hash')) {
        errorResponse(res, 409, 'DUPLICATE_BOOK', '这本书已经在书架中了。');
        return;
      }
    }
    console.error('[server] Unhandled error:', error);
    errorResponse(res, 500, 'INTERNAL_ERROR', '服务器处理请求时发生了错误，请稍后重试。');
  });

  const context: AppContext = {
    app,
    store,
    sync,
    options: resolved,
    ready,
    close: async () => {
      await ready;
      sync.close();
      store.close();
    },
  };
  return context;
}

// Keep these imports referenced for consumers extending the app.
export { BOOK_FORMATS, DEFAULT_PREFERENCES };
export type { BookRow, Note };
