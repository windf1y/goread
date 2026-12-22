import path from 'node:path';
import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { fixtureFiles, footnoteEpubFixture } from '../fixtures';
import {
  apiBookmarks,
  apiNotes,
  expectNoHorizontalOverflow,
  fixtureByFormat,
  getBook,
  resetE2eState,
  seedHeaders,
  uploadFilesViaUi,
  uploadViaApi,
} from './helpers';

const portraitCover = path.resolve('tests/fixtures/assets/cover.png');

test.describe('灯下 GoRead · desktop browser', () => {
  test.beforeAll(() => {
    fs.mkdirSync('artifacts/e2e', { recursive: true });
  });

  test.beforeEach(async ({ request }) => {
    await resetE2eState(request);
  });

  test('上传多种格式、搜索筛选、编辑与删除书籍', async ({ page, request }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '我的书架' })).toBeVisible();
    await expect(page.getByRole('button', { name: /上传第一本书/ })).toBeVisible();
    await page.screenshot({ path: 'artifacts/e2e/01-empty-library.png', fullPage: true });

    await page.getByRole('button', { name: /上传第一本书/ }).click();
    const modal = page.locator('.upload-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('上传书籍');
    await uploadFilesViaUi(page, fixtureFiles);
    await expect(modal.locator('.upload-item-success')).toHaveCount(fixtureFiles.length, { timeout: 60_000 });
    await page.screenshot({ path: 'artifacts/e2e/02-upload-complete.png' });
    await modal.getByRole('button', { name: '完成', exact: true }).click();
    await expect(modal).toBeHidden();

    // All eight seeded formats land in the library and are visible via grid.
    await expect(page.locator('.book-card')).toHaveCount(fixtureFiles.length);
    for (const title of ['雾港来信', '雾港手记', '潮汐邮局', '海边的旧网页', '山茶文具店随笔', 'The Lantern Keeper', '远山']) {
      await expect(page.locator('.book-grid')).toContainText(title);
    }
    await expect(page.locator('.book-grid')).toContainText("Alice's Adventures in Wonderland");
    await expect(page.locator('.hero-card')).toBeVisible();
    await expect(page.locator('.hero-title')).toContainText("Alice's Adventures in Wonderland");
    // Generated covers must not break long English words in the middle.
    const aliceTitleBox = await page
      .locator('.book-card', { hasText: "Alice's Adventures in Wonderland" })
      .locator('.cover-title')
      .evaluate((element) => ({ cls: element.className, lines: element.getClientRects().length }));
    expect(aliceTitleBox.cls).toContain('is-xlong');
    await page.screenshot({ path: 'artifacts/e2e/03-library-all-formats.png', fullPage: true });

    // Search + status + format filters + reset.
    const search = page.getByLabel('搜索书架');
    await search.fill('雾港');
    await expect(page.locator('.book-card')).toHaveCount(2);
    await expect(page.locator('.book-grid')).toContainText('雾港手记');
    await expect(page.locator('.book-grid')).toContainText('雾港来信');
    await search.fill('');

    await page.getByRole('tab', { name: /已读完/ }).click();
    await expect(page.locator('.book-card')).toHaveCount(0);
    await expect(page.getByText('没有找到符合条件的书')).toBeVisible();
    await page.getByRole('button', { name: '清除筛选' }).click();
    await expect(page.locator('.book-card')).toHaveCount(fixtureFiles.length);

    await page.locator('.shelf-tools select').first().selectOption('epub');
    await expect(page.locator('.book-card')).toHaveCount(1);
    await expect(page.locator('.book-grid')).toContainText('雾港手记');
    await page.locator('.shelf-tools select').first().selectOption('all');

    await page.locator('.shelf-tools select').nth(1).selectOption('added');
    await expect(page.locator('.book-card').first()).toContainText("Alice's Adventures in Wonderland");
    await page.locator('.shelf-tools select').nth(1).selectOption('progress');
    await expect(page.locator('.book-card')).toHaveCount(fixtureFiles.length);
    await page.locator('.shelf-tools select').nth(1).selectOption('recent');

    // List view retains all books and quick-read buttons.
    await page.getByRole('button', { name: '列表视图' }).click();
    await expect(page.locator('.book-row')).toHaveCount(fixtureFiles.length);
    await expect(page.locator('.book-row').first()).toBeVisible();
    await page.getByRole('button', { name: '网格视图' }).click();
    await expect(page.locator('.book-card')).toHaveCount(fixtureFiles.length);

    // Detail page: metadata edit, cover replacement, persistence after returning.
    await page.locator('.book-card', { hasText: '雾港来信' }).click();
    await expect(page).toHaveURL(/\/book\//);
    await expect(page.locator('.detail-title')).toHaveText('雾港来信');
    await page.getByRole('button', { name: '编辑信息' }).click();
    const editDialog = page.getByRole('dialog', { name: '编辑书籍信息' });
    await expect(editDialog).toBeVisible();
    await editDialog.locator('.field').filter({ hasText: '作者' }).locator('input').fill('林见秋 修订');
    await editDialog.locator('select').selectOption('reading');
    await editDialog.locator('textarea').fill('雾港三部曲之一，讲述一封信跨越三十年的旅程。');
    await editDialog.getByRole('button', { name: '保存修改' }).click();
    await expect(editDialog).toBeHidden();
    await expect(page.locator('.detail-author')).toContainText('林见秋 修订');
    await expect(page.locator('.detail-badges .status-pill')).toContainText('在读');
    await expect(page.locator('.detail-description')).toContainText('雾港三部曲之一');

    await page.locator('.detail-cover-actions input[type="file"]').setInputFiles(portraitCover);
    await expect(page.locator('.detail-cover img')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.toast').filter({ hasText: '封面已更新' })).toBeVisible();

    await page.locator('.back-link').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('.book-card', { hasText: '雾港来信' }).locator('img')).toBeVisible();

    // Delete a book from its detail page and verify both UI and API.
    await page.locator('.book-card', { hasText: '山茶文具店随笔' }).click();
    await expect(page.locator('.detail-title')).toHaveText('山茶文具店随笔');
    await page.getByRole('button', { name: '删除这本书' }).click();
    const confirmDialog = page.getByRole('dialog', { name: '删除这本书？' });
    await expect(confirmDialog).toContainText('永久删除');
    await confirmDialog.getByRole('button', { name: '永久删除' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('.book-card')).toHaveCount(fixtureFiles.length - 1);
    await expect(page.locator('.book-grid')).not.toContainText('山茶文具店随笔');
    const booksRes = await request.get('/api/books');
    const books = (await booksRes.json()).books as any[];
    expect(books.some((b) => b.title === '山茶文具店随笔')).toBe(false);
    const edited = books.find((b) => b.title === '雾港来信');
    expect(edited.author).toBe('林见秋 修订');
    expect(edited.status).toBe('reading');
    expect(edited.hasCover).toBe(true);
  });

  test('TXT 阅读器：翻页、主题、滚动、目录、搜索、书签笔记与持久化', async ({ page, request }) => {
    const book = await uploadViaApi(request, fixtureByFormat('txt'));
    await page.goto(`/read/${book.id}`);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 雾从海上来');
    const pageMain = page.locator('.reader-page-status .reader-page-main');
    await expect(pageMain).toContainText('/');
    await expect(page.locator('.reader-save-badge')).toContainText('已同步');
    const firstPageText = (await pageMain.textContent()) ?? '';
    await page.screenshot({ path: 'artifacts/e2e/04-reader-paged-paper.png' });

    await page.keyboard.press('ArrowRight');
    await expect(pageMain).not.toHaveText(firstPageText);
    await page.waitForTimeout(420);
    await page.keyboard.press('ArrowLeft');
    await expect(pageMain).toHaveText(firstPageText);

    // Reader settings: night theme + vertical scroll, persisted on the server.
    await page.getByRole('button', { name: '阅读设置' }).click();
    const settings = page.locator('.settings-panel');
    await expect(settings).toBeVisible();
    await settings.getByRole('button', { name: /夜阑/ }).click();
    await expect(page.locator('.reader-root')).toHaveAttribute('data-reader-theme', 'night');
    await settings.getByRole('button', { name: '上下滚动' }).click();
    await expect(page.locator('.scroll-viewport')).toBeVisible();
    await expect(settings).toBeVisible();
    await page.screenshot({ path: 'artifacts/e2e/05-reader-night-settings.png' });
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();
    await page.waitForTimeout(360);

    // Scroll to the bottom: progress should reach 100% of the chapter and save.
    await page.locator('.scroll-viewport').evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      element.dispatchEvent(new Event('scroll'));
    });
    await expect(page.locator('.reader-scroll-status .reader-page-main')).toContainText('本章 100%');
    await expect.poll(async () => (await getBook(request, book.id)).currentFraction, { timeout: 6_000 }).toBeGreaterThan(0.95);

    // Notes drawer: add a bookmark, then write, edit and keep a note.
    await page.getByRole('button', { name: '书签与笔记' }).click();
    const drawer = page.locator('.reader-drawer');
    await expect(drawer.locator('.bookmarks-panel')).toBeVisible();
    await drawer.getByRole('button', { name: /添加书签/ }).click();
    await expect(drawer.locator('.bookmark-card')).toHaveCount(1);
    await drawer.locator('.panel-tab', { hasText: '笔记' }).click();
    const composer = drawer.locator('.note-composer');
    await composer.locator('textarea').fill('原来等待也可以是一种抵达。');
    await composer.getByRole('button', { name: '保存笔记' }).click();
    await expect(drawer.locator('.note-card-panel')).toContainText('原来等待也可以是一种抵达。');
    await page.waitForTimeout(300);
    await drawer.getByRole('button', { name: '编辑笔记' }).click();
    await drawer.locator('.panel-edit-form textarea').fill('原来等待也可以是一种抵达。灯塔一直在那里。');
    await drawer.getByRole('button', { name: '保存修改' }).click();
    await expect(drawer.locator('.note-card-panel')).toContainText('灯塔一直在那里');
    await page.screenshot({ path: 'artifacts/e2e/06-reader-notes-night.png' });
    await drawer.getByRole('button', { name: '关闭面板' }).click();
    await expect(drawer).toBeHidden();

    // TOC jump across chapters.
    await page.getByRole('button', { name: '目录' }).click();
    await expect(drawer.locator('.toc-item')).toHaveCount(5);
    await drawer.locator('.toc-item', { hasText: '第四章 未寄出的信' }).click();
    await expect(page.locator('.chapter-heading-title')).toHaveText('第四章 未寄出的信');
    await expect(drawer).toBeHidden();
    await expect.poll(async () => (await getBook(request, book.id)).currentChapter, { timeout: 6_000 }).toBe(3);

    // Full-text search and jump back to an earlier chapter.
    await page.getByRole('button', { name: '全书搜索' }).click();
    await expect(drawer.locator('.search-panel')).toBeVisible();
    await drawer.locator('.search-panel input[type="search"]').fill('灯塔');
    await expect(drawer.locator('.search-result-item').first()).toBeVisible();
    const resultCount = await drawer.locator('.search-result-item').count();
    expect(resultCount).toBeGreaterThanOrEqual(2);
    await expect(drawer.locator('.search-result-item').first().locator('mark').first()).toContainText('灯塔');
    await page.screenshot({ path: 'artifacts/e2e/07-reader-search.png' });
    await drawer.locator('.search-result-item').first().click();
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 雾从海上来');
    await expect(drawer).toBeHidden();

    // Data reached the server for other devices.
    const bookmarks = await apiBookmarks(request, book.id);
    expect(bookmarks).toHaveLength(1);
    expect(bookmarks[0].chapterIndex).toBe(0);
    const notes = await apiNotes(request, book.id);
    expect(notes).toHaveLength(1);
    expect(notes[0].content).toContain('灯塔一直在那里');

    // Back to detail: note counts visible; then global notes page and jump back.
    await page.getByRole('button', { name: '返回书籍详情' }).click();
    await expect(page.locator('.detail-title')).toHaveText('雾港来信');
    await expect(page.locator('.detail-section-counts')).toContainText('1 个书签');
    await expect(page.locator('.detail-section-counts')).toContainText('1 条笔记');
    await expect(page.locator('.detail-marginalia')).toContainText('原来等待也可以是一种抵达');

    await page.locator('.sidebar-link', { hasText: '书签与笔记' }).click();
    await expect(page).toHaveURL(/\/notes$/);
    await expect(page.locator('.note-card')).toHaveCount(2);
    await page.locator('.note-card').filter({ hasText: '灯塔一直在那里' }).getByRole('button', { name: /回到原文/ }).click();
    await expect(page).toHaveURL(/\/read\//);
    await expect(page.locator('.chapter-heading-title')).toBeVisible();
  });

  test('多端实时同步：另一台设备翻章后自动跟随，并把进度回传', async ({ browser, request }) => {
    const book = await uploadViaApi(request, fixtureByFormat('txt'));
    const baseURL = test.info().project.use.baseURL as string;
    const contextA = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
    const contextB = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    try {
      await pageA.goto(`/read/${book.id}`);
      await expect(pageA.locator('.chapter-heading-title')).toHaveText('第一章 雾从海上来');
      await expect(pageA.locator('.reader-save-badge')).toContainText('已同步');
      await pageB.goto(`/read/${book.id}`);
      await expect(pageB.locator('.chapter-heading-title')).toHaveText('第一章 雾从海上来');
      await expect(pageB.locator('.reader-save-badge')).toContainText('已同步');

      // Device B jumps to chapter 3. Device A must follow in real time.
      await pageB.getByRole('button', { name: '目录' }).click();
      await pageB.locator('.reader-drawer .toc-item', { hasText: '第三章 潮汐邮局' }).click();
      await expect(pageB.locator('.chapter-heading-title')).toHaveText('第三章 潮汐邮局');
      await expect(pageA.locator('.chapter-heading-title')).toHaveText('第三章 潮汐邮局', { timeout: 7_000 });
      await expect(pageA.locator('.toast').filter({ hasText: '已同步其他设备的进度' })).toBeVisible();
      await expect(pageA.locator('.reader-book-title')).toHaveText('雾港来信');
      await expect.poll(async () => (await getBook(request, book.id)).currentChapter).toBe(2);

      // Device A now jumps to chapter 5; B follows without reloading.
      await pageA.getByRole('button', { name: '目录' }).click();
      await pageA.locator('.reader-drawer .toc-item', { hasText: '第五章 雾散以后' }).click();
      await expect(pageA.locator('.chapter-heading-title')).toHaveText('第五章 雾散以后');
      await expect(pageB.locator('.chapter-heading-title')).toHaveText('第五章 雾散以后', { timeout: 7_000 });
      await expect(pageB.locator('.toast').filter({ hasText: '已同步其他设备的进度' })).toBeVisible();
      await expect.poll(async () => (await getBook(request, book.id)).currentChapter).toBe(4);
      const synced = await getBook(request, book.id);
      expect(synced.status).toBe('reading');
      expect(synced.progress).toBeGreaterThan(0.79);
      await pageA.screenshot({ path: 'artifacts/e2e/08-sync-followed.png' });
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });

  test('EPUB 分页模式：脚注内链跳到目标列对应的页，不产生滚动错位', async ({ page, request }) => {
    const book = await uploadViaApi(request, fixtureByFormat('epub'));
    await page.goto(`/read/${book.id}`);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 灯塔');
    const main = page.locator('.reader-page-status .reader-page-main');
    await expect(main).toHaveText(/^1 \/ \d+ 页/);
    const footnoteLink = page.locator('.paged-content a[href="#note-1"]');
    await expect(footnoteLink).toBeVisible();
    await footnoteLink.click();
    await expect.poll(async () => (await main.textContent()) ?? '').not.toMatch(/^1 \//);
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const note = document.querySelector('#note-1');
          const win = document.querySelector('.paged-window');
          if (!note || !win) return false;
          const n = note.getBoundingClientRect();
          const w = win.getBoundingClientRect();
          return n.left >= w.left - 4 && n.right <= w.right + 4 && n.top >= w.top - 4 && n.bottom <= w.bottom + 4;
        }),
      )
      .toBe(true);
    expect(await page.locator('.paged-window').evaluate((el) => el.scrollLeft)).toBe(0);
    // A subsequent page turn must still move exactly one column and continue saving.
    const pageBefore = (await main.textContent()) ?? '';
    await page.locator('.reader-footer .reader-page-arrow').last().click();
    await expect.poll(async () => (await main.textContent()) ?? '').not.toBe(pageBefore);
    await expect.poll(async () => {
      const fresh = await getBook(request, book.id);
      return fresh.currentChapter === 1 || fresh.currentFraction > 0.5;
    }).toBe(true);
  });

  test('进度保存串行：延迟的旧请求不会覆盖新翻页位置', async ({ page, request }) => {
    const book = await uploadViaApi(request, fixtureByFormat('txt'));
    await page.goto(`/read/${book.id}`);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 雾从海上来');
    const main = page.locator('.reader-page-status .reader-page-main');
    await expect(main).toHaveText(/^1 \/ 2 页/);
    await expect.poll(async () => Boolean((await getBook(request, book.id)).lastReadAt)).toBe(true);
    await page.waitForTimeout(250);

    let requestCount = 0;
    let releaseFirst: () => void = () => undefined;
    const firstStarted = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    await page.route(`**/api/books/${book.id}/progress`, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      requestCount++;
      if (requestCount === 1) {
        releaseFirst();
        await new Promise((resolve) => setTimeout(resolve, 1300));
      }
      await route.continue();
    });

    // Page 1 -> 2 queues progress (held in flight by the delayed route).
    await page.keyboard.press('ArrowRight');
    await expect(main).toHaveText(/^2 \/ 2 页/);
    await firstStarted;
    // While the page-2 request is still in flight, jump to chapter 2.
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.chapter-heading-title')).toHaveText('第二章 灯塔守夜人');
    await expect(main).toHaveText(/^1 \/ \d+ 页/);

    await expect.poll(() => requestCount, { timeout: 8_000 }).toBe(2);
    await expect
      .poll(async () => {
        const fresh = await getBook(request, book.id);
        return `${fresh.currentChapter}:${fresh.currentFraction}`;
      }, { timeout: 8_000 })
      .toBe('1:0');
    await expect(page.locator('.reader-save-badge')).toContainText('已同步');
    // It must stay at the newest location, not regress when the slow response settles.
    await page.waitForTimeout(450);
    const finalBook = await getBook(request, book.id);
    expect(finalBook.currentChapter).toBe(1);
    expect(finalBook.currentFraction).toBe(0);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第二章 灯塔守夜人');
    await page.unroute(`**/api/books/${book.id}/progress`);
  });

  test('PDF 阅读器：渲染、翻页、缩放、页码跳转、书签与同步进度', async ({ page, request }) => {
    const book = await uploadViaApi(request, fixtureByFormat('pdf'));
    await page.goto(`/read/${book.id}`);
    await expect(page.locator('.pdf-canvas')).toBeVisible({ timeout: 20_000 });
    const pageInput = page.locator('.pdf-page-input');
    await expect(pageInput).toHaveValue('1');
    await expect(page.locator('.pdf-footer')).toContainText('/ 2 页');
    // Wait until the page has rendered and fit-to-screen settled.
    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const canvas = document.querySelector('.pdf-canvas') as HTMLCanvasElement | null;
            if (!canvas || canvas.width < 100) return 0;
            const ctx = canvas.getContext('2d');
            if (!ctx) return 0;
            const data = ctx.getImageData(0, 0, Math.min(canvas.width, 500), Math.min(canvas.height, 700)).data;
            let nonWhite = 0;
            for (let index = 0; index < data.length; index += 4) {
              if (data[index] < 245 || data[index + 1] < 245 || data[index + 2] < 245) nonWhite++;
            }
            return nonWhite;
          }),
        { timeout: 20_000 },
      )
      .toBeGreaterThan(500);
    await expect.poll(async () => Number.parseInt((await page.locator('.pdf-zoom-value').textContent()) ?? '999', 10)).toBeLessThan(150);
    await page.screenshot({ path: 'artifacts/e2e/09-pdf-page1.png' });

    // Zoom in -> manual mode, then back to fit.
    const zoomBefore = (await page.locator('.pdf-zoom-value').textContent()) ?? '';
    await page.getByRole('button', { name: '放大' }).click();
    await expect(page.locator('.pdf-zoom-value')).not.toHaveText(zoomBefore);
    await page.locator('.pdf-fit-btn').click();
    await expect(page.locator('.pdf-fit-btn')).toHaveClass(/is-active/);

    // Next page -> page 2 -> finished.
    await page.locator('.pdf-page-step').last().click();
    await expect(pageInput).toHaveValue('2');
    await expect.poll(async () => (await getBook(request, book.id)).pdfPage, { timeout: 8_000 }).toBe(2);
    await expect.poll(async () => (await getBook(request, book.id)).status, { timeout: 5_000 }).toBe('finished');
    await page.screenshot({ path: 'artifacts/e2e/10-pdf-page2.png' });
    await page.locator('.pdf-page-step').first().click();
    await expect(pageInput).toHaveValue('1');

    // Direct page input jump and keyboard navigation.
    await pageInput.fill('2');
    await pageInput.press('Enter');
    await expect(pageInput).toHaveValue('2');
    await pageInput.blur();
    await page.keyboard.press('Home');
    await expect(pageInput).toHaveValue('1');
    await page.keyboard.press('ArrowRight');
    await expect(pageInput).toHaveValue('2');

    // Bookmark the current PDF page.
    await page.getByRole('button', { name: '书签与笔记' }).click();
    const drawer = page.locator('.reader-drawer');
    await expect(drawer.locator('.bookmarks-panel')).toBeVisible();
    await drawer.getByRole('button', { name: /添加书签/ }).click();
    await expect(drawer.locator('.bookmark-card')).toContainText('第 2 页');
    await page.screenshot({ path: 'artifacts/e2e/11-pdf-notes.png' });
    await expect.poll(async () => (await apiBookmarks(request, book.id)).length).toBe(1);
    await drawer.getByRole('button', { name: '关闭面板' }).click();
    await expect(drawer).toBeHidden();

    // Outline drawer gracefully handles PDFs without embedded bookmarks.
    await page.getByRole('button', { name: '文档目录' }).click();
    await expect(drawer.locator('.pdf-outline-empty')).toContainText('没有内嵌目录');
    await drawer.getByRole('button', { name: '关闭面板' }).click();
    await expect(drawer).toBeHidden();
  });

  test('PDF 文档加载期间收到的远端页码不会被初始保存覆盖', async ({ browser, request }) => {
    const book = await uploadViaApi(request, fixtureByFormat('pdf'));
    const baseURL = test.info().project.use.baseURL as string;
    const contextA = await browser.newContext({ baseURL, viewport: { width: 1440, height: 960 }, locale: 'zh-CN' });
    const contextB = await browser.newContext({ baseURL, viewport: { width: 1440, height: 960 }, locale: 'zh-CN' });
    try {
      const pageB = await contextB.newPage();
      let delayedFirstFile = false;
      await pageB.route(`**/api/books/${book.id}/file*`, async (route) => {
        if (route.request().method() === 'GET' && !delayedFirstFile) {
          delayedFirstFile = true;
          await new Promise((resolve) => setTimeout(resolve, 3200));
        }
        await route.continue();
      });
      await pageB.goto(`/read/${book.id}`);
      await expect(pageB.locator('.pdf-loading')).toBeVisible();
      await pageB.waitForTimeout(350);

      // Device A opens the same PDF and moves to page 2 while B is still loading.
      const pageA = await contextA.newPage();
      await pageA.goto(`/read/${book.id}`);
      await expect(pageA.locator('.pdf-canvas')).toBeVisible({ timeout: 20_000 });
      const inputA = pageA.locator('.pdf-page-input');
      await expect(inputA).toHaveValue('1');
      await pageA.locator('.pdf-page-step').last().click();
      await expect(inputA).toHaveValue('2');
      await expect.poll(async () => (await getBook(request, book.id)).pdfPage, { timeout: 8_000 }).toBe(2);

      // B loads and must adopt page 2 (and keep it after its initial save).
      await expect(pageB.locator('.pdf-canvas')).toBeVisible({ timeout: 20_000 });
      const inputB = pageB.locator('.pdf-page-input');
      await expect(inputB).toHaveValue('2');
      await expect(pageB.locator('.pdf-save-badge, .reader-save-badge')).toContainText('已同步');
      await pageB.waitForTimeout(900);
      const after = await getBook(request, book.id);
      expect(after.pdfPage).toBe(2);
      expect(after.status).toBe('finished');
      await expect(inputB).toHaveValue('2');
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });

  test('FB2、HTML、Markdown 与 MOBI 也能在阅读器中正常打开', async ({ page, request }) => {
    const fb2 = await uploadViaApi(request, fixtureByFormat('fb2'));
    const html = await uploadViaApi(request, fixtureByFormat('html'));
    const markdown = await uploadViaApi(request, fixtureByFormat('md'));
    const mobi = await uploadViaApi(request, fixtureByFormat('mobi'));

    await page.goto(`/read/${fb2.id}`);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第三章 潮汐邮局');
    await expect(page.locator('.chapter-body')).toContainText('他们沿着防波堤朝光亮走去');
    await expect(page.locator('.chapter-body em').first()).toContainText('灯亮着，人就不会走散');
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const image = document.querySelector('.chapter-body img') as HTMLImageElement | null;
          return image ? image.complete && image.naturalWidth > 0 : false;
        }),
      )
      .toBe(true);
    await page.getByRole('button', { name: '目录' }).click();
    await expect(page.locator('.reader-drawer .toc-item')).toHaveCount(2);
    await page.locator('.reader-drawer .toc-item').nth(1).click();
    await expect(page.locator('.chapter-heading-title')).toHaveText('第四章 未寄出的信');

    await page.goto(`/read/${html.id}`);
    await expect(page.locator('.chapter-heading-title')).toHaveText('海边的旧网页');
    await expect(page.locator('.chapter-body')).toContainText('凌晨四点');
    await expect(page.locator('.chapter-body')).not.toContainText('站点导航');
    await expect(page.locator('.chapter-body script')).toHaveCount(0);
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const image = document.querySelector('.chapter-body img') as HTMLImageElement | null;
          return image ? image.complete && image.naturalWidth > 0 : false;
        }),
      )
      .toBe(true);

    await page.goto(`/read/${markdown.id}`);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一封信');
    await expect(page.locator('.chapter-body blockquote')).toContainText('纸短情长');
    await page.getByRole('button', { name: '目录' }).click();
    await expect(page.locator('.reader-drawer .toc-item')).toHaveCount(3);
    await page.locator('.reader-drawer .toc-item').nth(1).click();
    await expect(page.locator('.chapter-heading-title')).toHaveText('第二封信');
    await expect(page.locator('.chapter-body ul li')).toHaveCount(3);

    await page.goto(`/read/${mobi.id}`);
    await expect(page.locator('.chapter-heading-title')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.chapter-body')).toContainText('Alice');
    await expect(page.locator('.reader-chapter-title i')).toHaveText(/\/\s*14/);
    await expect(page.locator('.chapter-body')).not.toContainText('<');
    await expect(page.locator('.chapter-body script')).toHaveCount(0);
  });

  test('排版偏好保存失败会提示并在后台重试，最终写入服务器', async ({ page, request }) => {
    const book = await uploadViaApi(request, fixtureByFormat('txt'));
    await page.goto(`/read/${book.id}`);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 雾从海上来');
    await expect.poll(async () => Boolean((await getBook(request, book.id)).lastReadAt)).toBe(true);
    let putCount = 0;
    await page.route('**/api/preferences', async (route) => {
      if (route.request().method() !== 'PUT') {
        await route.continue();
        return;
      }
      putCount++;
      if (putCount === 1) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'INTERNAL_ERROR', message: '模拟保存失败' }),
        });
      } else {
        await route.continue();
      }
    });
    await page.getByRole('button', { name: '阅读设置' }).click();
    const settings = page.locator('.settings-panel');
    await expect(settings).toBeVisible();
    await settings.getByRole('button', { name: /夜阑/ }).click();
    await expect(page.locator('.reader-root')).toHaveAttribute('data-reader-theme', 'night');
    await expect(settings.locator('.settings-sync')).toContainText('同步失败');
    await expect(settings.locator('.settings-sync')).toContainText('已同步到其他设备', { timeout: 8_000 });
    expect(putCount).toBeGreaterThanOrEqual(2);
    const serverPrefs = await request.get('/api/preferences', { headers: seedHeaders() });
    expect((await serverPrefs.json()).preferences.readerTheme).toBe('night');
    await page.unroute('**/api/preferences');
  });

  test('全局书签笔记页、搜索删除与阅读足迹/设备管理', async ({ page, request }) => {
    const book = await uploadViaApi(request, fixtureByFormat('txt'));
    const markRes = await request.post(`/api/books/${book.id}/bookmarks`, {
      headers: seedHeaders(),
      data: { chapterIndex: 1, fraction: 0.4, title: '第二章 灯塔守夜人', excerpt: '盒子盖上也刻着雾港两个字。' },
    });
    expect(markRes.status()).toBe(201);
    const noteRes = await request.post(`/api/books/${book.id}/notes`, {
      headers: seedHeaders(),
      data: {
        chapterIndex: 2,
        fraction: 0.3,
        chapterTitle: '第三章 潮汐邮局',
        quote: '这里的每一封信，都寄往尚未发生的昨晚。',
        content: '原来等待也可以是一种抵达。',
      },
    });
    expect(noteRes.status()).toBe(201);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
    const timeRes = await request.post('/api/reading-time', {
      headers: seedHeaders(),
      data: { bookId: book.id, seconds: 125, day: today },
    });
    expect(timeRes.ok()).toBeTruthy();

    await page.goto('/notes');
    await expect(page.getByRole('heading', { name: '书签与笔记' })).toBeVisible();
    await expect(page.locator('.note-card')).toHaveCount(2);
    await expect(page.locator('.note-card').filter({ hasText: '原来等待也可以是一种抵达' })).toBeVisible();
    await expect(page.locator('.note-card').filter({ hasText: '第二章 灯塔守夜人' })).toBeVisible();
    await page.screenshot({ path: 'artifacts/e2e/12-notes-page.png', fullPage: true });

    await page.locator('.notes-tab', { hasText: '笔记' }).click();
    await expect(page.locator('.note-card')).toHaveCount(1);
    await page.locator('.notes-tab', { hasText: '书签' }).click();
    await expect(page.locator('.note-card')).toHaveCount(1);
    await expect(page.locator('.note-card')).toContainText('第二章 灯塔守夜人');
    await page.locator('.notes-tab', { hasText: '全部' }).click();

    const noteSearch = page.getByLabel('搜索书签与笔记');
    await noteSearch.fill('抵达');
    await expect(page.locator('.note-card')).toHaveCount(1);
    await noteSearch.fill('没有这个关键词');
    await expect(page.locator('.note-card')).toHaveCount(0);
    await page.getByRole('button', { name: '清除筛选' }).click();
    await expect(page.locator('.note-card')).toHaveCount(2);

    // Two-step deletion of a note.
    const noteCard = page.locator('.note-card').filter({ hasText: '原来等待也可以是一种抵达' });
    await noteCard.getByRole('button', { name: '删除这条记录' }).click();
    await expect(noteCard.getByRole('button', { name: '删除', exact: true })).toBeVisible();
    await noteCard.getByRole('button', { name: '删除', exact: true }).click();
    await expect(page.locator('.note-card')).toHaveCount(1);
    await expect(page.locator('.notes-tab', { hasText: '笔记' })).toContainText('0');
    expect(await apiNotes(request, book.id)).toHaveLength(0);

    // Jump from bookmark back into the reader.
    await page.locator('.note-card').first().getByRole('button', { name: /回到原文/ }).click();
    await expect(page).toHaveURL(/\/read\//);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第二章 灯塔守夜人');
    await page.getByRole('button', { name: '返回书籍详情' }).click();
    await page.locator('.sidebar-link', { hasText: '阅读足迹' }).click();
    await expect(page.getByRole('heading', { name: '阅读足迹' })).toBeVisible();
    await expect(page.locator('.stats-card-grid .stat-card')).toHaveCount(4);
    await expect(page.locator('.weekly-bar-col')).toHaveCount(7);
    await expect(page.locator('.stats-chart-panel')).toContainText('最近七天阅读时长');
    await expect(page.locator('.stats-main-grid')).toContainText('TXT');
    await expect(page.locator('.devices-panel')).toContainText('E2E Seed Device');
    await expect(page.locator('.stats-panel-total b')).not.toHaveText('0 分钟');
    await page.screenshot({ path: 'artifacts/e2e/13-stats-page.png', fullPage: true });

    // Remove another device from the sync device list.
    const seedRow = page.locator('.device-row').filter({ hasText: 'E2E Seed Device' });
    await seedRow.locator('.device-remove-btn').click();
    await seedRow.getByRole('button', { name: '确认移除' }).click();
    await expect(seedRow).toHaveCount(0);
    await expect(page.locator('.toast').filter({ hasText: '已移除设备' })).toBeVisible();
  });

  test('PWA 清单、图标与离线页面可访问', async ({ page, request }) => {
    const manifestRes = await request.get('/manifest.webmanifest');
    expect(manifestRes.ok()).toBeTruthy();
    const manifest = await manifestRes.json();
    expect(manifest.name).toContain('灯下');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
    for (const icon of manifest.icons) {
      const res = await request.get(icon.src);
      expect(res.ok(), icon.src).toBeTruthy();
      expect(res.headers()['content-type']).toContain('image/png');
    }
    const swRes = await request.get('/sw.js');
    expect(swRes.ok()).toBeTruthy();
    expect(await swRes.text()).toContain('goread-shell');
    const offlineRes = await request.get('/offline.html');
    expect(offlineRes.ok()).toBeTruthy();
    expect(await offlineRes.text()).toContain('暂时离线');

    await page.goto('/');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#0d1015');
    const workers = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return [];
      const registration = await navigator.serviceWorker.ready;
      return registration ? ['ready'] : [];
    });
    expect(workers.length).toBeGreaterThan(0);
    await expectNoHorizontalOverflow(page);
  });

  test('EPUB 脚注：行内“注”图标不变成大图，跨章节脚注可跳转并返回原文', async ({ page, request }) => {
    const book = await uploadViaApi(request, footnoteEpubFixture);
    await page.goto(`/read/${book.id}`);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 行间注释');
    const firstParagraph = page.locator('.chapter-body p').first();
    const linkedMarker = firstParagraph.locator('a[data-goread-chapter="2"] img');
    await expect(linkedMarker).toBeVisible();
    await expect.poll(() => linkedMarker.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0)).toBe(true);
    const figureImage = page.locator('.chapter-body figure img');
    await expect
      .poll(() => figureImage.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0))
      .toBe(true);

    const geometry = await page.evaluate(() => {
      const p = document.querySelector('.chapter-body p')!;
      const img = p.querySelector('img.goread-inline-img') as HTMLImageElement;
      const figureImg = document.querySelector('.chapter-body figure img') as HTMLImageElement;
      const imgRect = img.getBoundingClientRect();
      const pRect = p.getBoundingClientRect();
      const figureRect = figureImg.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(p);
      const lineTops = new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top)));
      return {
        display: getComputedStyle(img).display,
        textAlign: getComputedStyle(p).textAlign,
        indent: parseFloat(getComputedStyle(p).textIndent),
        fontSize: parseFloat(getComputedStyle(p).fontSize),
        markerHeight: imgRect.height,
        markerWidth: imgRect.width,
        paragraphHeight: pRect.height,
        markerCenterY: imgRect.top + imgRect.height / 2,
        firstLineCenterY: Array.from(range.getClientRects()).filter((rect) => rect.width > 30)[0].top + Array.from(range.getClientRects()).filter((rect) => rect.width > 30)[0].height / 2,
        lineCount: lineTops.size,
        figureDisplay: getComputedStyle(figureImg).display,
        figureWidth: figureRect.width,
        figureHeight: figureRect.height,
      };
    });
    // The 128px publisher badge is scaled down to text size and placed inline
    // on the first line instead of becoming a full-width centered block.
    expect(geometry.display).toBe('inline-block');
    expect(geometry.markerHeight).toBeGreaterThan(geometry.fontSize * 0.9);
    expect(geometry.markerHeight).toBeLessThan(geometry.fontSize * 1.35);
    expect(geometry.markerWidth).toBeLessThan(geometry.fontSize * 2);
    expect(Math.abs(geometry.markerCenterY - geometry.firstLineCenterY)).toBeLessThan(geometry.fontSize * 0.6);
    expect(geometry.lineCount).toBeGreaterThanOrEqual(2);
    expect(geometry.lineCount).toBeLessThanOrEqual(6);
    expect(geometry.textAlign).toBe('justify');
    expect(geometry.indent).toBeGreaterThan(geometry.fontSize * 1.5);
    expect(geometry.paragraphHeight).toBeLessThan(geometry.fontSize * 4.5);
    // Normal illustrations keep their centered block presentation and caption.
    expect(geometry.figureDisplay).toBe('block');
    expect(geometry.figureWidth).toBeGreaterThan(200);
    expect(geometry.figureHeight).toBeGreaterThan(100);
    await expect(page.locator('.chapter-body figcaption')).toContainText('整段插图');
    // Unlinked inline marker in the middle of a sentence is also scaled inline.
    await expect(page.locator('.chapter-body p').nth(1).locator('img.goread-inline-img')).toBeVisible();
    await page.screenshot({ path: 'artifacts/e2e/26-epub-footnote-inline.png' });

    // Cross-document footnote: the icon links to the notes spine doc.
    await page.locator('a[data-goread-chapter="2"]').click();
    await expect(page.locator('.chapter-heading-title')).toHaveText('注释');
    await expect(page.locator('#fn1')).toContainText('理解乡镇企业兴起的重要线索');
    // Backlink returns to chapter 1 and lands on its referenced anchor.
    await page.locator('#fn1 a[data-goread-chapter="0"]').click();
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 行间注释');
    await expect
      .poll(() =>
        page.evaluate(() => {
          const target = document.querySelector('#ref1');
          const win = document.querySelector('.paged-window');
          if (!target || !win) return false;
          const t = target.getBoundingClientRect();
          const w = win.getBoundingClientRect();
          return t.left >= w.left - 4 && t.right <= w.right + 4 && t.top >= w.top - 4 && t.bottom <= w.bottom + 4;
        }),
      )
      .toBe(true);
    // A same-document footnote still jumps to its target column.
    await page.locator('a[href="#note-local"]').click();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const target = document.querySelector('#note-local');
          const win = document.querySelector('.paged-window');
          if (!target || !win) return false;
          const t = target.getBoundingClientRect();
          const w = win.getBoundingClientRect();
          return t.left >= w.left - 4 && t.right <= w.right + 4 && t.top >= w.top - 4 && t.bottom <= w.bottom + 4;
        }),
      )
      .toBe(true);
    await page.screenshot({ path: 'artifacts/e2e/27-epub-footnote-target.png' });
  });

  test('已入库的旧版 EPUB：即使章节仍是没有行内标记的旧 HTML，也不会把“注”显示成大图', async ({ page, request }) => {
    const book = await uploadViaApi(request, footnoteEpubFixture);
    // Simulate a chapter stored by the previous release (or an old cached
    // response): the server sends raw HTML without any goread-* decoration.
    await page.route(`**/api/books/${book.id}/chapters/0`, async (route) => {
      const response = await route.fetch();
      const payload = (await response.json()) as { chapter: { html: string } };
      const legacyHtml = payload.chapter.html
        .replace(/\sclass="[^"]*"/g, '')
        .replace(/\sdata-goread-[a-z-]+="[^"]*"/g, '');
      expect(legacyHtml).not.toContain('goread');
      await route.fulfill({
        response,
        json: { ...payload, chapter: { ...payload.chapter, html: legacyHtml } },
      });
    });

    await page.goto(`/read/${book.id}`);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 行间注释');
    const marker = page.locator('.chapter-body p').first().locator('img.goread-inline-img');
    await expect(marker).toBeVisible();
    await expect
      .poll(() => marker.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0))
      .toBe(true);

    const geometry = await marker.evaluate((el) => {
      const img = el as HTMLImageElement;
      const paragraph = img.closest('p')!;
      const rect = img.getBoundingClientRect();
      const pRect = paragraph.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const lines = Array.from(range.getClientRects()).filter((line) => line.width > 30);
      return {
        display: getComputedStyle(img).display,
        fontSize: parseFloat(getComputedStyle(paragraph).fontSize),
        width: rect.width,
        height: rect.height,
        centerY: rect.top + rect.height / 2,
        firstLineCenterY: lines[0].top + lines[0].height / 2,
        paragraphHeight: pRect.height,
      };
    });
    expect(geometry.display).toBe('inline-block');
    expect(geometry.height).toBeGreaterThan(geometry.fontSize * 0.9);
    expect(geometry.height).toBeLessThan(geometry.fontSize * 1.35);
    expect(geometry.width).toBeLessThan(geometry.fontSize * 2);
    expect(Math.abs(geometry.centerY - geometry.firstLineCenterY)).toBeLessThan(geometry.fontSize * 0.6);
    expect(geometry.paragraphHeight).toBeLessThan(geometry.fontSize * 4.5);
    await page.screenshot({ path: 'artifacts/e2e/28-legacy-epub-footnote.png' });
  });

  test('本地优先：进度即时落盘并离线恢复，图片与封面二次打开不再请求网络', async ({ page, request }) => {
    const book = await uploadViaApi(request, fixtureByFormat('txt'));
    const progressPattern = `**/api/books/${book.id}/progress`;
    let allowProgress = false;
    await page.route(progressPattern, async (route) => {
      if (route.request().method() !== 'POST' || allowProgress) {
        await route.continue();
        return;
      }
      await route.abort('failed');
    });
    await page.goto(`/read/${book.id}`);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 雾从海上来');
    const pageMain = page.locator('.reader-page-status .reader-page-main');
    await expect(pageMain).toHaveText(/^1 \/ 2 页/);
    await page.keyboard.press('ArrowRight');
    await expect(pageMain).toHaveText(/^2 \/ 2 页/);
    const progressKey = `goread.progress.v3.${book.id}`;
    const localAfterTurn = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), progressKey);
    // Written synchronously during the turn, even though every server save is failing.
    expect(localAfterTurn).toMatchObject({ chapterIndex: 0, fraction: 1, dirty: true });
    const serverWhileOffline = await getBook(request, book.id);
    expect(serverWhileOffline.currentFraction).toBeLessThan(0.5);

    // Reload without network progress saves: resumes at the exact local page.
    await page.reload();
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 雾从海上来');
    await expect(page.locator('.reader-page-status .reader-page-main')).toHaveText(/^2 \/ 2 页/);
    const localAfterReload = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), progressKey);
    expect(localAfterReload).toMatchObject({ chapterIndex: 0, fraction: 1, dirty: true });

    // Once the connection is back, the initial save flushes the local position
    // to the server and the record becomes clean. Progress is word-weighted.
    allowProgress = true;
    await page.reload();
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 雾从海上来');
    await expect(page.locator('.reader-page-status .reader-page-main')).toHaveText(/^2 \/ 2 页/);
    await expect.poll(async () => (await getBook(request, book.id)).currentFraction, { timeout: 8_000 }).toBeGreaterThan(0.95);
    const detail = await getBook(request, book.id);
    const weights = detail.chapters.map((chapter) => chapter.wordCount);
    const totalWeight = weights.reduce((sum, value) => sum + value, 0);
    expect(detail.progress).toBeCloseTo(weights[0] / totalWeight, 5);
    expect(detail.progress).not.toBeCloseTo(1 / weights.length, 2);
    await expect
      .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.dirty, progressKey), { timeout: 6_000 })
      .toBe(false);
    await expect(page.locator('.reader-page-sub')).toContainText('全书');
    // One decimal is shown so progress is not vague at the whole-percent level.
    await expect(page.locator('.reader-page-sub')).toContainText(`${Math.floor((weights[0] / totalWeight) * 1000) / 10}%`);
    await page.unroute(progressPattern);

    // ---------- Persistent illustration cache ----------
    const epub = await uploadViaApi(request, footnoteEpubFixture);
    await page.goto(`/read/${epub.id}`);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 行间注释');
    const cachedEntries = () =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const open = indexedDB.open('goread-media', 1);
            open.onerror = () => resolve(-1);
            open.onsuccess = () => {
              try {
                const db = open.result;
                const request = db.transaction('images', 'readonly').objectStore('images').getAllKeys();
                request.onsuccess = () => resolve(request.result.length);
                request.onerror = () => resolve(-1);
              } catch {
                resolve(-1);
              }
            };
          }),
      );
    await expect.poll(cachedEntries, { timeout: 8_000 }).toBeGreaterThanOrEqual(2);
    const assetRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes(`/api/assets/${epub.id}/`)) assetRequests.push(req.url());
    });
    await page.reload();
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 行间注释');
    await expect(page.locator('.chapter-body img[data-local-cache="hit"]')).toHaveCount(3);
    await expect
      .poll(() =>
        page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLImageElement>('.chapter-body img')).every(
            (img) => img.complete && img.naturalWidth > 0 && img.src.startsWith('blob:'),
          ),
        ),
      )
      .toBe(true);
    expect(assetRequests).toEqual([]);

    // ---------- Persistent cover cache ----------
    await page.goto('/');
    // Wait until the cover is painted and its blob stored locally.
    await expect
      .poll(() =>
        page.evaluate(async (bookId) => {
          const keys = await new Promise<string[]>((resolve) => {
            const open = indexedDB.open('goread-media', 1);
            open.onsuccess = () => {
              const req = open.result.transaction('images', 'readonly').objectStore('images').getAllKeys();
              req.onsuccess = () => resolve(req.result as string[]);
              req.onerror = () => resolve([]);
            };
          });
          return keys.some((key) => key.startsWith(`/api/books/${bookId}/cover`));
        }, epub.id),
      )
      .toBe(true);
    const coverRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes(`/api/books/${epub.id}/cover`)) coverRequests.push(req.url());
    });
    await page.reload();
    await expect(page.locator('.book-card').first()).toBeVisible();
    const epubCoverImage = page.locator(`img[data-cover-src*="/api/books/${epub.id}/cover"]`).first();
    await expect(epubCoverImage).toBeVisible();
    await expect
      .poll(() =>
        epubCoverImage.evaluate((node) => {
          const img = node as HTMLImageElement;
          return img.complete && img.naturalWidth > 0 && img.src.startsWith('blob:');
        }),
      )
      .toBe(true);
    expect(coverRequests).toEqual([]);
  });
});
