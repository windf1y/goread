// Boots the production build against a clean, disposable data directory for Playwright.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.resolve(root, process.env.E2E_DATA_DIR || 'data/e2e');
fs.rmSync(dataDir, { recursive: true, force: true });

process.env.DATA_DIR = dataDir;
// Deliberately do not override CLIENT_DIR: the E2E suite must exercise the
// server's own default resolution of <project root>/dist/client.
process.env.PORT = process.env.E2E_PORT || '8790';
process.env.HOST = '127.0.0.1';
process.env.NODE_ENV = 'production';
process.env.MAX_UPLOAD_MB = '100';
// The existing desktop/mobile regression suite exercises the reader and expects
// the historical no-login mode. Auth-enabled onboarding and pairing get their
// own production-build browser test in tests/e2e/auth.spec.ts.
process.env.GOREAD_AUTH = 'off';

await import('../dist/server/index.js');
