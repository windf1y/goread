// Boots the production build against a clean, disposable data directory for Playwright.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.resolve(root, process.env.E2E_DATA_DIR || 'data/e2e');
fs.rmSync(dataDir, { recursive: true, force: true });

process.env.DATA_DIR = dataDir;
process.env.CLIENT_DIR = path.join(root, 'dist', 'client');
process.env.PORT = process.env.E2E_PORT || '8790';
process.env.HOST = '127.0.0.1';
process.env.NODE_ENV = 'production';
process.env.MAX_UPLOAD_MB = '100';

await import('../dist/server/index.js');
