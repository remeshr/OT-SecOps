import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { fmtBytes, fmtDate, fmtDateTime, fmtNumber, fmtRelative, humanize, initials } from '@/lib/format';
import { cn } from '@/lib/utils';
import { BoolBadge, SeverityBadge, StatusBadge, Tags } from '@/components/app/status';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { ColumnSpec } from './types';

const SEVERITY_KEYS = /(^|_)(severity|criticality|priority|rating)$/;

export function inferKind(key: string, type?: string): ColumnSpec['kind'] {
  if (SEVERITY_KEYS.test(key)) return 'severity';
  if (type === 'enum') return 'status';
  if (type === 'date') return 'date';
  if (type === 'datetime') return /last_seen|last_heartbeat|updated_at|last_sync/.test(key) ? 'relative' : 'datetime';
  if (type === 'bool') return 'bool';
  if (type === 'number' || type === 'integer') return 'number';
  if (type === 'array') return 'tags';
  if (key === 'ref') return 'mono';
  return 'text';
}

export function UserChip({ name }: { name?: string | null }) {
  if (!name) return <span className="text-muted-foreground">Unassigned</span>;
  return (
    <span className="inline-flex items-center gap-1.5 min-w-0">
      <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-[0.625rem] font-semibold">{initials(name)}</span>
      <span className="truncate">{name}</span>
    </span>
  );
}

export function renderCell(col: ColumnSpec, row: any, rowHref?: (r: any) => string | undefined): ReactNode {
  if (col.render) return col.render(row);
  const v = row[col.key];
  switch (col.kind) {
    case 'title': {
      const href = col.href?.(row) ?? rowHref?.(row);
      const title = <span className="font-medium text-mono truncate">{v ?? '—'}</span>;
      return (
        <div className="flex flex-col min-w-0">
          {href ? <Link to={href} onClick={(e) => e.stopPropagation()} className="hover:text-primary truncate focus-visible:underline">{title}</Link> : title}
          {col.sub && <span className="text-xs text-muted-foreground truncate">{col.sub(row)}</span>}
        </div>
      );
    }
    case 'mono': return v ? <span className="font-mono text-xs text-secondary-foreground">{v}</span> : <span className="text-muted-foreground">—</span>;
    case 'severity': return <SeverityBadge value={v} />;
    case 'status': return <StatusBadge value={v} />;
    case 'date': return <span className="tabular whitespace-nowrap">{fmtDate(v)}</span>;
    case 'datetime': return <span className="tabular whitespace-nowrap">{fmtDateTime(v)}</span>;
    case 'relative':
      return v ? (
        <Tooltip>
          <TooltipTrigger asChild><span tabIndex={-1} className="tabular whitespace-nowrap">{fmtRelative(v)}</span></TooltipTrigger>
          <TooltipContent>{fmtDateTime(v, undefined, true)}</TooltipContent>
        </Tooltip>
      ) : <span className="text-muted-foreground">Never</span>;
    case 'bool': return <BoolBadge value={v} />;
    case 'number': return <span className="tabular">{fmtNumber(v, 1)}</span>;
    case 'percent': return v === null || v === undefined ? <span className="text-muted-foreground">—</span> : <span className="tabular">{fmtNumber(v)}%</span>;
    case 'bytes': return <span className="tabular">{fmtBytes(v)}</span>;
    case 'tags': return <Tags values={v} />;
    case 'list': return Array.isArray(v) && v.length ? <span className="truncate">{v.join(', ')}</span> : <span className="text-muted-foreground">—</span>;
    case 'user': return <UserChip name={v} />;
    default:
      if (v === null || v === undefined || v === '') return <span className="text-muted-foreground">—</span>;
      if (typeof v === 'object') return <span className="truncate">{JSON.stringify(v)}</span>;
      return <span className={cn('truncate')}>{String(v)}</span>;
  }
}

export const enumOptions = (values?: string[]) => (values ?? []).map((v) => ({ value: v, label: humanize(v) }));
