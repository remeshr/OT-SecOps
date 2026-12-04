export type Period = '7d' | '30d' | '90d' | '12m';
export type Comparison = 'previous' | 'yoy' | 'none';
export type WidgetSize = 'sm' | 'md' | 'lg' | 'xl';

export interface Kpi {
  key: string;
  label: string;
  value: number | null;
  unit?: '%' | '';
  definition: string;
  drilldown: string;
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
  denominator?: number;
  module: string;
}

export interface PostureComponent { key: string; label: string; weight: number; score: number | null; numerator: number; denominator: number; explanation: string }
export interface Posture { score: number | null; components: PostureComponent[]; excluded: string[]; method: string }

export interface CollectorInfo { id: string; name: string; status: string; lastHeartbeat: string | null; isDemo: boolean; site: string | null }

export interface DashboardData {
  generatedAt: string;
  period: { key: Period; days: number; from: string; to: string };
  comparison: { key: Comparison; date: string | null };
  kpis: Kpi[];
  posture: Posture;
  days: string[];
  series: Record<string, (number | null)[]>;
  deltas: Record<string, { value: number | null; current: number | null; previous: number | null; previousDay: string | null; reason?: string }>;
  snapshots: { recordedDays: number; firstDay: string | null; lastDay: string | null; scoped: boolean };
  freshness: {
    collectors: number; online: number; stale: CollectorInfo[]; list: CollectorInfo[]; demo: boolean; demoCount: number;
    lastObservation: string | null; sites: number; sitesCovered: number;
  };
  widgets: Record<string, any>;
}

export interface LayoutItem { widget: string; size?: WidgetSize }
export interface SavedLayout { id: string; name: string; preset: string | null; layout: LayoutItem[]; is_default: boolean; updated_at: string }
