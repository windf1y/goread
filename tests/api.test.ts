import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type AppContext } from '../server/app';
import type { SyncEvent } from '../shared/types';
import { fixtureByFormat, fixtureFiles, footnoteEpubFixture, makeEpub, type FixtureFile } from './fixtures';

const DEVICE_A = 'device-aaaaaaaa-1111';
const DEVICE_B = 'device-bbbbbbbb-2222';

function deviceHeaders(id: string, name = id === DEVICE_A ? 'Test Desktop' : 'Test Phone'): Record<string, string> {
  return { 'X-Device-Id': id, 'X-Device-Name': encodeURIComponent(name) };
}

class SseCollector {
  events: SyncEvent[] = [];
  private buffer = '';
  private controller: AbortController;
  private closed = false;

  constructor(private response: Response, controller: AbortController) {
    this.controller = controller;
    void this.readLoop();
  }

  get responseHeaders(): Headers {
    return this.response.headers;
  }

  private async readLoop() {
    if (!this.response.body) return;
    const reader = this.response.body.getReader();
    const decoder = new TextDecoder();
    try {
      while (!this.closed) {
        const { done, value } = await reader.read();
        if (done) break;
        this.buffer += decoder.decode(value, { stream: true });
        let boundary = this.buffer.indexOf('\n\n');
        while (boundary >= 0) {
          const frame = this.buffer.slice(0, boundary);
          this.buffer = this.buffer.slice(boundary + 2);
          const dataLines = frame
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart());
          if (dataLines.length) {
            try {
              this.events.push(JSON.parse(dataLines.join('\n')) as SyncEvent);
            } catch {
              // ignore comments / unknown data
            }
          }
          boundary = this.buffer.indexOf('\n\n');
        }
      }
    } catch {
      // aborted connection
    }
  }

  async waitFor(
    predicate: (event: SyncEvent) => boolean,
    timeoutMs = 6000,
  ): Promise<SyncEvent> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const found = this.events.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    throw new Error(`Timed out waiting for SSE event. Received: ${this.events.map((e) => e.type).join(', ')}`);
  }

  close() {
    this.closed = true;
    this.controller.abort();
  }
}

interface TestServer {
  base: string;
  ctx: AppContext;
  server: http.Server;
  dataDir: string;
  close: () => Promise<void>;
}

async function startServer(): Promise<TestServer> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'goread-api-'));
  const ctx = createApp({ dataDir, quiet: true, maxUploadMb: 30, auth: false });
  const server = await new Promise<http.Server>((resolve) => {
    const listener = ctx.app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const port = (server.address() as AddressInfo).port;
  return {
    base: `http://127.0.0.1:${port}`,
    ctx,
    server,
    dataDir,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await ctx.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

function makeClient(test: TestServer) {
  async function request(
    route: string,
    options: { method?: string; device?: string; body?: unknown; rawBody?: BodyInit; headers?: Record<string, string> } = {},
  ) {
    const headers: Record<string, string> = {
      ...deviceHeaders(options.device ?? DEVICE_A),
      ...(options.headers ?? {}),
    };
    let body: BodyInit | undefined;
    if (options.rawBody !== undefined) body = options.rawBody;
    else if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    const res = await fetch(`${test.base}${route}`, {
      method: options.method ?? 'GET',
      headers,
      body,
    });
    const type = res.headers.get('content-type') ?? '';
    let parsed: any = null;
    if (type.includes('application/json')) parsed = await res.json();
    return { res, status: res.status, body: parsed };
  }

  async function upload(
    file: { buffer: Buffer; name: string; mime: string },
    device = DEVICE_B,
  ) {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mime }), file.name);
    const res = await fetch(`${test.base}/api/books`, {
      method: 'POST',
      headers: deviceHeaders(device),
      body: form,
    });
    const type = res.headers.get('content-type') ?? '';
    const body = type.includes('application/json') ? await res.json() : null;
    return { res, status: res.status, body };
  }

  async function uploadCover(bookId: string, buffer: Buffer, name: string, type: string) {
    const form = new FormData();
    form.append('cover', new Blob([new Uint8Array(buffer)], { type }), name);
    const res = await fetch(`${test.base}/api/books/${bookId}/cover`, {
      method: 'PUT',
      headers: deviceHeaders(DEVICE_A),
      body: form,
    });
    return { res, status: res.status, body: res.headers.get('content-type')?.includes('json') ? await res.json() : null };
  }

  async function openSse(device = DEVICE_A, since?: number): Promise<SseCollector> {
    const controller = new AbortController();
    const res = await fetch(`${test.base}/api/sync/stream${since !== undefined ? `?since=${since}` : ''}`, {
      headers: deviceHeaders(device),
      signal: controller.signal,
    });
    return new SseCollector(res, controller);
  }

  return { request, upload, uploadCover, openSse };
}

describe('Library API, formats and file handling', () => {
  let test: TestServer;
  let client: ReturnType<typeof makeClient>;

  beforeAll(async () => {
    test = await startServer();
    client = makeClient(test);
  });

  afterAll(async () => {
    await test.close();
  });

  it('starts healthy and empty', async () => {
    const health = await client.request('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.ok).toBe(true);
    const list = await client.request('/api/books', { device: DEVICE_A });
    expect(list.body.books).toEqual([]);
    const prefs = await client.request('/api/preferences');
    expect(prefs.body.preferences.readerTheme).toBe('night');
    expect(prefs.body.preferences.themeRevision).toBe(2);
  });

  it('migrates the legacy light default preferences once without touching explicit choices afterwards', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(path.join(test.dataDir, 'goread.db'));
    try {
      db.prepare('UPDATE preferences SET value = ? WHERE id = 1').run(
        JSON.stringify({ readerTheme: 'paper', fontFamily: 'serif', fontSize: 19, readingMode: 'paged' }),
      );
    } finally {
      db.close();
    }
    const migrated = await client.request('/api/preferences');
    expect(migrated.body.preferences.readerTheme).toBe('night');
    expect(migrated.body.preferences.themeRevision).toBe(2);
    // Once migrated, an explicit light theme is a real user choice and sticks.
    const chosen = await client.request('/api/preferences', {
      method: 'PUT',
      body: { readerTheme: 'paper', fontSize: 21 },
    });
    expect(chosen.body.preferences.readerTheme).toBe('paper');
    expect((await client.request('/api/preferences')).body.preferences.readerTheme).toBe('paper');
    // Restore defaults for following tests in this file.
    await client.request('/api/preferences', { method: 'PUT', body: { readerTheme: 'night', fontSize: 19 } });
  });

  it('uploads TXT, EPUB, PDF, MOBI, FB2, HTML and Markdown; decodes Chinese names', async () => {
    const uploaded: Record<string, any> = {};
    for (const fixture of fixtureFiles) {
      const result = await client.upload(fixture, DEVICE_B);
      expect(result.status, `${fixture.name}: ${JSON.stringify(result.body)}`).toBe(201);
      const book = result.body.book;
      uploaded[fixture.format === 'txt' && fixture.name.includes('远山') ? 'txt-gb' : fixture.format] = book;
      expect(book.title).toBe(fixture.title);
      if (fixture.author) expect(book.author).toBe(fixture.author);
      expect(book.status).toBe('unread');
      expect(book.hasCover).toBe(fixture.format === 'epub' || fixture.format === 'fb2');
      if (fixture.format === 'pdf') {
        expect(book.chapters).toHaveLength(0);
      } else {
        expect(book.chapters.length).toBeGreaterThan(0);
        expect(book.chapters[0].title.length).toBeGreaterThan(0);
        expect(book.chaptersCount).toBe(book.chapters.length);
      }
    }
    expect(uploaded.txt.title).toBe('雾港来信');
    expect(uploaded.txt.author).toBe('林见秋');
    expect(uploaded.txt.chapters.map((c: any) => c.title)).toEqual([
      '第一章 雾从海上来',
      '第二章 灯塔守夜人',
      '第三章 潮汐邮局',
      '第四章 未寄出的信',
      '第五章 雾散以后',
    ]);
    expect(uploaded.epub.chapters.map((c: any) => c.title)).toEqual(['第一章 灯塔', '第二章 潮汐']);
    expect(uploaded.epub.publisher).toBe('潮汐文艺出版社');
    expect(uploaded.fb2.chapters).toHaveLength(2);
    expect(uploaded.md.chapters).toHaveLength(3);
    expect(uploaded.mobi.title).toContain("Alice's Adventures in Wonderland");
    expect(uploaded.mobi.chapters.length).toBeGreaterThanOrEqual(10);
    expect(uploaded['txt-gb'].title).toBe('远山');
    expect(uploaded['txt-gb'].chapters).toHaveLength(2);

    // Detail endpoint returns full chapter metadata but not chapter bodies.
    const detail = await client.request(`/api/books/${uploaded.txt.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.book.chapters).toHaveLength(5);
    expect(detail.body.book.chapters[0].html).toBeUndefined();

    // Chapter endpoint returns sanitized HTML and canonical index.
    const chapter = await client.request(`/api/books/${uploaded.epub.id}/chapters/0`);
    expect(chapter.status).toBe(200);
    expect(chapter.body.chapter.title).toBe('第一章 灯塔');
    expect(chapter.body.chapter.total).toBe(2);
    expect(chapter.body.chapter.html).not.toContain('<script');
    expect(chapter.body.chapter.html).toMatch(/<img[^>]+src="\/api\/assets\//);

    // Missing chapter / bad index are clean 404s.
    expect((await client.request(`/api/books/${uploaded.txt.id}/chapters/999`)).status).toBe(404);
    expect((await client.request(`/api/books/${uploaded.txt.id}/chapters/-1`)).status).toBe(404);
    expect((await client.request('/api/books/not-a-book')).status).toBe(404);
  });

  it('serves covers, embedded assets, and original PDF bytes with correct content types', async () => {
    const books = (await client.request('/api/books')).body.books as any[];
    const epub = books.find((b) => b.format === 'epub');
    const fb2 = books.find((b) => b.format === 'fb2');
    const pdf = books.find((b) => b.format === 'pdf');
    const html = books.find((b) => b.format === 'html');

    const cover = await fetch(`${test.base}/api/books/${epub.id}/cover`);
    expect(cover.status).toBe(200);
    expect(cover.headers.get('content-type')).toBe('image/png');
    expect((await cover.arrayBuffer()).byteLength).toBeGreaterThan(1000);

    const detail = await client.request(`/api/books/${epub.id}`);
    expect(detail.body.book).toBeTruthy();
    const chapter = await client.request(`/api/books/${epub.id}/chapters/0`);
    const src = /<img[^>]+src="([^"]+)"/.exec(chapter.body.chapter.html)?.[1];
    expect(src).toMatch(/^\/api\/assets\//);
    const asset = await fetch(`${test.base}${src}`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toBe('image/png');
    expect((await asset.arrayBuffer()).byteLength).toBeGreaterThan(500);

    const fb2Cover = await fetch(`${test.base}/api/books/${fb2.id}/cover`);
    expect(fb2Cover.status).toBe(200);
    const htmlAsset = await client.request(`/api/books/${html.id}/chapters/0`);
    const htmlSrc = /<img[^>]+src="([^"]+)"/.exec(htmlAsset.body.chapter.html)?.[1];
    expect(htmlSrc).toMatch(/^\/api\/assets\//);
    expect((await fetch(`${test.base}${htmlSrc}`)).status).toBe(200);

    const pdfFile = await fetch(`${test.base}/api/books/${pdf.id}/file`);
    expect(pdfFile.status).toBe(200);
    expect(pdfFile.headers.get('content-type')).toBe('application/pdf');
    const bytes = Buffer.from(await pdfFile.arrayBuffer());
    expect(bytes.subarray(0, 8).toString('ascii')).toBe('%PDF-1.4');

    // Path traversal / unknown assets must never escape the asset directory.
    const badAsset = await fetch(`${test.base}/api/assets/${epub.id}/..%2F..%2Fgoread.db`);
    expect(badAsset.status).toBe(404);
    const badCover = await fetch(`${test.base}/api/books/not-a-book/cover`);
    expect(badCover.status).toBe(404);
  });

  it('deduplicates by SHA-256 and rejects unsupported or corrupt files', async () => {
    const txt = fixtureByFormat('txt');
    const duplicate = await client.upload(txt);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe('DUPLICATE_BOOK');
    expect(duplicate.body.bookId).toBeTruthy();
    expect(duplicate.body.message).toContain('雾港来信');

    const unsupported = await client.upload({
      name: 'notes.exe',
      mime: 'application/octet-stream',
      buffer: Buffer.from('MZ fake executable'),
    });
    expect(unsupported.status).toBe(415);
    expect(unsupported.body.error).toBe('UNSUPPORTED_FORMAT');

    const badEpub = await client.upload({
      name: 'broken.epub',
      mime: 'application/zip',
      buffer: Buffer.from('this is not a zip archive'),
    });
    expect(badEpub.status).toBe(422);
    expect(badEpub.body.error).toBe('INVALID_EPUB');

    const badPdf = await client.upload({
      name: 'broken.pdf',
      mime: 'application/pdf',
      buffer: Buffer.from('not a pdf at all'),
    });
    expect(badPdf.status).toBe(422);
    expect(badPdf.body.error).toBe('INVALID_PDF');

    const emptyTxt = await client.upload({
      name: 'empty.txt',
      mime: 'text/plain',
      buffer: Buffer.from('  \n\n  '),
    });
    expect(emptyTxt.status).toBe(422);
    expect(emptyTxt.body.error).toBe('EMPTY_BOOK');

    const invalidJson = await fetch(`${test.base}/api/preferences`, {
      method: 'PUT',
      headers: { ...deviceHeaders(DEVICE_A), 'Content-Type': 'application/json' },
      body: '{broken json',
    });
    expect(invalidJson.status).toBe(400);
    expect((await invalidJson.json()).error).toBe('INVALID_JSON');
    expect((await client.request('/api/does-not-exist')).status).toBe(404);
  });

  it('searches across chapters and returns locations', async () => {
    const books = (await client.request('/api/books')).body.books as any[];
    const txt = books.find((b) => b.title === '雾港来信');
    const result = await client.request(`/api/books/${txt.id}/search?q=${encodeURIComponent('灯塔')}`);
    expect(result.status).toBe(200);
    expect(result.body.results.length).toBeGreaterThan(0);
    for (const hit of result.body.results) {
      expect(hit.snippet).toContain('灯塔');
      expect(hit.fraction).toBeGreaterThanOrEqual(0);
      expect(hit.fraction).toBeLessThanOrEqual(1);
      expect(hit.occurrences).toBeGreaterThan(0);
    }
    const none = await client.request(`/api/books/${txt.id}/search?q=${encodeURIComponent('不存在的词汇xyz')}`);
    expect(none.body.results).toEqual([]);
    const blank = await client.request(`/api/books/${txt.id}/search?q=`);
    expect(blank.body.results).toEqual([]);
  });

  it('edits metadata, validates input, replaces and rejects bad covers', async () => {
    const books = (await client.request('/api/books')).body.books as any[];
    const txt = books.find((b) => b.title === '雾港来信');
    const patched = await client.request(`/api/books/${txt.id}`, {
      method: 'PATCH',
      body: { title: '雾港来信（精校版）', author: '林见秋 著', description: '再版说明。', status: 'reading' },
    });
    expect(patched.status).toBe(200);
    expect(patched.body.book.title).toBe('雾港来信（精校版）');
    expect(patched.body.book.author).toBe('林见秋 著');
    expect(patched.body.book.status).toBe('reading');
    const emptyTitle = await client.request(`/api/books/${txt.id}`, { method: 'PATCH', body: { title: '   ' } });
    expect(emptyTitle.status).toBe(400);
    const badStatus = await client.request(`/api/books/${txt.id}`, { method: 'PATCH', body: { status: 'lost' } });
    expect(badStatus.status).toBe(400);
    expect((await client.request('/api/books/11111111-1111-4111-8111-111111111111', { method: 'PATCH', body: { title: 'x' } })).status).toBe(404);

    const png = fs.readFileSync(path.resolve('tests/fixtures/assets/cover.png'));
    const uploaded = await client.uploadCover(txt.id, png, 'cover.png', 'image/png');
    expect(uploaded.status).toBe(200);
    expect(uploaded.body.book.hasCover).toBe(true);
    const coverRes = await fetch(`${test.base}/api/books/${txt.id}/cover`);
    expect(coverRes.status).toBe(200);
    expect(coverRes.headers.get('content-type')).toBe('image/png');

    const invalid = await client.uploadCover(txt.id, Buffer.from('not an image'), 'fake.png', 'image/png');
    expect(invalid.status).toBe(415);
    expect(invalid.body.error).toBe('INVALID_IMAGE');
    const afterBadCover = await client.request(`/api/books/${txt.id}`);
    expect(afterBadCover.body.book.title).toBe('雾港来信（精校版）');
    expect(afterBadCover.body.book.hasCover).toBe(true);
  });

  it('deletes a book, its files and all cascaded records', async () => {
    const books = (await client.request('/api/books')).body.books as any[];
    const html = books.find((b) => b.format === 'html');
    expect(html).toBeTruthy();
    const chapter = await client.request(`/api/books/${html.id}/chapters/0`);
    const assetSrc = /<img[^>]+src="([^"]+)"/.exec(chapter.body.chapter.html)?.[1];
    expect((await fetch(`${test.base}${assetSrc}`)).status).toBe(200);
    const removed = await client.request(`/api/books/${html.id}`, { method: 'DELETE', device: DEVICE_B });
    expect(removed.status).toBe(200);
    expect(removed.body.ok).toBe(true);
    expect((await fetch(`${test.base}${assetSrc}`)).status).toBe(404);
    expect((await client.request(`/api/books/${html.id}`)).status).toBe(404);
    expect((await client.request(`/api/books/${html.id}`, { method: 'DELETE' })).status).toBe(404);
    const remaining = (await client.request('/api/books')).body.books as any[];
    expect(remaining.some((b) => b.id === html.id)).toBe(false);
    expect(remaining.length).toBe(fixtureFiles.length - 1);
  });
});

describe('Stored EPUB upgrades', () => {
  it('reparses old chapter markup on startup without touching progress, bookmarks or notes', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'goread-repair-'));
    let ctx: AppContext | null = null;
    let server: http.Server | null = null;

    const start = async () => {
      ctx = createApp({ dataDir, quiet: true, maxUploadMb: 30, auth: false });
      await ctx.ready;
      const listener = await new Promise<http.Server>((resolve) => {
        const next = ctx!.app.listen(0, '127.0.0.1', () => resolve(next));
      });
      server = listener;
      return `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
    };
    const stop = async () => {
      if (!server) return;
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
      await ctx?.close();
      ctx = null;
    };

    try {
      let base = await start();
      const form = new FormData();
      form.append(
        'file',
        new Blob([new Uint8Array(footnoteEpubFixture.buffer)], { type: footnoteEpubFixture.mime }),
        footnoteEpubFixture.name,
      );
      const uploadRes = await fetch(`${base}/api/books`, {
        method: 'POST',
        headers: deviceHeaders(DEVICE_B),
        body: form,
      });
      expect(uploadRes.status).toBe(201);
      const bookId = ((await uploadRes.json()) as { book: { id: string } }).book.id;

      const beforeRes = await fetch(`${base}/api/books/${bookId}/chapters/0`);
      const before = ((await beforeRes.json()) as { chapter: { html: string } }).chapter;
      expect(before.html).toContain('goread-inline-img');
      // A freshly parsed book should not be selected for another upgrade.
      expect(ctx!.store.listBooksForEpubUpgrade(2)).toHaveLength(0);

      const progressRes = await fetch(`${base}/api/books/${bookId}/progress`, {
        method: 'POST',
        headers: { ...deviceHeaders(DEVICE_A), 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapterIndex: 0, fraction: 0.42 }),
      });
      expect(progressRes.status).toBe(200);
      const savedProgress = ((await progressRes.json()) as { book: { progress: number } }).book.progress;
      expect(savedProgress).toBeGreaterThan(0.2);
      expect(savedProgress).toBeLessThan(0.4);
      const bookmarkRes = await fetch(`${base}/api/books/${bookId}/bookmarks`, {
        method: 'POST',
        headers: { ...deviceHeaders(DEVICE_A), 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapterIndex: 0, fraction: 0.2, pageNumber: 1, title: '保留的书签', excerpt: '正文' }),
      });
      expect(bookmarkRes.status).toBe(201);
      const noteRes = await fetch(`${base}/api/books/${bookId}/notes`, {
        method: 'POST',
        headers: { ...deviceHeaders(DEVICE_A), 'Content-Type': 'application/json' },
        body: JSON.stringify({ chapterIndex: 0, fraction: 0.3, pageNumber: 1, chapterTitle: '第一章 行间注释', quote: '正文', content: '保留的笔记' }),
      });
      expect(noteRes.status).toBe(201);

      // Recreate what an older release stored: no inline/block classes and no
      // cross-document link metadata. Progress and annotations remain intact.
      const legacyHtml = before.html
        .replace(/\sclass="[^"]*"/g, '')
        .replace(/\sdata-goread-[a-z-]+="[^"]*"/g, '');
      expect(legacyHtml).not.toContain('goread');
      const db = new DatabaseSync(path.join(dataDir, 'goread.db'));
      db.prepare('UPDATE chapters SET html = ? WHERE book_id = ? AND idx = 0').run(legacyHtml, bookId);
      db.prepare('UPDATE books SET parser_version = 0 WHERE id = ?').run(bookId);
      db.close();

      await stop();
      base = await start();
      expect(ctx!.store.listBooksForEpubUpgrade(2)).toHaveLength(0);

      const afterRes = await fetch(`${base}/api/books/${bookId}/chapters/0`);
      expect(afterRes.status).toBe(200);
      expect(afterRes.headers.get('cache-control')).toContain('no-cache');
      const after = ((await afterRes.json()) as { chapter: { html: string } }).chapter;
      expect(after.html).toContain('goread-inline-img');
      expect(after.html).toContain('goread-noteref');
      expect(after.html).toContain('data-goread-chapter="2"');
      expect(after.html).toContain('data-goread-anchor="fn1"');

      const imagePath = /src="(\/api\/assets\/[^"]+)"/.exec(after.html)?.[1];
      expect(imagePath).toBeTruthy();
      const imageRes = await fetch(`${base}${imagePath}`);
      expect(imageRes.status).toBe(200);
      expect(imageRes.headers.get('content-type')).toBe('image/png');

      const detail = (await (await fetch(`${base}/api/books/${bookId}`)).json()) as {
        book: { progress: number; currentChapter: number; currentFraction: number };
      };
      expect(detail.book.currentChapter).toBe(0);
      expect(detail.book.currentFraction).toBeCloseTo(0.42, 4);
      expect(detail.book.progress).toBeCloseTo(savedProgress, 8);
      const bookmarks = (await (await fetch(`${base}/api/books/${bookId}/bookmarks`)).json()) as {
        bookmarks: { title: string }[];
      };
      expect(bookmarks.bookmarks.map((item) => item.title)).toEqual(['保留的书签']);
      const notes = (await (await fetch(`${base}/api/books/${bookId}/notes`)).json()) as {
        notes: { content: string }[];
      };
      expect(notes.notes.map((item) => item.content)).toEqual(['保留的笔记']);
    } finally {
      await stop();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

describe('Multi-device sync, progress, bookmarks, notes, preferences and stats', () => {
  let test: TestServer;
  let client: ReturnType<typeof makeClient>;
  let sseA: SseCollector;

  beforeEach(async () => {
    test = await startServer();
    client = makeClient(test);
    sseA = await client.openSse(DEVICE_A);
    expect(sseA.responseHeaders.get('content-type')).toContain('text/event-stream');
  });

  afterEach(async () => {
    sseA.close();
    await test.close();
  });

  it('streams upload, progress, bookmarks, notes and preference changes to another device', async () => {
    sseA.events.length = 0;
    const upload = await client.upload(fixtureByFormat('txt'), DEVICE_B);
    expect(upload.status).toBe(201);
    const bookId = upload.body.book.id as string;
    const chapters = upload.body.book.chapters as { wordCount: number }[];
    const totalWords = chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0);
    const weightedProgressAt = (chapterIndex: number, fraction: number) =>
      (chapters.slice(0, chapterIndex).reduce((sum, chapter) => sum + chapter.wordCount, 0) +
        fraction * chapters[chapterIndex].wordCount) /
      totalWords;
    const added = await sseA.waitFor((e) => e.type === 'book.added' && e.bookId === bookId);
    expect(added.deviceId).toBe(DEVICE_B);
    expect(added.payload.book).toMatchObject({ id: bookId, title: '雾港来信' });
    expect(JSON.stringify(added.payload.book)).not.toContain('"chapters"');

    // Device B reads to chapter 1 at 50%.
    sseA.events.length = 0;
    const progress = await client.request(`/api/books/${bookId}/progress`, {
      method: 'POST',
      device: DEVICE_B,
      body: { chapterIndex: 1, fraction: 0.5 },
    });
    expect(progress.status).toBe(200);
    expect(progress.body.book.currentChapter).toBe(1);
    expect(progress.body.book.currentFraction).toBe(0.5);
    expect(progress.body.book.status).toBe('reading');
    expect(progress.body.book.progress).toBeCloseTo(weightedProgressAt(1, 0.5), 6);
    expect(progress.body.book.lastReadAt).toBeTruthy();
    const progressEvent = await sseA.waitFor((e) => e.type === 'progress.updated' && e.bookId === bookId);
    expect(progressEvent.deviceId).toBe(DEVICE_B);
    expect(progressEvent.payload.book).toMatchObject({ currentChapter: 1, currentFraction: 0.5, status: 'reading' });

    // Device A jumps to chapter 3; server state reflects the latest write.
    const progressA = await client.request(`/api/books/${bookId}/progress`, {
      method: 'POST',
      device: DEVICE_A,
      body: { chapterIndex: 3, fraction: 0.25 },
    });
    expect(progressA.body.book.currentChapter).toBe(3);
    expect(progressA.body.book.progress).toBeCloseTo(weightedProgressAt(3, 0.25), 6);

    // Completion and manual reset.
    const finished = await client.request(`/api/books/${bookId}/progress`, {
      method: 'POST',
      device: DEVICE_A,
      body: { chapterIndex: 4, fraction: 1, finished: true },
    });
    expect(finished.body.book.status).toBe('finished');
    expect(finished.body.book.progress).toBe(1);
    const reset = await client.request(`/api/books/${bookId}`, { method: 'PATCH', body: { status: 'unread' } });
    expect(reset.body.book.status).toBe('unread');
    expect(reset.body.book.progress).toBe(0);
    expect(reset.body.book.currentChapter).toBe(0);
    // Invalid progress values are clamped or ignored rather than producing NaN.
    const clamped = await client.request(`/api/books/${bookId}/progress`, {
      method: 'POST',
      body: { chapterIndex: 999, fraction: 99 },
    });
    expect(clamped.body.book.status).toBe('finished');
    expect(clamped.body.book.progress).toBe(1);

    // Bookmarks.
    sseA.events.length = 0;
    const bookmark = await client.request(`/api/books/${bookId}/bookmarks`, {
      method: 'POST',
      device: DEVICE_B,
      body: { chapterIndex: 2, fraction: 0.32, title: '第三章 潮汐邮局', excerpt: '邮筒里传来一声很轻的响动' },
    });
    expect(bookmark.status).toBe(201);
    expect(bookmark.body.bookmark.title).toBe('第三章 潮汐邮局');
    expect(bookmark.body.bookmark.chapterTitle).toBe('第三章 潮汐邮局');
    const bookmarkEvent = await sseA.waitFor((e) => e.type === 'bookmarks.updated' && e.bookId === bookId);
    expect(bookmarkEvent.deviceId).toBe(DEVICE_B);
    const bookmarks = await client.request(`/api/bookmarks?bookId=${bookId}`);
    expect(bookmarks.body.bookmarks).toHaveLength(1);
    expect(bookmarks.body.bookmarks[0]).toMatchObject({ bookTitle: '雾港来信', bookFormat: 'txt' });
    sseA.events.length = 0;
    const delBookmark = await client.request(`/api/bookmarks/${bookmark.body.bookmark.id}`, { method: 'DELETE' });
    expect(delBookmark.status).toBe(200);
    await sseA.waitFor((e) => e.type === 'bookmarks.updated' && e.payload.action === 'deleted');
    expect((await client.request('/api/bookmarks')).body.bookmarks).toEqual([]);
    expect((await client.request(`/api/bookmarks/${bookmark.body.bookmark.id}`, { method: 'DELETE' })).status).toBe(404);

    // Notes: create, update, delete + validation.
    sseA.events.length = 0;
    const emptyNote = await client.request(`/api/books/${bookId}/notes`, {
      method: 'POST',
      body: { content: '   ', chapterIndex: 0 },
    });
    expect(emptyNote.status).toBe(400);
    const note = await client.request(`/api/books/${bookId}/notes`, {
      method: 'POST',
      device: DEVICE_B,
      body: {
        chapterIndex: 2,
        fraction: 0.38,
        chapterTitle: '第三章 潮汐邮局',
        quote: '这里的每一封信，都寄往尚未发生的昨晚。',
        content: '原来等待也可以是一种抵达。',
      },
    });
    expect(note.status).toBe(201);
    const noteId = note.body.note.id as string;
    await sseA.waitFor((e) => e.type === 'notes.updated' && e.bookId === bookId);
    sseA.events.length = 0;
    const updated = await client.request(`/api/notes/${noteId}`, {
      method: 'PATCH',
      device: DEVICE_A,
      body: { content: '修改后的读书笔记。' },
    });
    expect(updated.status).toBe(200);
    expect(updated.body.note.content).toBe('修改后的读书笔记。');
    expect(updated.body.note.updatedAt).not.toBe(updated.body.note.createdAt);
    await sseA.waitFor((e) => e.type === 'notes.updated' && e.payload.action === 'updated');
    const notes = await client.request(`/api/notes?bookId=${bookId}`);
    expect(notes.body.notes).toHaveLength(1);
    expect(notes.body.notes[0]).toMatchObject({
      content: '修改后的读书笔记。',
      quote: '这里的每一封信，都寄往尚未发生的昨晚。',
      bookTitle: '雾港来信',
    });
    const delNote = await client.request(`/api/notes/${noteId}`, { method: 'DELETE' });
    expect(delNote.status).toBe(200);
    expect((await client.request(`/api/notes/${noteId}`, { method: 'DELETE' })).status).toBe(404);
    expect((await client.request('/api/notes')).body.notes).toEqual([]);

    // Synced reader preferences.
    sseA.events.length = 0;
    const prefs = await client.request('/api/preferences', {
      method: 'PUT',
      device: DEVICE_B,
      body: { readerTheme: 'night', fontFamily: 'kai', fontSize: 23, lineHeight: 2, readingMode: 'scroll', pageWidth: 860, letterSpacing: 0.02, paragraphSpacing: 1.2, keepScreenAwake: false },
    });
    expect(prefs.status).toBe(200);
    expect(prefs.body.preferences).toMatchObject({ readerTheme: 'night', fontFamily: 'kai', fontSize: 23, readingMode: 'scroll', keepScreenAwake: false });
    const prefEvent = await sseA.waitFor((e) => e.type === 'preferences.updated');
    expect(prefEvent.deviceId).toBe(DEVICE_B);
    expect(prefEvent.payload.preferences).toMatchObject({ readerTheme: 'night', fontSize: 23 });
    const currentPrefs = await client.request('/api/preferences');
    expect(currentPrefs.body.preferences.readerTheme).toBe('night');

    // Out-of-range values are clamped and unknown values ignored.
    const clampedPrefs = await client.request('/api/preferences', {
      method: 'PUT',
      body: { fontSize: 999, lineHeight: 0, readerTheme: 'neon', fontFamily: 'comic' },
    });
    expect(clampedPrefs.body.preferences.fontSize).toBe(34);
    expect(clampedPrefs.body.preferences.lineHeight).toBe(1.4);
    expect(clampedPrefs.body.preferences.readerTheme).toBe('night');
    expect(clampedPrefs.body.preferences.fontFamily).toBe('kai');
  });

  it('handles PDF progress, reading statistics, device registry and deletes', async () => {
    const pdf = fixtureByFormat('pdf');
    const upload = await client.upload(pdf, DEVICE_B);
    expect(upload.status).toBe(201);
    const pdfId = upload.body.book.id as string;
    sseA.events.length = 0;
    const p1 = await client.request(`/api/books/${pdfId}/progress`, {
      method: 'POST',
      device: DEVICE_B,
      body: { pageNumber: 1, pageCount: 2 },
    });
    expect(p1.body.book.progress).toBe(0.5);
    expect(p1.body.book.status).toBe('reading');
    expect(p1.body.book.pdfPageCount).toBe(2);
    const p2 = await client.request(`/api/books/${pdfId}/progress`, {
      method: 'POST',
      device: DEVICE_A,
      body: { pageNumber: 99, pageCount: 2 },
    });
    expect(p2.body.book.pdfPage).toBe(2);
    expect(p2.body.book.progress).toBe(1);
    expect(p2.body.book.status).toBe('finished');
    await sseA.waitFor((e) => e.type === 'progress.updated' && e.bookId === pdfId && e.deviceId === DEVICE_B);

    // Reading time is attributed to per-device days and exposed in stats.
    const today = new Date();
    const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const day = fmt(today);
    const earlier = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 2);
    const earlierDay = fmt(earlier);
    expect((await client.request('/api/reading-time', { method: 'POST', device: DEVICE_B, body: { bookId: pdfId, seconds: 180, day } })).status).toBe(200);
    expect((await client.request('/api/reading-time', { method: 'POST', device: DEVICE_B, body: { bookId: pdfId, seconds: 60, day: earlierDay } })).status).toBe(200);
    expect((await client.request('/api/reading-time', { method: 'POST', device: DEVICE_A, body: { bookId: pdfId, seconds: 30, day } })).status).toBe(200);
    expect((await client.request('/api/reading-time', { method: 'POST', body: { bookId: pdfId, seconds: -5, day } })).status).toBe(400);
    expect((await client.request('/api/reading-time', { method: 'POST', body: { bookId: '11111111-1111-4111-8111-111111111111', seconds: 10, day } })).status).toBe(404);
    const statsRes = await client.request(`/api/stats?from=${earlierDay}&to=${day}&today=${day}`);
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.stats).toMatchObject({
      totalBooks: 1,
      readingBooks: 0,
      finishedBooks: 1,
      readingSecondsToday: 210,
      readingSecondsTotal: 270,
      readingSecondsWeek: 270,
      activeDays: 2,
    });
    expect(statsRes.body.range).toEqual({ from: earlierDay, to: day, today: day });
    expect(statsRes.body.stats.formatCounts.pdf).toBe(1);
    const dailyMap = Object.fromEntries(statsRes.body.stats.daily.map((d: any) => [d.day, d.seconds]));
    expect(dailyMap[day]).toBe(210);
    expect(dailyMap[earlierDay]).toBe(60);

    const devices = await client.request('/api/devices', { device: DEVICE_A });
    expect(devices.status).toBe(200);
    const ids = devices.body.devices.map((d: any) => d.id);
    expect(ids).toContain(DEVICE_A);
    expect(ids).toContain(DEVICE_B);
    const current = devices.body.devices.find((d: any) => d.id === DEVICE_A);
    expect(current).toMatchObject({ isCurrent: true, name: 'Test Desktop' });
    expect((await client.request(`/api/devices/${DEVICE_A}`, { method: 'DELETE' })).status).toBe(400);
    expect((await client.request(`/api/devices/${DEVICE_B}`, { method: 'DELETE' })).status).toBe(200);
    const after = await client.request('/api/devices');
    expect(after.body.devices.some((d: any) => d.id === DEVICE_B)).toBe(false);

    // Deleting the PDF cascades chapters/progress records.
    const deleted = await client.request(`/api/books/${pdfId}`, { method: 'DELETE', device: DEVICE_B });
    expect(deleted.status).toBe(200);
    expect((await fetch(`${test.base}/api/books/${pdfId}/file`)).status).toBe(404);
    expect((await client.request(`/api/books/${pdfId}`)).status).toBe(404);
    // Historical reading time survives book deletion (aggregate remains meaningful).
    const statsAfter = await client.request(`/api/stats?from=${earlierDay}&to=${day}&today=${day}`);
    expect(statsAfter.body.stats.totalBooks).toBe(0);
    expect(statsAfter.body.stats.readingSecondsTotal).toBe(270);
  });

  it('replays persisted events when reconnecting with a Last-Event-ID', async () => {
    const upload = await client.upload(fixtureByFormat('txt'), DEVICE_B);
    const bookId = upload.body.book.id as string;
    await sseA.waitFor((e) => e.type === 'book.added' && e.bookId === bookId);
    const firstEventId = sseA.events[0].id;
    const controller = new AbortController();
    const replayRes = await fetch(`${test.base}/api/sync/stream`, {
      headers: { ...deviceHeaders(DEVICE_A), 'Last-Event-ID': String(firstEventId - 1) },
      signal: controller.signal,
    });
    expect(replayRes.headers.get('content-type')).toContain('text/event-stream');
    const replay = new SseCollector(replayRes, controller);
    const replayed = await replay.waitFor((e) => e.type === 'book.added' && e.bookId === bookId);
    expect(replayed.id).toBeGreaterThanOrEqual(firstEventId);
    replay.close();
  });

  it('replays more than 500 persisted events after a long disconnect', async () => {
    const startId = test.ctx.store.latestEventId();
    let lastId = startId;
    for (let index = 0; index < 520; index++) {
      lastId = test.ctx.store.recordEvent('progress.updated', null, null, { index }).id;
    }
    const controller = new AbortController();
    const res = await fetch(`${test.base}/api/sync/stream?since=${startId}`, {
      headers: deviceHeaders(DEVICE_A),
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    const replay = new SseCollector(res, controller);
    await replay.waitFor((event) => event.id === lastId, 8000);
    const started = Date.now();
    while (replay.events.filter((event) => event.id > startId).length < 520 && Date.now() - started < 3000) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const replayed = replay.events.filter((event) => event.id > startId);
    expect(replayed).toHaveLength(520);
    expect(replayed[0].id).toBe(startId + 1);
    expect(replayed[519].id).toBe(lastId);
    expect(replayed.every((event, index) => index === 0 || event.id > replayed[index - 1].id)).toBe(true);
    replay.close();
  });

  it('accepts beacon POST preferences and reports truncated full-book searches', async () => {
    const put = await client.request('/api/preferences', {
      method: 'PUT',
      device: DEVICE_A,
      body: { readerTheme: 'sepia', fontSize: 22 },
    });
    expect(put.status).toBe(200);
    expect(put.body.preferences).toMatchObject({ readerTheme: 'sepia', fontSize: 22 });

    const beacon = await fetch(`${test.base}/api/preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ readerTheme: 'night', fontSize: 20 }),
    });
    expect(beacon.status).toBe(200);
    const stored = await client.request('/api/preferences');
    expect(stored.body.preferences).toMatchObject({ readerTheme: 'night', fontSize: 20 });
    expect(stored.body.preferences.keepScreenAwake).toBe(true);

    const chapterCount = 230;
    const longText = Buffer.from(
      Array.from(
        { length: chapterCount },
        (_, index) => `第${index + 1}章 章节标题${index + 1}\n这是第${index + 1}章正文，远处的灯塔亮了。\n\n`,
      ).join(''),
      'utf8',
    );
    const upload = await client.upload({ buffer: longText, name: '长篇小说.txt', mime: 'text/plain' }, DEVICE_B);
    expect(upload.status).toBe(201);
    expect(upload.body.book.chapters).toHaveLength(chapterCount);
    const bookId = upload.body.book.id as string;

    const common = await client.request(`/api/books/${bookId}/search?q=${encodeURIComponent('灯塔')}`);
    expect(common.status).toBe(200);
    expect(common.body.results).toHaveLength(200);
    expect(common.body.truncated).toBe(true);
    expect(common.body.limit).toBe(200);
    expect(common.body.results[199].chapterIndex).toBe(199);

    const rare = await client.request(`/api/books/${bookId}/search?q=${encodeURIComponent('第230章')}`);
    expect(rare.status).toBe(200);
    expect(rare.body.truncated).toBe(false);
    expect(rare.body.results).toHaveLength(1);
    expect(rare.body.results[0].chapterIndex).toBe(229);
  });

  it('rejects missing uploads and oversized cover files', async () => {
    const emptyForm = new FormData();
    const noFile = await fetch(`${test.base}/api/books`, { method: 'POST', headers: deviceHeaders(DEVICE_A), body: emptyForm });
    expect(noFile.status).toBe(400);
    expect((await noFile.json()).error).toBe('NO_FILE');
    const upload = await client.upload(fixtureByFormat('txt'));
    const huge = Buffer.alloc(11 * 1024 * 1024, 0x89);
    const badCover = await client.uploadCover(upload.body.book.id, huge, 'huge.png', 'image/png');
    expect(badCover.status).toBe(413);
    expect(badCover.body.error).toBe('COVER_TOO_LARGE');
  });

  it('supports tags, batch actions, color highlights, notes export, hot backup, global FTS5 search, and OPDS', async () => {
    const upload = await client.upload({
      buffer: Buffer.from('第一章 极光港\n极光在海面尽头亮起，守塔人翻开了航海日志。\n\n第二章 归航\n晨雾散去，船队驶入温暖的港湾。\n', 'utf8'),
      name: '极光港日志.txt',
      mime: 'text/plain',
    });
    expect(upload.status).toBe(201);
    const bookId = upload.body.book.id as string;

    // Tags via PATCH and batch
    const tagged = await client.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      body: { tags: ['航海', '短篇'] },
    });
    expect(tagged.status).toBe(200);
    expect(tagged.body.book.tags).toEqual(['航海', '短篇']);

    const batchTag = await client.request('/api/books/batch', {
      method: 'POST',
      body: { ids: [bookId], action: 'addTag', tag: '精选' },
    });
    expect(batchTag.status).toBe(200);
    expect(batchTag.body.updated[0].tags).toContain('精选');

    // Pure highlight (empty content, non-empty quote + color)
    const hl = await client.request(`/api/books/${bookId}/notes`, {
      method: 'POST',
      body: {
        chapterIndex: 0,
        fraction: 0.1,
        pageNumber: 0,
        chapterTitle: '第一章 极光港',
        quote: '极光在海面尽头亮起',
        content: '',
        color: 'sky',
      },
    });
    expect(hl.status).toBe(201);
    expect(hl.body.note.color).toBe('sky');
    expect(hl.body.note.content).toBe('');

    // Notes export (Markdown & JSON)
    const mdRes = await fetch(`${test.base}/api/notes/export?format=md&bookId=${bookId}`);
    expect(mdRes.status).toBe(200);
    const mdText = await mdRes.text();
    expect(mdText).toContain('极光港日志');
    expect(mdText).toContain('极光在海面尽头亮起');

    const jsonRes = await fetch(`${test.base}/api/notes/export?format=json&bookId=${bookId}`);
    expect(jsonRes.status).toBe(200);
    const jsonBody = (await jsonRes.json()) as { notes: unknown[] };
    expect(jsonBody.notes.length).toBeGreaterThanOrEqual(1);

    // Hot SQLite backup
    const backupRes = await fetch(`${test.base}/api/backup/db`);
    expect(backupRes.status).toBe(200);
    const backupBuf = Buffer.from(await backupRes.arrayBuffer());
    expect(backupBuf.subarray(0, 15).toString('utf8')).toBe('SQLite format 3');

    // Global FTS5 search
    const globalSearch = await client.request(`/api/search?q=${encodeURIComponent('航海日志')}`);
    expect(globalSearch.status).toBe(200);
    expect(globalSearch.body.results.some((r: { bookId: string }) => r.bookId === bookId)).toBe(true);

    // OPDS 1.2 feeds
    const opdsRoot = await fetch(`${test.base}/opds`);
    expect(opdsRoot.status).toBe(200);
    expect(await opdsRoot.text()).toContain('urn:goread:opds:root');

    const opdsAll = await fetch(`${test.base}/opds/all`);
    expect(opdsAll.status).toBe(200);
    const opdsAllXml = await opdsAll.text();
    expect(opdsAllXml).toContain('极光港日志');
    expect(opdsAllXml).toContain(`/api/books/${bookId}/file`);

    // Batch delete cleanup
    const batchDel = await client.request('/api/books/batch', {
      method: 'POST',
      body: { ids: [bookId], action: 'delete' },
    });
    expect(batchDel.status).toBe(200);
    expect(batchDel.body.deletedIds).toEqual([bookId]);
  });
});
