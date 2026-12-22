import { cn } from '../utils';

export function LogoMark({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn('logo-mark', className)}
      aria-hidden="true"
    >
      <rect width="48" height="48" rx="14" fill="#1C222B" />
      <rect x="0.75" y="0.75" width="46.5" height="46.5" rx="13.25" fill="none" stroke="#3B4654" strokeWidth="1.1" />
      <circle cx="24" cy="11.2" r="7" fill="#E0A063" opacity="0.16" />
      <circle cx="24" cy="11.2" r="3" fill="#E7A968" />
      <path
        d="M10.5 15.4c5-2.2 9.3-1.6 13.5 1.3v18.1c-4.2-2.7-8.5-3.3-13.5-1.1V15.4Z"
        fill="#F4E7D0"
      />
      <path
        d="M37.5 15.4c-5-2.2-9.3-1.6-13.5 1.3v18.1c4.2-2.7 8.5-3.3 13.5-1.1V15.4Z"
        fill="#DCC7A7"
      />
      <path d="M15.2 20.6c2 .1 3.9.6 5.6 1.5M15.2 24.5c2 .1 3.9.6 5.6 1.5M27.2 22.1c1.7-.9 3.6-1.4 5.6-1.5M27.2 26c1.7-.9 3.6-1.4 5.6-1.5" stroke="#3B2F22" strokeWidth="1.3" strokeLinecap="round" opacity=".62" />
      <path d="M24 16.7v18.1" stroke="#B89A72" strokeWidth="1.2" />
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className={cn('brand-lockup', compact && 'brand-lockup-compact')}>
      <LogoMark size={compact ? 34 : 42} />
      <div className="brand-text">
        <div className="brand-name">灯下</div>
      </div>
    </div>
  );
}
