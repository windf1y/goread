import { parentPort, workerData } from 'node:worker_threads';
import { parseBookFile, ParserError, type ParseInput } from './index';

async function run() {
  if (!parentPort) return;
  try {
    const result = await parseBookFile(workerData as ParseInput);
    parentPort.postMessage({ ok: true, result });
  } catch (error) {
    if (error instanceof ParserError) {
      parentPort.postMessage({
        ok: false,
        code: error.code,
        message: error.message,
        status: error.status,
      });
    } else {
      parentPort.postMessage({
        ok: false,
        code: 'PARSE_FAILED',
        message: error instanceof Error ? error.message : '书籍解析失败。',
        status: 422,
      });
    }
  }
}

void run();
