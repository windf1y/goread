import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  expectNoHorizontalOverflow,
  fixtureByFormat,
  getBook,
  resetE2eState,
  uploadViaApi,
} from './helpers';

// Approximates a modern Huawei/EMUI phone in the browser.
test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});

test.describe('墨读 GoRead · Huawei phone viewport', () => {
  test.beforeAll(() => {
    fs.mkdirSync('artifacts/e2e', { recursive: true });
  });

  test.beforeEach(async ({ request }) => {
    await resetE2eState(request);
  });

  test('手机端上传、书架、阅读、设置面板与书签笔记均可用且无横向溢出', async ({ page, request }) => {
    const txt = await uploadViaApi(request, fixtureByFormat('txt'));
    const epub = await uploadViaApi(request, fixtureByFormat('epub'));
    await page.goto('/');
    await expect(page.locator('.book-card')).toHaveCount(2);
    await expect(page.locator('.mobile-topbar')).toBeVisible();
    await expect(page.locator('.mobile-nav')).toBeVisible();
    await expect(page.locator('.sidebar')).toBeHidden();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: 'artifacts/e2e/20-mobile-library.png', fullPage: true });

    // Upload another book from the phone UI inside a bottom sheet.
    await page.locator('.upload-cta').click();
    const modal = page.locator('.upload-modal');
    await expect(modal).toBeVisible();
    const modalBox = await modal.boundingBox();
    expect(modalBox).not.toBeNull();
    expect(modalBox!.x).toBeGreaterThanOrEqual(-1);
    expect(modalBox!.x + modalBox!.width).toBeLessThanOrEqual(391);
    const markdown = fixtureByFormat('md');
    await modal
      .locator('input[type="file"]')
      .setInputFiles({ name: markdown.name, mimeType: markdown.mime, buffer: markdown.buffer });
    await expect(modal.locator('.upload-item-success')).toHaveCount(1, { timeout: 30_000 });
    await modal.getByRole('button', { name: '完成', exact: true }).click();
    await expect(modal).toBeHidden();
    await expect(page.locator('.book-card')).toHaveCount(3);
    await expect(page.locator('.book-grid')).toContainText('山茶文具店随笔');
    await expectNoHorizontalOverflow(page);

    // Detail and reader entry.
    await page.locator('.book-card', { hasText: '雾港来信' }).click();
    await expect(page.locator('.detail-title')).toHaveText('雾港来信');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: 'artifacts/e2e/21-mobile-detail.png', fullPage: true });
    await page.locator('.detail-read-btn').click();
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 雾从海上来');
    const mainStatus = page.locator('.reader-page-status .reader-page-main');
    const initialPage = (await mainStatus.textContent()) ?? '';
    expect(initialPage).toMatch(/\d+ \/ \d+ 页/);
    await expect(page.locator('.reader-save-badge')).toContainText('已同步');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: 'artifacts/e2e/22-mobile-reader.png' });

    // Turn a page with the thumb-friendly footer arrow.
    await page.locator('.reader-footer .reader-page-arrow').last().click();
    await expect
      .poll(async () => (await mainStatus.textContent()) ?? '', { timeout: 5_000 })
      .not.toBe(initialPage);
    await expect
      .poll(async () => {
        const b = await getBook(request, txt.id);
        return b.progress;
      })
      .toBeGreaterThan(0);

    // Settings bottom sheet spans the viewport and applies the theme.
    await page.getByRole('button', { name: '阅读设置' }).click();
    const settings = page.locator('.settings-panel');
    await expect(settings).toBeVisible();
    // Let the bottom-sheet slide-in animation settle before measuring its final bounds.
    await page.waitForTimeout(420);
    const settingsBox = await settings.boundingBox();
    expect(settingsBox).not.toBeNull();
    expect(settingsBox!.x).toBeGreaterThanOrEqual(-1);
    expect(settingsBox!.width).toBeLessThanOrEqual(391);
    expect(settingsBox!.y + settingsBox!.height).toBeLessThanOrEqual(845);
    await page.screenshot({ path: 'artifacts/e2e/23-mobile-settings.png' });
    await settings.getByRole('button', { name: /羊皮/ }).click();
    await expect(page.locator('.reader-root')).toHaveAttribute('data-reader-theme', 'sepia');
    await settings.locator('.settings-panel-head .reader-icon-btn').click();
    await expect(settings).toBeHidden();

    // Notes drawer fits the phone and supports bookmarking + note-taking.
    await page.getByRole('button', { name: '书签与笔记' }).click();
    const drawer = page.locator('.reader-drawer');
    await expect(drawer.locator('.bookmarks-panel')).toBeVisible();
    // Wait for the slide-in animation to finish before asserting final geometry.
    await page.waitForTimeout(420);
    const drawerBox = await drawer.boundingBox();
    expect(drawerBox).not.toBeNull();
    expect(drawerBox!.x).toBeGreaterThanOrEqual(-1);
    expect(drawerBox!.width).toBeLessThanOrEqual(368);
    await drawer.getByRole('button', { name: /添加书签/ }).click();
    await expect(drawer.locator('.bookmark-card')).toHaveCount(1);
    await drawer.locator('.panel-tab', { hasText: '笔记' }).click();
    await drawer.locator('.note-composer textarea').fill('在手机上记下的第一段想法。');
    await drawer.getByRole('button', { name: '保存笔记' }).click();
    await expect(drawer.locator('.note-card-panel')).toContainText('在手机上记下的第一段想法');
    await page.screenshot({ path: 'artifacts/e2e/24-mobile-notes.png' });
    await drawer.getByRole('button', { name: '关闭面板' }).click();
    await expect(drawer).toBeHidden();

    // Return via the header button; no broken navigation on mobile.
    await page.getByRole('button', { name: '返回书籍详情' }).click();
    await expect(page.locator('.detail-title')).toHaveText('雾港来信');
    await expect(page.locator('.detail-badges .status-pill')).toContainText('在读');
    await expectNoHorizontalOverflow(page);

    // EPUB is also readable on mobile with an illustration.
    await page.goto(`/read/${epub.id}`);
    await expect(page.locator('.chapter-heading-title')).toHaveText('第一章 灯塔');
    await expectNoHorizontalOverflow(page);
    const imageLoaded = await page.evaluate(async () => {
      const img = document.querySelector('.chapter-body img') as HTMLImageElement | null;
      if (!img) return false;
      if (!img.complete) await new Promise((resolve) => img.addEventListener('load', resolve, { once: true }));
      return img.complete && img.naturalWidth > 0;
    });
    expect(imageLoaded).toBe(true);
    await page.screenshot({ path: 'artifacts/e2e/25-mobile-epub.png' });
  });
});
