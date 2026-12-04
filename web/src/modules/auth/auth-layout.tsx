import type { ReactNode } from 'react';
import { Activity, Network, ShieldCheck } from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import { BrandLogo } from '@/components/app/brand';

const NODES: [number, number][] = [[120, 180], [300, 260], [460, 160], [220, 420], [420, 470], [140, 620], [360, 640], [500, 330]];

/** Branded split-screen layout for authentication pages (Metronic "branded" auth layout). */
export function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="grid grow min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] bg-background">
      <Helmet><title>{`${title} · OT Security Operations`}</title></Helmet>
      <main className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:px-20">
        <div className="w-full max-w-[400px] mx-auto ots-fade">
          <div className="mb-10"><BrandLogo /></div>
          <h1 className="text-2xl font-semibold tracking-tight text-mono">{title}</h1>
          {subtitle && <p className="mt-2 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-8 text-sm text-muted-foreground">{footer}</div>}
        </div>
      </main>
      <aside className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-[#0b1730] text-white p-12" aria-hidden>
        <svg className="absolute inset-0 h-full w-full opacity-[0.18]" viewBox="0 0 600 800" preserveAspectRatio="xMidYMid slice">
          <defs><pattern id="auth-grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#5b8def" strokeWidth="0.6" /></pattern></defs>
          <rect width="600" height="800" fill="url(#auth-grid)" />
          {NODES.map(([x, y], i) => (
            <g key={i}>
              {NODES.slice(i + 1, i + 3).map(([x2, y2], j) => <line key={j} x1={x} y1={y} x2={x2} y2={y2} stroke="#2bb5a6" strokeWidth="1.2" />)}
              <circle cx={x} cy={y} r={i % 3 === 0 ? 7 : 5} fill={i % 3 === 0 ? '#2bb5a6' : '#6f9ce6'} />
            </g>
          ))}
        </svg>
        <div className="relative text-xs uppercase tracking-[0.2em] text-[#8fb4ff]">Operational technology security</div>
        <div className="relative max-w-md">
          <h2 className="text-3xl font-semibold leading-tight">See every asset. Understand every risk. Change nothing without approval.</h2>
          <ul className="mt-8 space-y-4 text-sm text-[#c9d6ea]">
            <li className="flex gap-3"><Network className="size-5 text-[#2bb5a6] shrink-0" />Passive discovery and network visibility across every site and plant.</li>
            <li className="flex gap-3"><Activity className="size-5 text-[#2bb5a6] shrink-0" />Prioritised vulnerabilities, patches and alerts with operational context.</li>
            <li className="flex gap-3"><ShieldCheck className="size-5 text-[#2bb5a6] shrink-0" />Approval-gated changes, safety review and an immutable audit trail.</li>
          </ul>
        </div>
        <p className="relative text-xs text-[#8a9ab0]">Access is restricted to authorised personnel. Activity is logged.</p>
      </aside>
    </div>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  return <div role="alert" className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2.5 text-sm text-danger">{children}</div>;
}
