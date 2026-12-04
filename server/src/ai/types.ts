import type { AuthCtx } from '../auth/context.js';
import type { AiSettings } from './settings.js';

/** A link to a record the assistant used. Timestamps are evidence freshness (updated_at / last_seen …). */
export interface Citation {
  label: string;
  resource?: string;
  id?: string;
  href?: string;
  timestamp?: string | null;
}

export interface FactItem { text: string; citations?: Citation[] }
export interface SuggestionItem { text: string; prompt?: string; href?: string }
export interface ToolActivityItem {
  id: string;
  name: string;
  summary: string;
  status: 'running' | 'ok' | 'error' | 'denied' | 'timeout';
  durationMs?: number;
  resultSummary?: string;
}

export interface ActionCard {
  id: string;
  kind: string;
  intent: string;
  records: Citation[];
  reason: string | null;
  expected_effect: string | null;
  required_permission: string;
  approval_required: boolean;
  status: string;
  verification: string | null;
  result?: unknown;
  approval?: { id: string; ref: string; status: string } | null;
  created_at?: string;
}

export type Block =
  | { type: 'meta'; mode: 'llm' | 'deterministic'; label: string; model?: string; promptVersion?: string; confidence?: 'high' | 'medium' | 'low' }
  | { type: 'facts'; title?: string; items: FactItem[] }
  | { type: 'suggestions'; title?: string; items: SuggestionItem[] }
  | { type: 'limitations'; items: string[] }
  | { type: 'citations'; items: Citation[] }
  | { type: 'actions'; items: ActionCard[] }
  | { type: 'tool_activity'; items: ToolActivityItem[] }
  | { type: 'notice'; tone: 'info' | 'warn' | 'danger'; title: string; text: string };

export interface TurnContext {
  path?: string;
  title?: string;
  record?: { type: string; id: string; label?: string } | null;
  attachments?: { type: string; id: string; label?: string }[];
  filters?: Record<string, unknown>;
}

/** Everything a tool needs. Tools always execute with the requesting user's principal. */
export interface ToolEnv {
  auth: AuthCtx;
  settings: AiSettings;
  conversationId: string;
  signal: AbortSignal;
  /** Records seen during this turn — the only records the answer may cite. */
  seen: Map<string, Citation>;
  actions: ActionCard[];
}

export interface ToolResult {
  /** Data handed to the model / deterministic composer (already sanitised). */
  data: unknown;
  /** Short, non-sensitive summary for the activity list and audit. */
  summary: string;
  citations?: Citation[];
  limitations?: string[];
}

export type Emit = (event: string, data: unknown) => void;
