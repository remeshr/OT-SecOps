import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';

export interface RiskModel { likelihood: string[]; impact: string[]; thresholds: { critical: number; high: number; medium: number }; safetyReviewThreshold: number; configured: boolean }
export interface RiskRow {
  id: string; ref: string; title: string; statement: string; category: string; site_id?: string; site_name?: string; threat_scenario?: string;
  likelihood: number; impact: number; inherent_score: number; residual_likelihood?: number | null; residual_impact?: number | null; residual_score?: number | null;
  rating: string; existing_controls?: string; safety_impact?: number | null; production_impact?: number | null; environmental_impact?: number | null; business_impact?: number | null;
  safety_review_status: string; safety_reviewer_name?: string; safety_review_notes?: string; owner_id?: string; owner_name?: string; review_date?: string;
  review_overdue?: boolean; treatment: string; status: string; acceptance_expiry?: string; asset_count: number; created_at: string; updated_at: string;
}
export interface Cell { l: number; i: number; n: number }
export interface RiskSummary {
  model: RiskModel;
  heatmap: { inherent: Cell[]; residual: Cell[] };
  byRating: { key: string; n: number }[]; byStatus: { key: string; n: number }[]; byTreatment: { key: string; n: number }[];
  byCategory: { key: string; n: number; avg_score: number }[];
  impacts: { dim: string; level: number | null; n: number }[];
  trend: { month: string; risks: number; inherent_avg: number; residual_avg: number; inherent_total: number; residual_total: number }[];
  counts: Record<string, number>;
  refreshedAt: string;
}

export const DEFAULT_MODEL: RiskModel = {
  likelihood: ['Rare', 'Unlikely', 'Possible', 'Likely', 'Almost certain'], impact: ['Negligible', 'Minor', 'Moderate', 'Major', 'Severe'],
  thresholds: { critical: 15, high: 10, medium: 5 }, safetyReviewThreshold: 3, configured: false,
};

export function useRiskModel() {
  return useQuery({ queryKey: ['risks', 'model'], queryFn: () => get<RiskModel>('/risks/model'), staleTime: 5 * 60_000 });
}
export function useRiskSummary() {
  return useQuery({ queryKey: ['r', 'risks', 'summary'], queryFn: () => get<RiskSummary>('/risks/summary') });
}

export function ratingFor(score: number | null | undefined, m: RiskModel) {
  if (score === null || score === undefined) return null;
  if (score >= m.thresholds.critical) return 'critical';
  if (score >= m.thresholds.high) return 'high';
  if (score >= m.thresholds.medium) return 'medium';
  return 'low';
}

export const IMPACT_DIMS = [
  { key: 'safety_impact', label: 'Safety' },
  { key: 'production_impact', label: 'Production' },
  { key: 'environmental_impact', label: 'Environmental' },
  { key: 'business_impact', label: 'Business' },
] as const;

/** Date-only values arrive as midnight UTC timestamps; keep the calendar day. */
export const dayOf = (v?: string | null) => (v ? String(v).slice(0, 10) : '');
