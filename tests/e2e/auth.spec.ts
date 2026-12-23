import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow } from './helpers';

const AUTH_PORT = Number(process.env.AUTH_E2E_PORT || 8791);
const AUTH_BASE = `http://127.0.0.1:${AUTH_PORT}`;
const PASSPHRASE = 'lighthouse-e2e-42';

test.describe.configure({ mode: 'serial' });

test.describe('访问校验与手机扫码配对（真实生产构建，默认开启校验）', () => {
  let authServer: ChildProcess | null = null;
  let dataDir = '';

  test.beforeAll(async () => {
    fs.mkdirSync('artifacts/e2e', { recursive: true });
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'goread-auth-e2e-'));
    authServer = spawn(process.execPath, ['dist/server/index.js'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(AUTH_PORT),
        HOST: '127.0.0.1',
        DATA_DIR: dataDir,
        NODE_ENV: 'production',
        GOREAD_AUTH: 'on',
      },
      stdio: 'ignore',
    });
    const deadline = Date.now() + 20_000;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${AUTH_BASE}/api/health`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {
        // server is still starting
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    if (!ready) throw new Error('auth-enabled E2E server did not become healthy');
  });

  test.afterAll(async () => {
    if (authServer && !authServer.killed) {
      authServer.kill();
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 2500);
        authServer!.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (dataDir) {
      try {
        fs.rmSync(dataDir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup on Windows after the child exits
      }
    }
  });

  test('首次设置口令，网页校验后可扫码配对，退出后旧会话失效', async ({ page, request, browser }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    // Before first-run setup, data APIs are closed even though the SPA shell loads.
    const beforeSetup = await request.get(`${AUTH_BASE}/api/books`);
    expect(beforeSetup.status()).toBe(401);
    expect((await beforeSetup.json()).error).toBe('SETUP_REQUIRED');

    await page.goto(AUTH_BASE);
    await expect(page.getByRole('heading', { name: '设置一个校验口令' })).toBeVisible();
    await expect(page.locator('input[autocomplete="username"]')).toHaveCount(0);
    await page.screenshot({ path: 'artifacts/e2e/30-auth-setup.png', fullPage: true });

    const newPasswordFields = page.locator('input[autocomplete="new-password"]');
    await newPasswordFields.nth(0).fill('short');
    await newPasswordFields.nth(1).fill('short');
    await page.getByRole('button', { name: '完成设置并进入' }).click();
    await expect(page.getByRole('alert').filter({ hasText: '至少需要 8 位' })).toBeVisible();

    await newPasswordFields.nth(0).fill(PASSPHRASE);
    await newPasswordFields.nth(1).fill(PASSPHRASE);
    await page.getByRole('button', { name: '完成设置并进入' }).click();
    await expect(page.getByRole('heading', { name: '我的书架' })).toBeVisible();
    await expect(page.locator('.sidebar-verification')).toContainText('访问校验已开启');

    // A separate browser context has no cookie and sees only the verification form.
    const anonymousContext = await browser.newContext();
    const anonymousPage = await anonymousContext.newPage();
    await anonymousPage.goto(AUTH_BASE);
    await expect(anonymousPage.getByRole('heading', { name: '回到你的书房' })).toBeVisible();
    await expect(anonymousPage.getByText('无需用户名')).toBeVisible();
    await expect(anonymousPage.locator('input[autocomplete="username"]')).toHaveCount(0);
    await anonymousContext.close();

    // Generate the one-time QR from the verified web session.
    await page.getByRole('button', { name: '手机校验（扫码配对）' }).first().click();
    const modal = page.locator('.pairing-modal');
    await expect(modal).toBeVisible();
    const code = (await modal.locator('.pairing-code').textContent()) ?? '';
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    await expect(modal.locator('.pairing-qr img')).toHaveAttribute('src', /^data:image\/png;base64,/);
    await expect(modal.getByText('这是本机地址，手机无法连接')).toBeVisible();
    const firstQrSrc = await modal.locator('.pairing-qr img').getAttribute('src');
    await modal.locator('#pairing-phone-origin').fill('http://192.168.1.50:8787');
    await expect(modal.locator('.pairing-qr img')).not.toHaveAttribute('src', firstQrSrc ?? '');
    await expect(modal.getByText('二维码会使用这个地址连接你的灯下服务器。')).toBeVisible();
    await page.screenshot({ path: 'artifacts/e2e/31-auth-pairing.png', fullPage: false });

    // Simulate the Android app redeeming the code: no cookie is sent, and the
    // response's raw token is used exactly as the app injects it into WebView.
    const claim = await request.post(`${AUTH_BASE}/api/auth/pair/claim`, {
      data: { code, deviceName: 'Playwright Pixel · 灯下 App' },
    });
    expect(claim.status(), await claim.text()).toBe(200);
    const claimBody = (await claim.json()) as { token: string; authEnabled: boolean };
    expect(claimBody.authEnabled).toBe(true);
    expect(claimBody.token).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    const appCookie = `goread_session=${claimBody.token}`;
    expect((await request.get(`${AUTH_BASE}/api/books`, { headers: { Cookie: appCookie } })).status()).toBe(200);
    expect((await request.get(`${AUTH_BASE}/api/books`)).status()).toBe(401);

    // The modal polls pairing status and confirms the phone automatically.
    await expect(modal.getByText('已连接', { exact: true })).toBeVisible({ timeout: 8000 });
    await expect(modal.getByText('Playwright Pixel · 灯下 App 已通过校验')).toBeVisible();
    await page.screenshot({ path: 'artifacts/e2e/32-auth-pairing-success.png', fullPage: false });
    await modal.getByRole('button', { name: '完成' }).click();
    await expect(modal).toBeHidden();

    // One-time: the same code cannot mint another session.
    const replay = await request.post(`${AUTH_BASE}/api/auth/pair/claim`, {
      data: { code, deviceName: 'Replay Phone' },
    });
    expect(replay.status()).toBe(410);
    expect((await replay.json()).error).toBe('PAIR_CODE_USED');

    // Reload keeps the web session; ending verification revokes it and clears
    // all locally cached reading content.
    await page.reload();
    await expect(page.getByRole('heading', { name: '我的书架' })).toBeVisible();
    await page.getByRole('button', { name: '退出校验' }).first().click();
    await expect(page.getByRole('heading', { name: '回到你的书房' })).toBeVisible();
    expect(await page.evaluate(async () => (await fetch('/api/books')).status)).toBe(401);
    expect(
      await page.evaluate(() => ({
        books: localStorage.getItem('goread.books.cache.v2'),
        auth: localStorage.getItem('goread.auth.cache.v1'),
        device: localStorage.getItem('goread.device.id.v1'),
      })),
    ).toEqual({ books: null, auth: null, device: expect.any(String) });

    await page.locator('input[autocomplete="current-password"]').fill('definitely-wrong');
    await page.getByRole('button', { name: '校验并进入' }).click();
    await expect(page.getByRole('alert').filter({ hasText: '校验口令不正确' })).toBeVisible();
    await page.screenshot({ path: 'artifacts/e2e/33-auth-verify.png', fullPage: true });
    await page.locator('input[autocomplete="current-password"]').fill(PASSPHRASE);
    await page.getByRole('button', { name: '校验并进入' }).click();
    await expect(page.getByRole('heading', { name: '我的书架' })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('手机视口可完成口令校验，扫码配对弹窗不横向溢出，访问校验面板可用', async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'zh-CN',
    });
    const page = await context.newPage();
    await page.goto(AUTH_BASE);
    await expect(page.getByRole('heading', { name: '回到你的书房' })).toBeVisible();
    await expect(page.locator('.auth-shell')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: 'artifacts/e2e/34-auth-verify-mobile.png', fullPage: true });

    await page.locator('input[autocomplete="current-password"]').fill(PASSPHRASE);
    await page.getByRole('button', { name: '校验并进入' }).click();
    await expect(page.getByRole('heading', { name: '我的书架' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.goto(`${AUTH_BASE}/stats`);
    const panel = page.locator('.account-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('已通过校验');
    await expect(panel).toContainText('无需用户名或注册');
    await panel.getByRole('button', { name: '用手机扫码校验' }).click();
    const modal = page.locator('.pairing-modal');
    await expect(modal.locator('.pairing-code')).toBeVisible();
    await expect(modal.locator('.pairing-qr img')).toBeVisible();
    await page.waitForTimeout(300);
    const box = await modal.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(391);
    await page.screenshot({ path: 'artifacts/e2e/35-auth-pairing-mobile.png', fullPage: false });
    await modal.getByRole('button', { name: '完成' }).click();
    await context.close();
  });
});
