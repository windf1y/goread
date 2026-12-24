import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { createApp, type AppContext } from '../server/app';
import { SESSION_COOKIE, sha256Hex } from '../server/auth';

const PASSPHRASE = 'lighthouse-42';
const DEVICE_A = 'auth-device-aaaa-1111';
const DEVICE_B = 'auth-device-bbbb-2222';

function deviceHeaders(id = DEVICE_A, name = 'Auth Test Browser'): Record<string, string> {
  return { 'X-Device-Id': id, 'X-Device-Name': encodeURIComponent(name) };
}

interface Reply {
  status: number;
  body: any;
  res: Response;
  setCookies: string[];
  sessionCookie: string | null;
}

interface TestServer {
  base: string;
  ctx: AppContext;
  dataDir: string;
  request: (
    route: string,
    options?: {
      method?: string;
      body?: unknown;
      cookie?: string | null;
      headers?: Record<string, string>;
    },
  ) => Promise<Reply>;
  close: () => Promise<void>;
}

function readSessionCookie(setCookies: string[]): string | null {
  for (const cookie of setCookies) {
    if (!cookie.startsWith(`${SESSION_COOKIE}=`)) continue;
    const value = cookie.slice(SESSION_COOKIE.length + 1).split(';')[0];
    if (value) return `${SESSION_COOKIE}=${value}`;
  }
  return null;
}

async function startAuthServer(
  options: { auth?: boolean; authSessionTtlMs?: number; authPairingTtlMs?: number } = {},
): Promise<TestServer> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'goread-auth-'));
  const ctx = createApp({ dataDir, quiet: true, maxUploadMb: 30, ...options });
  await ctx.ready;
  const server = await new Promise<http.Server>((resolve) => {
    const listener = ctx.app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    ctx,
    dataDir,
    request: async (route, requestOptions = {}) => {
      const headers: Record<string, string> = {
        ...deviceHeaders(),
        ...(requestOptions.headers ?? {}),
      };
      if (requestOptions.cookie) headers.Cookie = requestOptions.cookie;
      let body: string | undefined;
      if (requestOptions.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(requestOptions.body);
      }
      const res = await fetch(`${base}${route}`, {
        method: requestOptions.method ?? (body !== undefined ? 'POST' : 'GET'),
        headers,
        body,
      });
      const type = res.headers.get('content-type') ?? '';
      const parsed = type.includes('application/json') ? await res.json() : null;
      const setCookies = res.headers.getSetCookie();
      return { status: res.status, body: parsed, res, setCookies, sessionCookie: readSessionCookie(setCookies) };
    },
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await ctx.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

async function withServer<T>(
  fn: (server: TestServer) => Promise<T>,
  options: { auth?: boolean; authSessionTtlMs?: number; authPairingTtlMs?: number } = {},
): Promise<T> {
  const server = await startAuthServer(options);
  try {
    return await fn(server);
  } finally {
    await server.close();
  }
}

async function setupPassphrase(server: TestServer, headers: Record<string, string> = {}): Promise<string> {
  const reply = await server.request('/api/auth/setup', {
    body: { password: PASSPHRASE },
    headers,
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  expect(reply.sessionCookie).toBeTruthy();
  return reply.sessionCookie!;
}

async function verifyPassphrase(
  server: TestServer,
  password = PASSPHRASE,
  headers: Record<string, string> = deviceHeaders(DEVICE_B, 'Auth Test Phone'),
): Promise<Reply> {
  return server.request('/api/auth/login', {
    body: { password },
    headers,
  });
}

describe('access verification without accounts', () => {
  it('requires first-run passphrase setup, then protects data APIs with an HttpOnly cookie session', async () => {
    await withServer(async (server) => {
      const before = await server.request('/api/auth/status');
      expect(before.status).toBe(200);
      expect(before.body).toEqual({
        authEnabled: true,
        configured: false,
        authenticated: false,
        setupRequired: true,
      });
      expect(before.res.headers.get('cache-control')).toContain('no-store');

      const blocked = await server.request('/api/books');
      expect(blocked.status).toBe(401);
      expect(blocked.body.error).toBe('SETUP_REQUIRED');
      expect((await server.request('/api/preferences')).status).toBe(401);
      expect((await server.request('/api/sync/stream')).status).toBe(401);
      expect((await server.request('/api/health')).status).toBe(200);

      const shortPassword = await server.request('/api/auth/setup', { body: { password: 'short' } });
      expect(shortPassword.status).toBe(400);
      expect(shortPassword.body.error).toBe('VALIDATION_ERROR');
      const missingPassword = await server.request('/api/auth/setup', { body: {} });
      expect(missingPassword.status).toBe(400);
      expect((await server.request('/api/books')).status).toBe(401);

      const created = await server.request('/api/auth/setup', { body: { password: PASSPHRASE } });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ ok: true, authEnabled: true });
      expect(created.body.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(created.body).not.toHaveProperty('user');
      expect(created.sessionCookie).toBeTruthy();
      const cookieText = created.setCookies.join('\n');
      expect(cookieText).toMatch(/HttpOnly/i);
      expect(cookieText).toMatch(/SameSite=Lax/i);
      expect(cookieText).toMatch(/Path=\//i);
      expect(cookieText).toMatch(/Max-Age=2592000/i);
      expect(cookieText).not.toMatch(/Secure/i);

      const cookie = created.sessionCookie!;
      const after = await server.request('/api/auth/status', { cookie });
      expect(after.body).toEqual({
        authEnabled: true,
        configured: true,
        authenticated: true,
        setupRequired: false,
      });
      const anonymous = await server.request('/api/auth/status');
      expect(anonymous.body.authenticated).toBe(false);
      expect((await server.request('/api/books', { cookie })).status).toBe(200);
      expect((await server.request('/api/books')).body.error).toBe('AUTH_REQUIRED');
      expect((await server.request('/api/books', { cookie: `${SESSION_COOKIE}=forged-token` })).status).toBe(401);

      const again = await server.request('/api/auth/setup', { body: { password: 'another-password' } });
      expect(again.status).toBe(409);
      expect(again.body.error).toBe('AUTH_ALREADY_CONFIGURED');

      const db = new DatabaseSync(path.join(server.dataDir, 'goread.db'));
      const row = db.prepare('SELECT password_hash FROM auth_config WHERE id = 1').get() as {
        password_hash: string;
      };
      const sessions = db.prepare('SELECT token_hash FROM auth_sessions').all() as { token_hash: string }[];
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('auth_users', 'auth_config')")
        .all() as { name: string }[];
      db.close();
      expect(row.password_hash).toMatch(/^scrypt\$\d+\$\d+\$\d+\$/);
      expect(row.password_hash).not.toContain(PASSPHRASE);
      expect(sessions).toHaveLength(1);
      expect(sessions[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(sessions[0].token_hash).not.toContain(cookie.split('=')[1]);
      expect(tables.map((item) => item.name)).toEqual(['auth_config']);
    });
  });

  it('verifies only the passphrase, revokes the session on logout, and keeps sessions independent', async () => {
    await withServer(async (server) => {
      const cookieA = await setupPassphrase(server);
      const logout = await server.request('/api/auth/logout', { method: 'POST', cookie: cookieA });
      expect(logout.status).toBe(200);
      expect(logout.setCookies.join('\n')).toMatch(/goread_session=;/);
      expect((await server.request('/api/books', { cookie: cookieA })).status).toBe(401);

      const wrong = await verifyPassphrase(server, 'not-the-passphrase');
      expect(wrong.status).toBe(401);
      expect(wrong.body.error).toBe('INVALID_CREDENTIALS');
      expect(wrong.body.message).toBe('校验口令不正确。');
      const missing = await server.request('/api/auth/login', { body: { password: '' } });
      expect(missing.status).toBe(400);

      const verified = await verifyPassphrase(server);
      expect(verified.status).toBe(200);
      expect(verified.body).toMatchObject({ ok: true, authEnabled: true });
      expect(verified.body).not.toHaveProperty('user');
      expect(verified.sessionCookie).toBeTruthy();
      const cookieB = verified.sessionCookie!;

      const loginSecond = await verifyPassphrase(server, PASSPHRASE, deviceHeaders('auth-device-cccc-3333', 'Second Browser'));
      expect(loginSecond.status).toBe(200);
      expect(loginSecond.sessionCookie).toBeTruthy();
      const cookieC = loginSecond.sessionCookie!;
      expect((await server.request('/api/books', { cookie: cookieB })).status).toBe(200);
      expect((await server.request('/api/books', { cookie: cookieC })).status).toBe(200);

      await server.request('/api/auth/logout', { method: 'POST', cookie: cookieB });
      expect((await server.request('/api/books', { cookie: cookieB })).status).toBe(401);
      expect((await server.request('/api/books', { cookie: cookieC })).status).toBe(200);
    });
  });

  it('rate-limits repeated passphrase failures and also blocks the correct passphrase while locked', async () => {
    await withServer(async (server) => {
      const cookie = await setupPassphrase(server);
      await server.request('/api/auth/logout', { method: 'POST', cookie });
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const reply = await verifyPassphrase(server, `wrong-password-${attempt}`);
        expect(reply.status).toBe(401);
      }
      const locked = await verifyPassphrase(server);
      expect(locked.status).toBe(429);
      expect(locked.body.error).toBe('TOO_MANY_ATTEMPTS');
      expect(Number(locked.res.headers.get('retry-after'))).toBeGreaterThan(0);
      expect(locked.body.retryAfter).toBeGreaterThan(0);
      expect((await server.request('/api/books', { cookie })).status).toBe(401);
    });
  });

  it('issues authenticated web QR codes that pair the app with a one-time session', async () => {
    await withServer(async (server) => {
      const webCookie = await setupPassphrase(server);
      const anonymous = await server.request('/api/auth/pair', { method: 'POST' });
      expect(anonymous.status).toBe(401);
      expect(anonymous.body.error).toBe('AUTH_REQUIRED');

      const first = await server.request('/api/auth/pair', { method: 'POST', cookie: webCookie });
      expect(first.status).toBe(201);
      expect(first.body.code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
      expect(first.body.ttlSeconds).toBe(300);
      expect(new Date(first.body.expiresAt).getTime()).toBeGreaterThan(Date.now());
      const firstCode = first.body.code as string;

      const pending = await server.request(`/api/auth/pair/${firstCode}`, { cookie: webCookie });
      expect(pending.status).toBe(200);
      expect(pending.body).toMatchObject({ code: firstCode, used: false, expired: false });

      const db = new DatabaseSync(path.join(server.dataDir, 'goread.db'));
      const stored = db.prepare('SELECT code_hash FROM auth_pairings').all() as { code_hash: string }[];
      db.close();
      expect(stored).toHaveLength(1);
      expect(stored[0].code_hash).toBe(sha256Hex(firstCode.replace(/-/g, '')));
      expect(stored[0].code_hash).not.toContain(firstCode.split('-')[0]);

      // The phone may submit lowercase, spaces or missing dashes.
      const claim = await server.request('/api/auth/pair/claim', {
        body: { code: firstCode.replace(/-/g, ' ').toLowerCase(), deviceName: 'Pixel 9 · 灯下 App' },
      });
      expect(claim.status, JSON.stringify(claim.body)).toBe(200);
      expect(claim.body).toMatchObject({ authEnabled: true });
      expect(claim.body).not.toHaveProperty('user');
      expect(claim.body.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
      expect(claim.res.headers.get('cache-control')).toContain('no-store');
      const appCookie = `${SESSION_COOKIE}=${claim.body.token}`;
      expect((await server.request('/api/books', { cookie: appCookie })).status).toBe(200);
      const appStatus = await server.request('/api/auth/status', { cookie: appCookie });
      expect(appStatus.body).toMatchObject({ authenticated: true, configured: true });

      const done = await server.request(`/api/auth/pair/${firstCode}`, { cookie: webCookie });
      expect(done.body.used).toBe(true);
      expect(done.body.expired).toBe(false);
      expect(done.body.deviceName).toBe('Pixel 9 · 灯下 App');

      const replay = await server.request('/api/auth/pair/claim', {
        body: { code: firstCode, deviceName: 'Replay Phone' },
      });
      expect(replay.status).toBe(410);
      expect(replay.body.error).toBe('PAIR_CODE_USED');
      expect(replay.body.token).toBeUndefined();

      // A fresh QR supersedes the previous unused one; malformed/unknown codes fail.
      const second = await server.request('/api/auth/pair', { method: 'POST', cookie: webCookie });
      const third = await server.request('/api/auth/pair', { method: 'POST', cookie: webCookie });
      expect(second.status).toBe(201);
      expect(third.status).toBe(201);
      expect((await server.request(`/api/auth/pair/${second.body.code}`, { cookie: webCookie })).status).toBe(404);
      const superseded = await server.request('/api/auth/pair/claim', { body: { code: second.body.code } });
      expect(superseded.status).toBe(400);
      expect(superseded.body.error).toBe('PAIR_CODE_INVALID');
      expect((await server.request('/api/auth/pair/claim', { body: { code: 'not-a-real-code' } })).status).toBe(400);
      const claimedThird = await server.request('/api/auth/pair/claim', { body: { code: third.body.code } });
      expect(claimedThird.status).toBe(200);

      // Ending the web session's verification does not revoke the phone's separate session.
      await server.request('/api/auth/logout', { method: 'POST', cookie: webCookie });
      expect((await server.request('/api/auth/pair', { method: 'POST', cookie: webCookie })).status).toBe(401);
      expect((await server.request('/api/books', { cookie: appCookie })).status).toBe(200);
    });
  });

  it('rejects expired QR codes and expired app sessions', async () => {
    await withServer(
      async (server) => {
        const webCookie = await setupPassphrase(server);
        const old = await server.request('/api/auth/pair', { method: 'POST', cookie: webCookie });
        await new Promise((resolve) => setTimeout(resolve, 220));
        const expired = await server.request('/api/auth/pair/claim', { body: { code: old.body.code } });
        expect(expired.status).toBe(410);
        expect(expired.body.error).toBe('PAIR_CODE_EXPIRED');
        expect((await server.request(`/api/auth/pair/${old.body.code}`, { cookie: webCookie })).body.expired).toBe(true);

        const fresh = await server.request('/api/auth/pair', { method: 'POST', cookie: webCookie });
        const claim = await server.request('/api/auth/pair/claim', { body: { code: fresh.body.code } });
        expect(claim.status).toBe(200);
        const appCookie = `${SESSION_COOKIE}=${claim.body.token}`;
        expect((await server.request('/api/books', { cookie: appCookie })).status).toBe(200);
        await new Promise((resolve) => setTimeout(resolve, 1350));
        expect((await server.request('/api/books', { cookie: appCookie })).status).toBe(401);
        const who = await server.request('/api/auth/status', { cookie: appCookie });
        expect(who.body.authenticated).toBe(false);
        expect(who.body.configured).toBe(true);
      },
      { authPairingTtlMs: 150, authSessionTtlMs: 1200 },
    );
  });

  it('rate-limits repeated failed pairing-code claims', async () => {
    await withServer(async (server) => {
      const webCookie = await setupPassphrase(server);
      const pair = await server.request('/api/auth/pair', { method: 'POST', cookie: webCookie });
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const reply = await server.request('/api/auth/pair/claim', { body: { code: 'AAAA-BBBB-CCCC' } });
        expect(reply.status).toBe(400);
      }
      const locked = await server.request('/api/auth/pair/claim', { body: { code: pair.body.code } });
      expect(locked.status).toBe(429);
      expect(locked.body.error).toBe('TOO_MANY_ATTEMPTS');
    });
  });

  it('marks cookies Secure behind an HTTPS proxy and can explicitly disable verification for trusted LANs', async () => {
    await withServer(async (server) => {
      const created = await server.request('/api/auth/setup', {
        body: { password: PASSPHRASE },
        headers: { 'X-Forwarded-Proto': 'https' },
      });
      expect(created.status).toBe(201);
      const text = created.setCookies.join('\n');
      expect(text).toMatch(/Secure/i);
      expect(text).toMatch(/HttpOnly/i);
      expect(text).toMatch(/SameSite=Lax/i);
      const loggedOut = await server.request('/api/auth/logout', {
        method: 'POST',
        cookie: created.sessionCookie,
        headers: { 'X-Forwarded-Proto': 'https' },
      });
      expect(loggedOut.setCookies.join('\n')).toMatch(/Secure/i);
    });

    await withServer(
      async (server) => {
        const status = await server.request('/api/auth/status');
        expect(status.body).toEqual({
          authEnabled: false,
          configured: false,
          authenticated: true,
          setupRequired: false,
        });
        expect((await server.request('/api/books')).status).toBe(200);
        expect((await server.request('/api/auth/setup', { body: { password: PASSPHRASE } })).status).toBe(409);
        const login = await server.request('/api/auth/login', { body: { password: PASSPHRASE } });
        expect(login.status).toBe(200);
        expect(login.body).toMatchObject({ ok: true, authEnabled: false });
        expect((await server.request('/api/auth/pair', { method: 'POST' })).status).toBe(400);
        expect((await server.request('/api/auth/pair/claim', { body: { code: 'AAAA-BBBB-CCCC' } })).status).toBe(409);
      },
      { auth: false },
    );
  });
});

describe('native session exchange', () => {
  it('turns a valid token into a server-issued cookie and ignores invalid ones', async () => {
    await withServer(async (server) => {
      const cookie = await setupPassphrase(server);
      const token = cookie.slice(SESSION_COOKIE.length + 1);
      const post = (value: string) =>
        fetch(`${server.base}/api/auth/session/exchange`, {
          method: 'POST',
          redirect: 'manual',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `token=${value}`,
        });

      const ok = await post(token);
      expect(ok.status).toBe(303);
      expect(ok.headers.get('location')).toBe('/');
      const issued = readSessionCookie(ok.headers.getSetCookie());
      expect(issued).toBe(cookie);
      expect(ok.headers.getSetCookie()[0]).toContain('HttpOnly');

      const bad = await post('x'.repeat(43));
      expect(bad.status).toBe(303);
      expect(readSessionCookie(bad.headers.getSetCookie())).toBeNull();
    });
  });
});