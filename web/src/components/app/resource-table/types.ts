import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export type CellKind =
  | 'text' | 'title' | 'mono' | 'severity' | 'status' | 'date' | 'datetime' | 'relative' | 'bool' | 'number' | 'percent' | 'bytes'
  | 'tags' | 'list' | 'user' | 'custom';

export interface ColumnSpec<T = any> {
  key: string;
  label?: string;
  kind?: CellKind;
  render?: (row: T) => ReactNode;
  width?: number;
  /** Hidden by default (user can show it). */
  hidden?: boolean;
  sortable?: boolean;
  /** Server sort field when different from key. */
  sortKey?: string;
  align?: 'left' | 'right';
  /** For kind 'title': secondary line under the title. */
  sub?: (row: T) => ReactNode;
  /** For kind 'title': link target (otherwise rowHref of the table). */
  href?: (row: T) => string | undefined;
}

export type FilterKind = 'enum' | 'ref' | 'bool' | 'daterange' | 'numberrange' | 'text' | 'tags';
export interface FilterSpec {
  key: string;
  label?: string;
  kind?: FilterKind;
  options?: { value: string; label: string }[];
  /** For kind 'ref': resource to load options from. */
  resource?: string;
  /** Use facet counts for options (distinct values in the data). */
  facet?: boolean;
}

export interface BulkAction<T = any> {
  label: string;
  icon?: LucideIcon;
  perm?: string;
  destructive?: boolean;
  confirm?: string;
  /** Simple field update applied to all selected rows via the bulk endpoint. */
  patch?: Record<string, unknown>;
  /** Ask for a value before applying (e.g. owner, status). */
  prompt?: { field: string; label: string; kind: 'user' | 'enum' | 'date' | 'text'; options?: { value: string; label: string }[] };
  run?: (ids: string[], rows: T[]) => Promise<unknown> | unknown;
}

export interface RowAction<T = any> {
  label: string;
  icon?: LucideIcon;
  perm?: string;
  destructive?: boolean;
  hidden?: (row: T) => boolean;
  onSelect: (row: T) => void;
}
