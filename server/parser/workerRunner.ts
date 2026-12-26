import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { parseBookFile, ParserError, type ParseInput } from './index';
import type { ParsedBook } from './types';

function resolveCompiledWorker(): string | null {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      path.join(here, 'parseWorker.js'),
      path.join(here, 'parser', 'parseWorker.js'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Offload heavy book parsing (large EPUB/MOBI/TXT) into a Node Worker Thread
 * in production builds so the main Express/SSE event loop stays responsive.
 * Falls back to in-process parsing in TypeScript dev/test runs.
 */
export async function parseBookAsync(input: ParseInput): Promise<ParsedBook> {
  const workerPath = resolveCompiledWorker();
  if (!workerPath) {
    return parseBookFile(input);
  }
  return new Promise<ParsedBook>((resolve, reject) => {
    const worker = new Worker(workerPath, {
      workerData: input,
      resourceLimits: { maxOldGenerationSizeMb: 320 },
    });
    let settled = false;
    worker.on('message', (msg: { ok: boolean; result?: ParsedBook; code?: string; message?: string; status?: number }) => {
      settled = true;
      if (msg.ok && msg.result) {
        // Buffers sent via structured clone may arrive as Uint8Array; normalize cover back to Buffer.
        if (msg.result.cover?.data && !Buffer.isBuffer(msg.result.cover.data)) {
          msg.result.cover.data = Buffer.from(msg.result.cover.data);
        }
        resolve(msg.result);
      } else {
        reject(new ParserError(msg.code || 'PARSE_FAILED', msg.message || '书籍解析失败。', msg.status || 422));
      }
    });
    worker.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    worker.on('exit', (code) => {
      if (!settled) {
        settled = true;
        reject(new ParserError('PARSE_WORKER_EXIT', `解析线程异常退出（code ${code}）。`, 500));
      }
    });
  });
}
