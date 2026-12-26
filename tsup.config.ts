import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['server/index.ts', 'server/parser/parseWorker.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist/server',
  clean: true,
  sourcemap: true,
  splitting: false,
  // Keep `node:` prefixes intact: Node 24's built-in SQLite module is only
  // resolvable as `node:sqlite` (tsup strips the prefix by default).
  removeNodeProtocol: false,
});
