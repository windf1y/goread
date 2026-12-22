import type { BookFormat, ReadingStatus } from '../shared/types';
import { FORMAT_LABELS } from '../shared/types';

export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** i;
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

export function formatCount(count: number): string {
  if (!Number.isFinite(count)) return '0';
  if (count >= 100_000_000) return `${(count / 100_000_000).toFixed(1).replace(/\.0$/, '')} 亿`;
  if (count >= 10_000) return `${(count / 10_000).toFixed(1).replace(/\.0$/, '')} 万`;
  return count.toLocaleString('zh-CN');
}

export function formatWords(count: number): string {
  return `${formatCount(count)} 字`;
}

export function formatPercent(progress: number): string {
  const p = clamp(progress, 0, 1);
  if (p >= 0.9995) return '100%';
  if (p <= 0) return '0%';
  // One decimal of precision: a whole percentage point can span many pages in
  // a long book. Flooring also avoids showing 100% before the final page.
  const tenths = Math.floor(p * 1000 + 1e-6);
  if (tenths <= 0) return '<0.1%';
  const value = tenths / 10;
  return Number.isInteger(value) ? `${value.toFixed(0)}%` : `${value.toFixed(1)}%`;
}

export function formatDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (!withTime) {
    return sameYear ? `${month} 月 ${day} 日` : `${date.getFullYear()} 年 ${month} 月 ${day} 日`;
  }
  return `${sameYear ? '' : `${date.getFullYear()} 年 `}${month} 月 ${day} 日 ${time}`;
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return '从未';
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return '—';
  const diff = Date.now() - time;
  if (diff < 45_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.max(1, Math.floor(diff / 60_000))} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 2 * 86_400_000) return '昨天';
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return formatDate(iso);
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds || 0));
  if (s < 60) return s > 0 ? `${s} 秒` : '0 分钟';
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem ? `${hours} 小时 ${rem} 分钟` : `${hours} 小时`;
}

export function localDay(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftDay(day: string, offset: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + offset);
  return localDay(date);
}

export function weekdayShort(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(y, m - 1, d).getDay()];
}

export const STATUS_LABELS: Record<ReadingStatus, string> = {
  unread: '未读',
  reading: '在读',
  finished: '已读完',
};

export function formatLabel(format: BookFormat): string {
  return FORMAT_LABELS[format] ?? format.toUpperCase();
}

export function bookPercentLabel(book: {
  format: BookFormat;
  progress: number;
  status: ReadingStatus;
  pdfPage?: number;
  pdfPageCount?: number;
}): string {
  if (book.status === 'finished') return '已读完';
  if (book.status === 'unread' || book.progress <= 0) return '未读';
  if (book.format === 'pdf' && book.pdfPageCount) return `第 ${book.pdfPage ?? 1} / ${book.pdfPageCount} 页`;
  return `已读 ${formatPercent(book.progress)}`;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

export function quoteText(text: string, max = 140): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max).trimEnd()}…`;
}

export function deviceIconKind(name: string): 'phone' | 'tablet' | 'desktop' {
  if (/iPhone|Android 手机|手机|Mobile/i.test(name)) return 'phone';
  if (/iPad|平板|Tablet/i.test(name)) return 'tablet';
  return 'desktop';
}
