import type { AuthCtx } from '../auth/context.js';
import type { ModuleKey } from '../auth/permissions.js';
import type { Queryable } from '../db/index.js';

export type FieldType =
  | 'text' | 'longtext' | 'number' | 'integer' | 'date' | 'datetime' | 'bool' | 'enum' | 'ref' | 'array' | 'json' | 'uuid';

export interface FieldDef {
  label: string;
  type: FieldType;
  enum?: readonly string[];
  /** Resource name a `ref` (or uuid array) field points to. Ensures same-tenant references. */
  ref?: string;
  /** Column in the view holding the display label for a ref field. */
  labelField?: string;
  arrayOf?: 'text' | 'uuid' | 'integer';
  filter?: boolean;
  sort?: boolean;
  search?: boolean;
  write?: boolean;
  required?: boolean;
  /** Excluded from API output and exports entirely. */
  sensitive?: boolean;
  /** Excluded from exports by default (still in API). */
  noExport?: boolean;
  description?: string;
}

export interface ListQuery {
  page?: number;
  pageSize?: number;
  sort?: string;              // "-severity,name"
  q?: string;
  filters?: Record<string, FilterValue>;
  ids?: string[];
  columns?: string[];
}
export type FilterOp = 'eq' | 'neq' | 'in' | 'nin' | 'contains' | 'gte' | 'lte' | 'gt' | 'lt' | 'isnull' | 'notnull' | 'has' | 'overlaps';
export type FilterValue = string | number | boolean | string[] | Partial<Record<FilterOp, unknown>>;

export interface Ctx {
  auth: AuthCtx;
  db: Queryable;
}

export interface ResourceDef {
  name: string;
  label: string;
  plural: string;
  module: ModuleKey;
  table: string;
  view: string;
  /** Reference prefix (e.g. AST); a `ref` column is auto-assigned on create. */
  refPrefix?: string;
  titleField: string;
  /** View column used for site scoping. Null = org-wide records. */
  siteColumn?: string | null;
  fields: Record<string, FieldDef>;
  defaultSort?: string;
  create?: boolean;
  update?: boolean;
  remove?: boolean;
  /** Override permission required for writes. */
  writePerm?: string;
  /** Fields whose change invalidates approvals bound to this record. */
  materialFields?: string[];
  /** Frontend path for a record (":id" placeholder) used in search results, notifications and exports. */
  route?: string;
  /** Free-text description shown in UI and exports. */
  description?: string;
  beforeWrite?: (data: Record<string, any>, ctx: Ctx, existing?: Record<string, any>) => Promise<Record<string, any>> | Record<string, any>;
  afterWrite?: (row: Record<string, any>, ctx: Ctx, existing?: Record<string, any>) => Promise<void> | void;
  /** Related records shown on detail pages. */
  related?: (row: Record<string, any>, ctx: Ctx) => Promise<Record<string, any>>;
  /** Extra SQL condition always applied (e.g. "kind = 'site'"). Must reference view alias t. */
  baseWhere?: string;
}
