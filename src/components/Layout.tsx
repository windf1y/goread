import { useEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  BookOpen,
  ChartNoAxesColumnIncreasing,
  LibraryBig,
  NotebookPen,
  Settings,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { cn } from '../utils';
import {
  EndVerificationIconButton,
  PairingIconButton,
  SidebarVerification,
} from './AccountControls';
import { Logo, LogoMark } from './Logo';

const NAV_ITEMS = [
  { to: '/', label: '我的书架', shortLabel: '书架', icon: LibraryBig, end: true },
  { to: '/notes', label: '书签与笔记', shortLabel: '笔记', icon: NotebookPen, end: false },
  { to: '/stats', label: '阅读足迹', shortLabel: '足迹', icon: ChartNoAxesColumnIncreasing, end: false },
  { to: '/settings', label: '设置', shortLabel: '设置', icon: Settings, end: false },
];

function Sidebar() {
  const { books, syncStatus, deviceName } = useApp();
  const online = syncStatus === 'connected';
  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <NavLink to="/" className="sidebar-brand" aria-label="灯下首页">
          <Logo />
        </NavLink>
      </div>

      <nav className="sidebar-nav" aria-label="主导航">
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

      <SidebarVerification />

      <div className={cn('sidebar-status', online ? 'is-online' : 'is-reconnecting')} title={deviceName}>
        <span className="sync-dot" />
        <span>{online ? '已同步' : '正在重连'}</span>
      </div>
    </aside>
  );
}

function MobileTopbar() {
  const { syncStatus } = useApp();
  return (
    <header className="mobile-topbar">
      <NavLink to="/" className="mobile-brand" aria-label="灯下首页">
        <LogoMark size={32} />
        <span className="mobile-brand-name">灯下</span>
      </NavLink>
      <div className="mobile-topbar-actions">
        <div className={cn('mobile-sync', syncStatus === 'connected' ? 'is-online' : 'is-reconnecting')}>
          <span className="sync-dot" />
          <span>{syncStatus === 'connected' ? '已同步' : '连接中'}</span>
        </div>
        <PairingIconButton className="mobile-verify-btn" />
        <EndVerificationIconButton className="mobile-verify-btn" />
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
  title,
  actions,
}: {
  title: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-header-copy">
        <h1 className="page-title">{title}</h1>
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
