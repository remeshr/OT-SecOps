import { cn } from '@/lib/utils';
import { useAuth } from '@/providers/auth-provider';

/** Default OT Security Operations mark: a shield enclosing a small control network. Replaced by an organisation logo when configured. */
export function LogoMark({ className, title = 'OT Security Operations' }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-7', className)} role="img" aria-label={title}>
      <defs>
        <linearGradient id="ots-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--brand)" />
          <stop offset="1" stopColor="var(--brand-accent)" />
        </linearGradient>
      </defs>
      <path d="M16 2.5 4.5 6.8v8.4c0 7.1 4.9 12.6 11.5 14.3 6.6-1.7 11.5-7.2 11.5-14.3V6.8L16 2.5Z" fill="url(#ots-g)" />
      <g stroke="#fff" strokeWidth="1.6" strokeLinecap="round" opacity="0.95">
        <path d="M11 12.5 16 16l5-3.5M16 16v5.2" fill="none" />
      </g>
      <g fill="#fff">
        <circle cx="11" cy="12.5" r="2" /><circle cx="21" cy="12.5" r="2" /><circle cx="16" cy="16" r="2.2" /><circle cx="16" cy="21.6" r="2" />
      </g>
    </svg>
  );
}

export function BrandLogo({ className, showName = true, compact }: { className?: string; showName?: boolean; compact?: boolean }) {
  const { org, productName } = useAuth();
  const logo = org?.branding?.logoUrl;
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      {logo ? <img src={logo} alt={`${productName} logo`} className="h-7 w-auto max-w-28 object-contain" /> : <LogoMark title={productName} />}
      {showName && !compact && (
        <span className="text-[0.9375rem] font-semibold tracking-tight text-mono whitespace-nowrap leading-none">{productName}</span>
      )}
    </span>
  );
}
