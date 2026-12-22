import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT || 8790);

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 75_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
  ],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: {
    command: 'npm run build && node scripts/e2e-server.mjs',
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      E2E_PORT: String(PORT),
      E2E_DATA_DIR: process.env.E2E_DATA_DIR || 'data/e2e',
      PW_CHANNEL: process.env.PW_CHANNEL || 'chrome',
    },
  },
  projects: [
    {
      name: 'desktop-chrome',
      use: {
        ...devices['Desktop Chrome'],
        channel: process.env.PW_CHANNEL || 'chrome',
        viewport: { width: 1440, height: 960 },
        launchOptions: { args: ['--disable-dev-shm-usage'] },
      },
    },
  ],
});
