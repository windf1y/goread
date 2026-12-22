import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpenCheck,
  CalendarDays,
  ChartNoAxesColumnIncreasing,
  Clock3,
  Flame,
  HardDrive,
  Monitor,
  RefreshCw,
  Smartphone,
  Tablet,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_PREFERENCES,
  type DailyReading,
  type Device,
  type LibraryStats,
} from '../../shared/types';
import { api } from '../api';
import { PageHeader } from '../components/Layout';
import { useApp, useSyncEvent } from '../context/AppContext';
import {
  cn,
  deviceIconKind,
  formatCount,
  formatDuration,
  formatLabel,
  localDay,
  relativeTime,
  shiftDay,
  weekdayShort,
} from '../utils';

const EMPTY_STATS: LibraryStats = {
  totalBooks: 0,
  readingBooks: 0,
  finishedBooks: 0,
  totalWords: 0,
  readingSecondsTotal: 0,
  readingSecondsToday: 0,
  readingSecondsWeek: 0,
  activeDays: 0,
  daily: [],
  formatCounts: {},
};

function shortDuration(seconds: number): string {
  if (seconds <= 0) return '';
  if (seconds < 60) return `${Math.round(seconds)}秒`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}分`;
  const hours = minutes / 60;
  return `${hours >= 10 ? Math.round(hours) : hours.toFixed(1).replace(/\.0$/, '')}时`;
}

function DeviceGlyph({ name, size = 20 }: { name: string; size?: number }) {
  const kind = deviceIconKind(name);
  if (kind === 'phone') return <Smartphone size={size} />;
  if (kind === 'tablet') return <Tablet size={size} />;
  return <Monitor size={size} />;
}

export function StatsPage() {
  const { books, deviceId, toast } = useApp();
  const [stats, setStats] = useState<LibraryStats>(EMPTY_STATS);
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDevice, setConfirmDevice] = useState<string | null>(null);
  const [deletingDevice, setDeletingDevice] = useState<string | null>(null);
  const reloadTimer = useRef<number | null>(null);

  const today = useMemo(() => localDay(), []);
  const from = useMemo(() => shiftDay(today, -6), [today]);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const [statsRes, devicesRes] = await Promise.all([api.getStats(from, today, today), api.getDevices()]);
        setStats(statsRes.stats);
        setDevices(devicesRes.devices);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : '阅读数据加载失败');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [from, today],
  );

  useEffect(() => {
    void load();
    return () => {
      if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
    };
  }, [load]);

  useEffect(() => {
    const onResync = () => void load(true);
    window.addEventListener('goread:sync-resync', onResync);
    return () => window.removeEventListener('goread:sync-resync', onResync);
  }, [load]);

  useSyncEvent((event) => {
    if (
      ['book.added', 'book.updated', 'book.deleted', 'progress.updated'].includes(event.type)
    ) {
      if (reloadTimer.current !== null) window.clearTimeout(reloadTimer.current);
      reloadTimer.current = window.setTimeout(() => void load(true), 250);
    }
  });

  const handleDeleteDevice = async (device: Device) => {
    setDeletingDevice(device.id);
    try {
      await api.deleteDevice(device.id);
      setDevices((prev) => prev.filter((d) => d.id !== device.id));
      setConfirmDevice(null);
      toast(`已移除设备“${device.name}”`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '移除设备失败', 'error');
    } finally {
      setDeletingDevice(null);
    }
  };

  const weekly: DailyReading[] = useMemo(() => {
    const map = new Map(stats.daily.map((d) => [d.day, d.seconds]));
    return Array.from({ length: 7 }, (_, index) => {
      const day = shiftDay(today, index - 6);
      return { day, seconds: map.get(day) ?? 0 };
    });
  }, [stats.daily, today]);

  const maxSeconds = Math.max(1, ...weekly.map((d) => d.seconds));
  const weekTotal = weekly.reduce((sum, d) => sum + d.seconds, 0);
  const allWeekZero = weekTotal === 0;
  const formatEntries = useMemo(
    () =>
      Object.entries(stats.formatCounts)
        .map(([format, count]) => ({ format: format as keyof typeof stats.formatCounts, count: count ?? 0 }))
        .sort((a, b) => b.count - a.count),
    [stats.formatCounts],
  );
  const formatMax = Math.max(1, ...formatEntries.map((entry) => entry.count));
  const formatTotal = formatEntries.reduce((sum, entry) => sum + entry.count, 0);

  if (loading) {
    return (
      <div className="stats-page">
        <div className="skeleton skeleton-eyebrow" />
        <div className="skeleton skeleton-title" />
        <div className="stats-card-grid">
          {Array.from({ length: 4 }).map((_, index) => (
            <div className="skeleton skeleton-stat" key={index} />
          ))}
        </div>
        <div className="skeleton skeleton-chart" />
      </div>
    );
  }

  return (
    <div className="stats-page">
      <PageHeader
        eyebrow="READING TRAIL · 阅读足迹"
        title="阅读足迹"
        description="每一段安静读完的时间，都在这里留下刻度。"
        actions={
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void load(true)}
            disabled={refreshing}
          >
            <RefreshCw size={16} className={cn(refreshing && 'spin')} />
            刷新数据
          </button>
        }
      />

      {error && (
        <div className="inline-error-banner">
          <span>{error}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}>
            重试
          </button>
        </div>
      )}

      <div className="stats-card-grid">
        <div className="stat-card stat-card-clay">
          <div className="stat-card-top">
            <span className="stat-card-icon">
              <Clock3 size={19} />
            </span>
            <span className="stat-card-label">累计阅读</span>
          </div>
          <div className="stat-card-value">{formatDuration(stats.readingSecondsTotal)}</div>
          <div className="stat-card-sub">
            {stats.readingSecondsToday > 0 ? `今天读了 ${formatDuration(stats.readingSecondsToday)}` : '今天还没有翻开书'}
          </div>
        </div>
        <div className="stat-card stat-card-sage">
          <div className="stat-card-top">
            <span className="stat-card-icon">
              <Flame size={19} />
            </span>
            <span className="stat-card-label">本周阅读</span>
          </div>
          <div className="stat-card-value">{formatDuration(stats.readingSecondsWeek)}</div>
          <div className="stat-card-sub">最近七天 · 每天专注阅读的累计时间</div>
        </div>
        <div className="stat-card stat-card-gold">
          <div className="stat-card-top">
            <span className="stat-card-icon">
              <CalendarDays size={19} />
            </span>
            <span className="stat-card-label">阅读天数</span>
          </div>
          <div className="stat-card-value">
            {stats.activeDays}
            <small>天</small>
          </div>
          <div className="stat-card-sub">所有留下阅读记录的日子</div>
        </div>
        <div className="stat-card stat-card-ink">
          <div className="stat-card-top">
            <span className="stat-card-icon">
              <BookOpenCheck size={19} />
            </span>
            <span className="stat-card-label">读完的书</span>
          </div>
          <div className="stat-card-value">
            {stats.finishedBooks}
            <small>本</small>
          </div>
          <div className="stat-card-sub">
            共 {Math.max(stats.totalBooks, books.length)} 本藏书 · 累计 {formatCount(stats.totalWords)} 字
          </div>
        </div>
      </div>

      <div className="stats-main-grid">
        <section className="stats-panel stats-chart-panel">
          <div className="stats-panel-head">
            <div>
              <div className="eyebrow">LAST 7 DAYS</div>
              <h2>最近七天阅读时长</h2>
            </div>
            <div className="stats-panel-total">
              <span>合计</span>
              <b>{formatDuration(weekTotal)}</b>
            </div>
          </div>
          <div className="weekly-chart" role="img" aria-label={`最近七天共阅读 ${formatDuration(weekTotal)}`}>
            {weekly.map((entry) => {
              const heightPercent = entry.seconds > 0 ? Math.max(8, (entry.seconds / maxSeconds) * 100) : 0;
              const isToday = entry.day === today;
              return (
                <div className={cn('weekly-bar-col', isToday && 'is-today')} key={entry.day}>
                  <div className="weekly-bar-value">{shortDuration(entry.seconds)}</div>
                  <div className="weekly-bar-track">
                    <div
                      className="weekly-bar-fill"
                      style={{ height: entry.seconds > 0 ? `${heightPercent}%` : '0%' }}
                    />
                  </div>
                  <div className="weekly-bar-label">
                    <b>{isToday ? '今天' : weekdayShort(entry.day)}</b>
                    <span>
                      {Number(entry.day.slice(5, 7))}/{Number(entry.day.slice(8, 10))}
                    </span>
                  </div>
                </div>
              );
            })}
            {allWeekZero && (
              <div className="weekly-empty-overlay">
                <span className="weekly-empty-icon">
                  <ChartNoAxesColumnIncreasing size={22} />
                </span>
                <div>
                  <b>这周还没有阅读记录</b>
                  <p>翻开一本书读上几分钟，这里就会亮起第一根柱子。</p>
                </div>
              </div>
            )}
          </div>
          <p className="stats-panel-foot">
            阅读时长按实际停留并阅读的时间计算，仅在阅读器保持打开时累计，并随书籍、章节一起保存在服务器。
          </p>
        </section>

        <section className="stats-panel stats-format-panel">
          <div className="stats-panel-head">
            <div>
              <div className="eyebrow">COLLECTION</div>
              <h2>藏书格式</h2>
            </div>
            <span className="stats-format-total">{formatTotal} 本</span>
          </div>
          {formatEntries.length === 0 ? (
            <div className="format-empty">
              <HardDrive size={24} />
              <p>书架还是空的。上传第一本书后，这里会显示你的藏书构成。</p>
            </div>
          ) : (
            <div className="format-bars">
              {formatEntries.map((entry) => (
                <div className="format-bar-row" key={entry.format}>
                  <span className={`format-badge format-badge-${entry.format}`}>
                    {entry.format === 'md' ? 'MD' : formatLabel(entry.format)}
                  </span>
                  <div className="format-bar-track">
                    <div
                      className="format-bar-fill"
                      style={{ width: `${Math.max(4, (entry.count / formatMax) * 100)}%` }}
                    />
                  </div>
                  <span className="format-bar-count">{entry.count} 本</span>
                </div>
              ))}
            </div>
          )}
          <div className="format-note">
            <span className="format-note-mark">✦</span>
            <p>支持 EPUB、TXT、PDF、MOBI、AZW3、FB2、HTML、Markdown 等格式，上传后统一在同一座书架中管理与阅读。</p>
          </div>
        </section>
      </div>

      <section className="stats-panel devices-panel">
        <div className="stats-panel-head">
          <div>
            <div className="eyebrow">SYNC DEVICES</div>
            <h2>同步设备</h2>
          </div>
          <span className="devices-count-pill">
            <span className="sync-dot" /> {devices.length} 台设备已连接
          </span>
        </div>
        <p className="devices-intro">
          在手机、平板或电脑的浏览器中打开同一个墨读地址，设备会自动登记在这里。上传书籍、阅读进度、书签笔记与排版偏好都会实时互通，不需要注册账号。
        </p>
        <div className="devices-list">
          {devices.map((device) => {
            const isCurrent = device.id === deviceId || device.isCurrent;
            const confirming = confirmDevice === device.id;
            return (
              <div className={cn('device-row', isCurrent && 'is-current')} key={device.id}>
                <span className="device-row-icon">
                  <DeviceGlyph name={device.name} />
                </span>
                <div className="device-row-main">
                  <div className="device-row-name">
                    {device.name}
                    {isCurrent && <span className="current-device-badge">当前设备</span>}
                  </div>
                  <div className="device-row-sub">
                    最近同步 · {relativeTime(device.lastSeenAt)}
                    <span>·</span>
                    首次加入 {new Date(device.createdAt).toLocaleDateString('zh-CN')}
                  </div>
                </div>
                {isCurrent ? (
                  <span className="device-row-online">
                    <span className="sync-dot" /> 在线
                  </span>
                ) : confirming ? (
                  <div className="device-row-confirm">
                    <button
                      type="button"
                      className="btn btn-danger btn-xs"
                      disabled={deletingDevice === device.id}
                      onClick={() => void handleDeleteDevice(device)}
                    >
                      {deletingDevice === device.id ? '移除中…' : '确认移除'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => setConfirmDevice(null)}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="device-remove-btn"
                    onClick={() => setConfirmDevice(device.id)}
                    title="从列表中移除这台设备"
                    aria-label={`移除设备 ${device.name}`}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <div className="devices-footnote">
          <span className="sync-dot" />
          进度以服务器为准：在任意设备上的阅读位置都会通知其他设备。移除设备只会清理设备列表，不会删除书库或阅读记录。
        </div>
      </section>
    </div>
  );
}
