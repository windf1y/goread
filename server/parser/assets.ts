import fs from 'node:fs';
import path from 'node:path';
import type { AssetSink, ParseContext } from './types';
import { detectImage, IMAGE_MIME, safeFilename } from './utils';

export function createAssetSink(ctx: ParseContext): AssetSink {
  let counter = 0;
  return {
    saveImage(data: Buffer, preferredName = 'image') {
      const info = detectImage(data);
      if (!info) return null;
      const base = safeFilename(preferredName).replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 48) || 'image';
      const file = `${String(++counter).padStart(3, '0')}-${base}.${info.ext}`;
      fs.mkdirSync(ctx.assetsDir, { recursive: true });
      fs.writeFileSync(path.join(ctx.assetsDir, file), data);
      return { url: `${ctx.assetUrlBase}${encodeURIComponent(file)}`, file };
    },
  };
}

export function assetMimeForFile(file: string): string {
  const ext = path.extname(file).slice(1).toLowerCase();
  return IMAGE_MIME[ext] || 'application/octet-stream';
}

export function decodeImageDataUri(src: string): { data: Buffer; ext: string } | null {
  const match = /^data:image\/[a-z0-9.+-]+;base64,([a-z0-9+/=\s]+)$/i.exec(src.trim());
  if (!match) return null;
  try {
    const data = Buffer.from(match[1].replace(/\s/g, ''), 'base64');
    if (data.length > 20 * 1024 * 1024) return null;
    const info = detectImage(data);
    return info ? { data, ext: info.ext } : null;
  } catch {
    return null;
  }
}
