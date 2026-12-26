import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app';

const here = path.dirname(fileURLToPath(import.meta.url));
// In development `here` is <root>/server; in the built bundle it is
// <root>/dist/server. Find the directory containing package.json so both modes
// resolve `dist/client` and `data` against the real project root.
const projectRoot =
  [path.resolve(here, '..'), path.resolve(here, '..', '..')].find((candidate) =>
    fs.existsSync(path.join(candidate, 'package.json')),
  ) ?? path.resolve(here, '..');
const clientDir = process.env.CLIENT_DIR || path.join(projectRoot, 'dist', 'client');
const dataDir = process.env.DATA_DIR || path.join(projectRoot, 'data');
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '0.0.0.0';
// Access verification is enabled by default. GOREAD_AUTH=off is an explicit
// escape hatch for a trusted LAN or automated tests; it must never be an
// implicit default, otherwise the native app's verification/QR flow would have
// no gate to verify against.
const authEnabled = !['off', '0', 'false', 'disabled'].includes(
  String(process.env.GOREAD_AUTH ?? '').trim().toLowerCase(),
);

const context = createApp({
  dataDir,
  clientDir,
  maxUploadMb: process.env.MAX_UPLOAD_MB ? Number(process.env.MAX_UPLOAD_MB) : 100,
  auth: authEnabled,
  importDir: process.env.IMPORT_DIR || undefined,
});

// Let one-time chapter migrations finish before announcing the port as ready.
await context.ready;

const server = context.app.listen(port, host, () => {
  console.log(`\n  灯下 已启动`);
  console.log(`  ➜ 本机访问:   http://localhost:${port}`);
  console.log(`  ➜ 数据目录:   ${path.resolve(dataDir)}`);
  console.log(`  ➜ 局域网访问: http://<本机局域网 IP>:${port}\n`);
  if (authEnabled) {
    console.log('  ➜ 访问校验:   已开启（首次访问网页端需设置校验口令）\n');
  } else {
    console.log('  ➜ 访问校验:   已关闭（GOREAD_AUTH=off，仅建议在可信局域网使用）\n');
  }
});

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`\n[server] ${signal} received, shutting down…`);
  server.close(async () => {
    await context.close();
    process.exit(0);
  });
  // Force close idle keep-alive connections so shutdown is prompt.
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
