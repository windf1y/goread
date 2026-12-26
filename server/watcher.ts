import fs from 'node:fs';
import path from 'node:path';
import { formatFromFilename } from './parser/utils';

export interface ImportWatcherOptions {
  importDir: string;
  intervalMs?: number;
  quiet?: boolean;
  onImportFile: (filePath: string, originalName: string) => Promise<'imported' | 'duplicate'>;
}

/**
 * Lightweight polling watch-folder importer (zero external dependencies).
 * Drop supported ebook files into IMPORT_DIR and they are automatically
 * parsed, deduplicated, and moved into IMPORT_DIR/imported (or failed/).
 */
export class ImportWatcher {
  private readonly dir: string;
  private readonly importedDir: string;
  private readonly failedDir: string;
  private readonly intervalMs: number;
  private readonly quiet: boolean;
  private readonly onImportFile: ImportWatcherOptions['onImportFile'];
  private timer: ReturnType<typeof setInterval> | null = null;
  private scanning = false;
  private seenSizes = new Map<string, number>();

  constructor(options: ImportWatcherOptions) {
    this.dir = path.resolve(options.importDir);
    this.importedDir = path.join(this.dir, 'imported');
    this.failedDir = path.join(this.dir, 'failed');
    this.intervalMs = options.intervalMs ?? 10_000;
    this.quiet = options.quiet ?? false;
    this.onImportFile = options.onImportFile;
  }

  start(): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.mkdirSync(this.importedDir, { recursive: true });
      fs.mkdirSync(this.failedDir, { recursive: true });
    } catch {
      return;
    }
    this.timer = setInterval(() => void this.scanOnce(), this.intervalMs);
    this.timer.unref?.();
    void this.scanOnce();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async scanOnce(): Promise<number> {
    if (this.scanning) return 0;
    this.scanning = true;
    let count = 0;
    try {
      const entries = fs.readdirSync(this.dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue;
        if (!formatFromFilename(entry.name)) continue;
        const fullPath = path.join(this.dir, entry.name);
        let stat: fs.Stats;
        try {
          stat = fs.statSync(fullPath);
        } catch {
          continue;
        }
        if (stat.size <= 0) continue;
        // Wait for one stable poll cycle so we never read a partially-copied file.
        const prevSize = this.seenSizes.get(entry.name);
        if (prevSize !== stat.size) {
          this.seenSizes.set(entry.name, stat.size);
          continue;
        }
        this.seenSizes.delete(entry.name);
        try {
          const outcome = await this.onImportFile(fullPath, entry.name);
          this.moveTo(fullPath, this.importedDir, entry.name);
          if (outcome === 'imported') count += 1;
        } catch (err) {
          if (!this.quiet) {
            console.warn(`[watch-folder] 导入失败 ${entry.name}:`, err instanceof Error ? err.message : err);
          }
          this.moveTo(fullPath, this.failedDir, entry.name);
        }
      }
    } catch {
      // Ignore transient directory errors
    } finally {
      this.scanning = false;
    }
    return count;
  }

  private moveTo(src: string, destDir: string, name: string): void {
    if (!fs.existsSync(src)) return;
    let target = path.join(destDir, name);
    if (fs.existsSync(target)) {
      const ext = path.extname(name);
      const base = path.basename(name, ext);
      target = path.join(destDir, `${base}-${Date.now()}${ext}`);
    }
    try {
      fs.renameSync(src, target);
    } catch {
      try {
        fs.copyFileSync(src, target);
        fs.rmSync(src, { force: true });
      } catch {
        // leave file in place if filesystem denies move
      }
    }
  }
}
