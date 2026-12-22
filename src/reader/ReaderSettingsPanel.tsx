import {
  Minus,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  DEFAULT_PREFERENCES,
  type FontFamilyKey,
  type ReaderTheme,
  type ReadingMode,
} from '../../shared/types';
import { useApp } from '../context/AppContext';
import { cn } from '../utils';

export const READER_THEMES: { id: ReaderTheme; label: string; bg: string; fg: string; soft: string }[] = [
  { id: 'paper', label: '纸白', bg: '#fbf8f0', fg: '#2b2823', soft: '#efe8dc' },
  { id: 'sepia', label: '羊皮', bg: '#f2e4c9', fg: '#4a3826', soft: '#e8d5b2' },
  { id: 'green', label: '护眼', bg: '#dce8d8', fg: '#26352a', soft: '#cedeC8' },
  { id: 'night', label: '夜阑', bg: '#191c21', fg: '#c8c4bb', soft: '#242930' },
  { id: 'ink', label: '纯黑', bg: '#090a0b', fg: '#b5b2aa', soft: '#141618' },
];

const FONT_OPTIONS: { id: FontFamilyKey; label: string; sample: string; className: string }[] = [
  { id: 'serif', label: '宋体', sample: '宋', className: 'font-sample-serif' },
  { id: 'sans', label: '黑体', sample: '黑', className: 'font-sample-sans' },
  { id: 'kai', label: '楷体', sample: '楷', className: 'font-sample-kai' },
];

const MODE_OPTIONS: { id: ReadingMode; label: string }[] = [
  { id: 'paged', label: '左右翻页' },
  { id: 'scroll', label: '上下滚动' },
];

export function ReaderSettingsPanel({ onClose }: { onClose: () => void }) {
  const { preferences: prefs, updatePreferences, resetPreferences, preferencesSyncState } = useApp();

  const isDefault =
    prefs.readerTheme === DEFAULT_PREFERENCES.readerTheme &&
    prefs.fontFamily === DEFAULT_PREFERENCES.fontFamily &&
    prefs.readingMode === DEFAULT_PREFERENCES.readingMode &&
    prefs.fontSize === DEFAULT_PREFERENCES.fontSize &&
    Math.abs(prefs.lineHeight - DEFAULT_PREFERENCES.lineHeight) < 0.001 &&
    Math.abs(prefs.paragraphSpacing - DEFAULT_PREFERENCES.paragraphSpacing) < 0.001 &&
    prefs.pageWidth === DEFAULT_PREFERENCES.pageWidth &&
    Math.abs(prefs.letterSpacing - DEFAULT_PREFERENCES.letterSpacing) < 0.0001;

  return (
    <div className="settings-panel" role="dialog" aria-label="阅读设置">
      <div className="settings-panel-head">
        <div>
          <div className="settings-panel-eyebrow">READING PREFERENCES</div>
          <h3>阅读设置</h3>
        </div>
        <button type="button" className="reader-icon-btn" onClick={onClose} aria-label="关闭阅读设置">
          <X size={18} />
        </button>
      </div>

      <div className="settings-scroll">
        <section className="settings-section">
          <div className="settings-label-row">
            <span className="settings-label">阅读主题</span>
          </div>
          <div className="theme-swatch-grid">
            {READER_THEMES.map((theme) => (
              <button
                key={theme.id}
                type="button"
                className={cn('theme-swatch', prefs.readerTheme === theme.id && 'is-active')}
                onClick={() => updatePreferences({ readerTheme: theme.id })}
                aria-pressed={prefs.readerTheme === theme.id}
              >
                <span className="theme-swatch-preview" style={{ background: theme.bg, color: theme.fg }}>
                  Aa
                </span>
                <span>{theme.label}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="settings-section">
          <span className="settings-label">翻页方式</span>
          <div className="segmented-control">
            {MODE_OPTIONS.map((mode) => (
              <button
                key={mode.id}
                type="button"
                className={cn(prefs.readingMode === mode.id && 'is-active')}
                onClick={() => updatePreferences({ readingMode: mode.id })}
                aria-pressed={prefs.readingMode === mode.id}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </section>

        <section className="settings-section">
          <span className="settings-label">正文字体</span>
          <div className="font-option-grid">
            {FONT_OPTIONS.map((font) => (
              <button
                key={font.id}
                type="button"
                className={cn('font-option', font.className, prefs.fontFamily === font.id && 'is-active')}
                onClick={() => updatePreferences({ fontFamily: font.id })}
                aria-pressed={prefs.fontFamily === font.id}
              >
                <b>{font.sample}</b>
                <span>{font.label}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="settings-section settings-size-row">
          <div>
            <span className="settings-label">字号</span>
            <span className="settings-value">{prefs.fontSize} px</span>
          </div>
          <div className="stepper">
            <button
              type="button"
              onClick={() => updatePreferences({ fontSize: Math.max(14, prefs.fontSize - 1) })}
              disabled={prefs.fontSize <= 14}
              aria-label="减小字号"
            >
              <Minus size={16} />
            </button>
            <div className="stepper-track">
              <div
                className="stepper-fill"
                style={{ width: `${((prefs.fontSize - 14) / (34 - 14)) * 100}%` }}
              />
            </div>
            <button
              type="button"
              onClick={() => updatePreferences({ fontSize: Math.min(34, prefs.fontSize + 1) })}
              disabled={prefs.fontSize >= 34}
              aria-label="增大字号"
            >
              <Plus size={16} />
            </button>
          </div>
        </section>

        <RangeRow
          label="行间距"
          value={`${prefs.lineHeight.toFixed(2)} 倍`}
          min={1.4}
          max={2.4}
          step={0.05}
          current={prefs.lineHeight}
          onChange={(value) => updatePreferences({ lineHeight: value })}
        />
        <RangeRow
          label="段落间距"
          value={`${prefs.paragraphSpacing.toFixed(1)} 字`}
          min={0.2}
          max={2.2}
          step={0.1}
          current={prefs.paragraphSpacing}
          onChange={(value) => updatePreferences({ paragraphSpacing: value })}
        />
        <RangeRow
          label="页宽"
          value={`${prefs.pageWidth} px`}
          min={520}
          max={1100}
          step={20}
          current={prefs.pageWidth}
          onChange={(value) => updatePreferences({ pageWidth: value })}
        />
        <RangeRow
          label="字间距"
          value={`${prefs.letterSpacing.toFixed(3)} em`}
          min={0}
          max={0.12}
          step={0.005}
          current={prefs.letterSpacing}
          onChange={(value) => updatePreferences({ letterSpacing: value })}
        />

        <label className="settings-switch-row">
          <span>
            <b>阅读时保持屏幕常亮</b>
            <small>在支持的浏览器上防止自动熄屏</small>
          </span>
          <input
            type="checkbox"
            className="switch-input"
            checked={prefs.keepScreenAwake}
            onChange={(event) => updatePreferences({ keepScreenAwake: event.target.checked })}
          />
        </label>

        <div className="settings-foot">
          <button
            type="button"
            className="settings-reset-btn"
            onClick={resetPreferences}
            disabled={isDefault}
          >
            <RotateCcw size={14} /> 恢复默认排版
          </button>
          <span
            className={preferencesSyncState === 'error' ? 'settings-sync is-error' : 'settings-sync'}
            role="status"
          >
            {preferencesSyncState === 'saving'
              ? '正在同步排版…'
              : preferencesSyncState === 'error'
                ? '同步失败，正在自动重试…'
                : preferencesSyncState === 'saved'
                  ? '排版已同步到其他设备'
                  : '修改会自动同步到其他设备'}
          </span>
        </div>
        <div className="settings-shortcuts">
          <kbd>←</kbd> <kbd>→</kbd> 翻页
          <i />
          <kbd>空格</kbd> 下一页
          <i />
          <kbd>Esc</kbd> 关闭面板
        </div>
      </div>
    </div>
  );
}

function RangeRow({
  label,
  value,
  min,
  max,
  step,
  current,
  onChange,
}: {
  label: string;
  value: string;
  min: number;
  max: number;
  step: number;
  current: number;
  onChange: (value: number) => void;
}) {
  return (
    <section className="settings-range-section">
      <div className="settings-range-head">
        <span className="settings-label">{label}</span>
        <span className="settings-value">{value}</span>
      </div>
      <input
        type="range"
        className="settings-range"
        min={min}
        max={max}
        step={step}
        value={current}
        onChange={(event) => {
          const raw = Number(event.target.value);
          const decimals = step < 0.01 ? 3 : step < 0.1 ? 2 : 1;
          onChange(Number(raw.toFixed(decimals)));
        }}
        aria-label={label}
      />
    </section>
  );
}
