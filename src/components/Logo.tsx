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
      <rect width="48" height="48" rx="14" fill="#263B33" />
      <circle cx="24" cy="11.5" r="3.2" fill="#D7885F" />
      <path
        d="M10.5 15.4c5-2.2 9.3-1.6 13.5 1.3v18.1c-4.2-2.7-8.5-3.3-13.5-1.1V15.4Z"
        fill="#F6EDDD"
      />
      <path
        d="M37.5 15.4c-5-2.2-9.3-1.6-13.5 1.3v18.1c4.2-2.7 8.5-3.3 13.5-1.1V15.4Z"
        fill="#E8D8BF"
      />
      <path d="M15.2 20.6c2 .1 3.9.6 5.6 1.5M15.2 24.5c2 .1 3.9.6 5.6 1.5M27.2 22.1c1.7-.9 3.6-1.4 5.6-1.5M27.2 26c1.7-.9 3.6-1.4 5.6-1.5" stroke="#263B33" strokeWidth="1.3" strokeLinecap="round" opacity=".68" />
      <path d="M24 16.7v18.1" stroke="#BFA98A" strokeWidth="1.2" />
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className={cn('brand-lockup', compact && 'brand-lockup-compact')}>
      <LogoMark size={compact ? 34 : 42} />
      <div className="brand-text">
        <div className="brand-name">墨读</div>
        {!compact && <div className="brand-sub">G O R E A D</div>}
      </div>
    </div>
  );
}
