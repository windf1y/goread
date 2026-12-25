import {
  ArrowDownToLine,
  BookOpen,
  Info,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Smartphone,
  SunMedium,
} from 'lucide-react';
import { useState } from 'react';
import type { FontFamilyKey, ReaderTheme, ReadingMode } from '../../shared/types';
import { AccountPanel } from '../components/AccountControls';
import { PageHeader } from '../components/Layout';
import { useApp } from '../context/AppContext';
import { getNativeAppVersion, isNativeApp, requestNativeUpdateCheck } from '../nativeBridge';
import { cn } from '../utils';

const THEMES: { value: ReaderTheme; label: string; swatch: string }[] = [
  { value: 'night', label: '墨夜', swatch: '#141922' },
  { value: 'ink', label: '玄墨', swatch: '#0e0f12' },
  { value: 'paper', label: '素白', swatch: '#fbf9f4' },
  { value: 'sepia', label: '暖纸', swatch: '#f3ead9' },
  { value: 'green', label: '青苔', swatch: '#e6efe4' },
];

const FONTS: { value: FontFamilyKey; label: string }[] = [
  { value: 'serif', label: '宋体' },
  { value: 'sans', label: '黑体' },
  { value: 'kai', label: '楷体' },
];

const MODES: { value: ReadingMode; label: string }[] = [
  { value: 'paged', label: '翻页' },
  { value: 'scroll', label: '滚动' },
];

function formatSyncTime(ts: number | null): string {
  if (!ts) return '尚未同步';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function SettingsPage() {
  const {
    preferences,
    updatePreferences,
    resetPreferences,
    preferencesSyncState,
    syncStatus,
    lastSyncAt,
    deviceName,
    refreshBooks,
    toast,
  } = useApp();
  const [refreshing, setRefreshing] = useState(false);

  const native = isNativeApp();
  const appVersion = native ? getNativeAppVersion() : null;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshBooks();
      toast('书库已刷新', 'success');
    } catch {
      toast('刷新失败，请稍后重试', 'error');
    } finally {
      setRefreshing(false);
    }
  };

  const handleReset = () => {
    resetPreferences();
    toast('已恢复默认阅读偏好', 'info');
  };

  const handleCheckUpdate = () => {
    if (!requestNativeUpdateCheck()) {
      toast('当前版本暂不支持应用内检查更新，请前往 GitHub Releases 下载新版', 'info');
    }
  };

  return (
    <div className="settings-page">
      <PageHeader
        title="设置"
        actions={
          <button type="button" className="btn btn-secondary" onClick={handleReset}>
            <RotateCcw size={15} />
            <span>恢复默认</span>
          </button>
        }
      />

      <section className="stats-panel app-settings-card">
        <div className="stats-panel-head">
          <div className="app-settings-card-title">
            <BookOpen size={17} />
            <h2>阅读偏好</h2>
          </div>
          <span className="settings-sync-pill">
            {preferencesSyncState === 'saving'
              ? '保存中…'
              : preferencesSyncState === 'error'
                ? '同步失败'
                : '自动同步'}
          </span>
        </div>

        <div className="settings-rows">
          <div className="settings-row settings-row-block">
            <span className="settings-label">阅读主题</span>
            <div className="settings-theme-list">
              {THEMES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={cn('settings-theme-chip', preferences.readerTheme === item.value && 'is-active')}
                  onClick={() => updatePreferences({ readerTheme: item.value })}
                >
                  <span className="settings-theme-dot" style={{ background: item.swatch }} />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <span className="settings-label">字体</span>
            <div className="settings-seg">
              {FONTS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={cn('settings-seg-btn', preferences.fontFamily === item.value && 'is-active')}
                  onClick={() => updatePreferences({ fontFamily: item.value })}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <span className="settings-label">翻页模式</span>
            <div className="settings-seg">
              {MODES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={cn('settings-seg-btn', preferences.readingMode === item.value && 'is-active')}
                  onClick={() => updatePreferences({ readingMode: item.value })}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-row">
            <span className="settings-label">默认字号</span>
            <div className="settings-stepper">
              <button
                type="button"
                className="settings-step-btn"
                aria-label="减小字号"
                disabled={preferences.fontSize <= 14}
                onClick={() => updatePreferences({ fontSize: Math.max(14, preferences.fontSize - 1) })}
              >
                <Minus size={15} />
              </button>
              <span className="settings-step-value">{preferences.fontSize} px</span>
              <button
                type="button"
                className="settings-step-btn"
                aria-label="增大字号"
                disabled={preferences.fontSize >= 28}
                onClick={() => updatePreferences({ fontSize: Math.min(28, preferences.fontSize + 1) })}
              >
                <Plus size={15} />
              </button>
            </div>
          </div>

          <div className="settings-row">
            <span className="settings-label">行间距</span>
            <div className="settings-stepper">
              <button
                type="button"
                className="settings-step-btn"
                aria-label="减小行间距"
                disabled={preferences.lineHeight <= 1.4}
                onClick={() =>
                  updatePreferences({ lineHeight: Math.max(1.4, Number((preferences.lineHeight - 0.1).toFixed(2))) })
                }
              >
                <Minus size={15} />
              </button>
              <span className="settings-step-value">{preferences.lineHeight.toFixed(1)}</span>
              <button
                type="button"
                className="settings-step-btn"
                aria-label="增大行间距"
                disabled={preferences.lineHeight >= 2.4}
                onClick={() =>
                  updatePreferences({ lineHeight: Math.min(2.4, Number((preferences.lineHeight + 0.1).toFixed(2))) })
                }
              >
                <Plus size={15} />
              </button>
            </div>
          </div>

          <div className="settings-row">
            <span className="settings-label">
              <SunMedium size={15} />
              <span>保持屏幕常亮</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={preferences.keepScreenAwake}
              className={cn('settings-switch', preferences.keepScreenAwake && 'is-on')}
              onClick={() => updatePreferences({ keepScreenAwake: !preferences.keepScreenAwake })}
            >
              <span className="settings-switch-thumb" />
            </button>
          </div>
        </div>
      </section>

      <section className="stats-panel app-settings-card">
        <div className="stats-panel-head">
          <div className="app-settings-card-title">
            <Smartphone size={17} />
            <h2>同步与设备</h2>
          </div>
          <span className={cn('settings-sync-pill', syncStatus === 'connected' ? 'is-online' : 'is-offline')}>
            {syncStatus === 'connected' ? '已同步' : '正在重连'}
          </span>
        </div>

        <div className="settings-rows">
          <div className="settings-row">
            <span className="settings-label">当前设备</span>
            <span className="settings-value">{deviceName}</span>
          </div>
          <div className="settings-row">
            <span className="settings-label">最近同步</span>
            <span className="settings-value">{formatSyncTime(lastSyncAt)}</span>
          </div>
          <div className="settings-row">
            <span className="settings-label">手动刷新书库</span>
            <button type="button" className="btn btn-secondary" onClick={() => void handleRefresh()} disabled={refreshing}>
              <RefreshCw size={15} className={cn(refreshing && 'spin')} />
              <span>{refreshing ? '刷新中…' : '立即刷新'}</span>
            </button>
          </div>
        </div>
      </section>

      <AccountPanel />

      <section className="stats-panel app-settings-card">
        <div className="stats-panel-head">
          <div className="app-settings-card-title">
            <Info size={17} />
            <h2>关于与更新</h2>
          </div>
        </div>

        <div className="settings-rows">
          <div className="settings-row">
            <span className="settings-label">运行环境</span>
            <span className="settings-value">{native ? 'Android 客户端' : '网页端'}</span>
          </div>
          <div className="settings-row">
            <span className="settings-label">客户端版本</span>
            <span className="settings-value">{appVersion ? `v${appVersion}` : '网页版'}</span>
          </div>
          {native ? (
            <div className="settings-row">
              <span className="settings-label">软件更新</span>
              <button type="button" className="btn btn-primary" onClick={handleCheckUpdate}>
                <ArrowDownToLine size={15} />
                <span>检查更新</span>
              </button>
            </div>
          ) : (
            <div className="settings-row">
              <span className="settings-label">Android 客户端</span>
              <a
                className="btn btn-secondary"
                href="https://github.com/windf1y/goread/releases"
                target="_blank"
                rel="noreferrer"
              >
                <ArrowDownToLine size={15} />
                <span>下载新版 APK</span>
              </a>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
