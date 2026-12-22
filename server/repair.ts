import fs from 'node:fs';
import path from 'node:path';
import type { Store } from './db';
import { EPUB_CONTENT_REVISION } from './parser/epub';
import { parseBookFile } from './parser/index';

type RepairLogger = Pick<Console, 'info' | 'warn'>;

function removeQuietly(target: string): void {
  try {
    fs.rmSync(target, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup; the next startup retries any unfinished repair.
  }
}

/**
 * EPUB fixes are parser-side, but existing books keep their chapter HTML in
 * SQLite. Reparse those books once from the original upload stored under
 * `files/`, atomically swap extracted images and update only chapter bodies.
 * Metadata edits, progress, bookmarks and notes are left untouched.
 */
export async function repairLegacyEpubChapters(
  store: Store,
  logger?: RepairLogger,
): Promise<number> {
  const rows = store.listBooksForEpubUpgrade(EPUB_CONTENT_REVISION);
  if (!rows.length) return 0;
  logger?.info(`[repair] 正在更新 ${rows.length} 本旧版 EPUB 的章节排版…`);
  let repaired = 0;

  for (const row of rows) {
    const source = path.join(store.filesDir, path.basename(row.file_path));
    if (!fs.existsSync(source)) {
      logger?.warn(`[repair] 找不到《${row.title}》的原文件，暂时保留旧章节。`);
      continue;
    }

    const nonce = `${process.pid}-${Date.now()}-${repaired}`;
    // Hidden inside the existing data directories, so a crash never exposes a
    // half-written asset tree as a valid book.
    const stagingAssets = path.join(store.tmpDir, `epub-upgrade-${row.id}-${nonce}`);
    const backupAssets = path.join(store.assetsDir, `.${row.id}.upgrade-backup-${nonce}`);
    const targetAssets = path.join(store.assetsDir, row.id);
    let movedOld = false;
    let installedNew = false;
    let updated = false;

    try {
      const parsed = await parseBookFile({
        tmpPath: source,
        format: 'epub',
        originalName: row.original_name,
        bookId: row.id,
        assetsDir: stagingAssets,
      });

      fs.mkdirSync(store.assetsDir, { recursive: true });
      if (fs.existsSync(targetAssets)) {
        fs.renameSync(targetAssets, backupAssets);
        movedOld = true;
      }
      if (fs.existsSync(stagingAssets)) {
        fs.renameSync(stagingAssets, targetAssets);
        installedNew = true;
      }
      if (!store.replaceBookChapters(row.id, parsed.chapters, EPUB_CONTENT_REVISION)) {
        throw new Error('Book was removed during repair');
      }
      updated = true;
      repaired++;
    } catch (error) {
      if (installedNew) removeQuietly(targetAssets);
      if (movedOld && !fs.existsSync(targetAssets)) {
        try {
          fs.renameSync(backupAssets, targetAssets);
          movedOld = false;
        } catch {
          // Keep the backup path untouched for manual recovery.
        }
      }
      const message = error instanceof Error ? error.message : String(error);
      logger?.warn(`[repair] 《${row.title}》更新失败，稍后重试：${message}`);
    } finally {
      if (fs.existsSync(stagingAssets)) removeQuietly(stagingAssets);
      if (updated && movedOld) removeQuietly(backupAssets);
    }
  }

  if (repaired) logger?.info(`[repair] 已完成 ${repaired} 本 EPUB 的排版更新。`);
  return repaired;
}
