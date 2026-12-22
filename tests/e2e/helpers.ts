import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { DEFAULT_PREFERENCES, type Book, type BookDetail, type Bookmark, type Note } from '../../shared/types';
import { fixtureByFormat, type FixtureFile } from '../fixtures';

export const SEED_DEVICE = 'e2e-seed-device-01';

export function seedHeaders(deviceId = SEED_DEVICE, name = 'E2E Seed Device'): Record<string, string> {
  return { 'X-Device-Id': deviceId, 'X-Device-Name': encodeURIComponent(name) };
}

export async function clearLibrary(request: APIRequestContext): Promise<void> {
  const res = await request.get('/api/books', { headers: seedHeaders() });
  expect(res.ok()).toBeTruthy();
  const { books } = (await res.json()) as { books: Book[] };
  for (const book of books) {
    const del = await request.delete(`/api/books/${book.id}`, { headers: seedHeaders() });
    expect(del.ok()).toBeTruthy();
  }
}

/** Every test gets a clean library and the default reading preferences. */
export async function resetE2eState(request: APIRequestContext): Promise<void> {
  await clearLibrary(request);
  const res = await request.put('/api/preferences', {
    headers: seedHeaders(),
    data: DEFAULT_PREFERENCES,
  });
  expect(res.ok()).toBeTruthy();
}

export async function uploadViaApi(
  request: APIRequestContext,
  fixture: FixtureFile,
  deviceId = SEED_DEVICE,
  name = 'E2E Seed Device',
): Promise<BookDetail> {
  const res = await request.post('/api/books', {
    headers: seedHeaders(deviceId, name),
    multipart: {
      file: {
        name: fixture.name,
        mimeType: fixture.mime,
        buffer: fixture.buffer,
      },
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const body = (await res.json()) as { book: BookDetail };
  return body.book;
}

export async function getBook(request: APIRequestContext, id: string): Promise<BookDetail> {
  const res = await request.get(`/api/books/${id}`, { headers: seedHeaders() });
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { book: BookDetail }).book;
}

export function fixturePayload(fixture: FixtureFile) {
  return { name: fixture.name, mimeType: fixture.mime, buffer: fixture.buffer };
}

export { fixtureByFormat };

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));
  expect(metrics.scrollWidth, `document overflows horizontally: ${JSON.stringify(metrics)}`).toBeLessThanOrEqual(
    metrics.innerWidth + 1,
  );
}

export async function uploadFilesViaUi(page: Page, files: FixtureFile[]): Promise<void> {
  const input = page.locator('.upload-modal input[type="file"]');
  await input.setInputFiles(files.map((file) => fixturePayload(file)));
}

export async function saveBookmarkViaUi(page: Page): Promise<void> {
  await page.getByRole('button', { name: '书签与笔记' }).click();
  await page.waitForSelector('.bookmarks-panel');
  await page.getByRole('button', { name: /添加书签/ }).click();
  await expect(page.locator('.bookmark-card')).toBeVisible();
}

export async function apiNotes(request: APIRequestContext, bookId: string): Promise<Note[]> {
  const res = await request.get(`/api/notes?bookId=${bookId}`, { headers: seedHeaders() });
  return ((await res.json()) as { notes: Note[] }).notes;
}

export async function apiBookmarks(request: APIRequestContext, bookId: string): Promise<Bookmark[]> {
  const res = await request.get(`/api/bookmarks?bookId=${bookId}`, { headers: seedHeaders() });
  return ((await res.json()) as { bookmarks: Bookmark[] }).bookmarks;
}
