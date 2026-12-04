import type { FieldDef } from './types.js';

type O = Partial<FieldDef>;
const F = (label: string, type: FieldDef['type'], o: O = {}): FieldDef => ({ label, type, sort: true, ...o });

export const text = (label: string, o: O = {}) => F(label, 'text', o);
export const long = (label: string, o: O = {}) => F(label, 'longtext', { sort: false, ...o });
export const num = (label: string, o: O = {}) => F(label, 'number', o);
export const int = (label: string, o: O = {}) => F(label, 'integer', o);
export const date = (label: string, o: O = {}) => F(label, 'date', { filter: true, ...o });
export const dt = (label: string, o: O = {}) => F(label, 'datetime', { filter: true, ...o });
export const bool = (label: string, o: O = {}) => F(label, 'bool', { filter: true, ...o });
export const en = (label: string, values: readonly string[], o: O = {}) => F(label, 'enum', { enum: values, filter: true, ...o });
export const ref = (label: string, resource: string, labelField: string, o: O = {}) =>
  F(label, 'ref', { ref: resource, labelField, filter: true, sort: false, ...o });
export const arr = (label: string, arrayOf: 'text' | 'uuid' | 'integer' = 'text', o: O = {}) => F(label, 'array', { arrayOf, sort: false, ...o });
export const json = (label: string, o: O = {}) => F(label, 'json', { sort: false, noExport: true, ...o });
/** Computed/label column from the view (read-only). */
export const lbl = (label: string, o: O = {}) => F(label, 'text', { search: true, ...o });

export const W = { write: true } as const;
export const WF = { write: true, filter: true } as const;
export const WR = { write: true, required: true } as const;

export const SEVERITY = ['critical', 'high', 'medium', 'low', 'info'] as const;
export const SEV4 = ['critical', 'high', 'medium', 'low'] as const;
export const CRITICALITY = ['critical', 'high', 'medium', 'low', 'unknown'] as const;
export const MFA = ['enforced', 'enabled', 'not_supported', 'disabled', 'unknown'] as const;
export const PRIVILEGE = ['administrator', 'engineer', 'operator', 'viewer', 'service'] as const;
export const BACKUP_TYPE = ['configuration', 'system_image', 'project_file', 'database', 'firmware'] as const;

export const site = (o: O = {}) => ref('Site', 'sites', 'site_name', { write: true, ...o });
export const siteName = () => lbl('Site', { filter: false });
export const owner = (label = 'Owner', o: O = {}) => ref(label, 'users', 'owner_name', { write: true, ...o });
export const ownerName = (label = 'Owner') => lbl(label, { search: false });
