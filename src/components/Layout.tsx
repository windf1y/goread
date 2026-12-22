import { useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  BookOpen,
  ChartNoAxesColumnIncreasing,
  LibraryBig,
  NotebookPen,
  RefreshCw,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { cn, relativeTime } from '../utils';
import { Logo, LogoMark } from './Logo';

const NAV_ITEMS = [
  { to: '/', label: '我的书架', shortLabel: '书架', icon: LibraryBig, end: true },
  { to: '/notes', label: '书签与笔记', shortLabel: '笔记', icon: NotebookPen, end: false },
  { to: '/stats', label: '阅读足迹', shortLabel: '足迹', icon: ChartNoAxesColumnIncreasing, end: false },
];

export function SyncBadge({ compact = false }: { compact?: boolean }) {
  const { syncStatus, lastSyncAt } = useApp();
  const online = syncStatus === 'connected';
  return (
    <span className={cn('sync-badge', online ? 'is-online' : 'is-reconnecting', compact && 'is-compact')}>
      <span className="sync-dot" />
      {!compact && (
        <>
          <span>{online ? '多端同步在线' : '正在重新连接'}</span>
          {online && lastSyncAt && <span className="sync-time">· {relativeTime(new Date(lastSyncAt).toISOString())}同步</span>}
        </>
      )}
    </span>
  );
}

function Sidebar() {
  const { books, syncStatus, lastSyncAt, deviceName } = useApp();
  const online = syncStatus === 'connected';
  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <NavLink to="/" className="sidebar-brand" aria-label="墨读首页">
          <Logo />
        </NavLink>
        <p className="sidebar-tagline">把故事带在身边，让阅读自然发生。</p>
      </div>

      <nav className="sidebar-nav" aria-label="主导航">
        <div className="sidebar-section-label">我的书房</div>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => cn('sidebar-link', isActive && 'is-active')}
            >
              <Icon size={19} strokeWidth={1.8} />
              <span>{item.label}</span>
              {item.to === '/' && books.length > 0 && <span className="sidebar-count">{books.length}</span>}
            </NavLink>
          );
        })}
      </nav>

      <div className="sidebar-spacer" />

      <div className="sidebar-quote">
        <div className="sidebar-quote-mark">“</div>
        <p>吹灭读书灯，一身都是月。</p>
        <span>— 桂苓</span>
      </div>

      <div className={cn('device-card', online ? 'is-online' : 'is-reconnecting')}>
        <div className="device-card-icon">
          {online ? <Wifi size={16} /> : <WifiOff size={16} />}
        </div>
        <div className="device-card-text">
          <div className="device-card-title">{online ? '阅读进度实时同步' : '同步连接已断开'}</div>
          <div className="device-card-sub" title={deviceName}>
            {online
              ? `${deviceName}${lastSyncAt ? ` · ${relativeTime(new Date(lastSyncAt).toISOString())}同步` : ''}`
              : '正在自动重连，请稍候…'}
          </div>
        </div>
        {!online && <RefreshCw size={14} className="spin slow" />}
      </div>
      <div className="sidebar-foot">墨读 GoRead · 自托管私人书房</div>
    </aside>
  );
}

function MobileTopbar() {
  const location = useLocation();
  const current = NAV_ITEMS.find((item) => (item.end ? location.pathname === '/' : location.pathname.startsWith(item.to)));
  const { syncStatus } = useApp();
  return (
    <header className="mobile-topbar">
      <NavLink to="/" className="mobile-brand" aria-label="墨读首页">
        <LogoMark size={34} />
        <div>
          <span className="mobile-brand-name">墨读</span>
          <span className="mobile-brand-page">{current?.label ?? '私人书房'}</span>
        </div>
      </NavLink>
      <div className={cn('mobile-sync', syncStatus === 'connected' ? 'is-online' : 'is-reconnecting')}>
        <span className="sync-dot" />
        <span>{syncStatus === 'connected' ? '已同步' : '连接中'}</span>
      </div>
    </header>
  );
}

function MobileBottomNav() {
  return (
    <nav className="mobile-nav" aria-label="底部导航">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => cn('mobile-nav-link', isActive && 'is-active')}
          >
            <Icon size={21} strokeWidth={1.8} />
            <span>{item.shortLabel}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}

export function SiteLayout() {
  const location = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [location.pathname]);

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-column">
        <MobileTopbar />
        <main className="app-main">
          <Outlet />
        </main>
      </div>
      <MobileBottomNav />
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-header-copy">
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="page-title">{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {actions && <div className="page-header-actions">{actions}</div>}
    </header>
  );
}

export function GlobalSpinner({ label = '正在加载…' }: { label?: string }) {
  return (
    <div className="global-loading">
      <div className="global-loading-mark">
        <BookOpen size={24} />
      </div>
      <span>{label}</span>
    </div>
  );
}
