export interface Citation { label: string; resource?: string; id?: string; href?: string; timestamp?: string | null }
export interface FactItem { text: string; citations?: Citation[] }
export interface SuggestionItem { text: string; prompt?: string; href?: string }
export interface ToolActivityItem {
  id: string; name: string; summary: string; status: 'running' | 'ok' | 'error' | 'denied' | 'timeout'; durationMs?: number; resultSummary?: string;
}
export interface ActionCardData {
  id: string; kind: string; intent: string; records: Citation[]; reason: string | null; expected_effect: string | null; required_permission: string;
  approval_required: boolean; status: string; verification: string | null; result?: any; approval?: { id: string; ref: string; status: string } | null;
  created_at?: string;
  permissions?: { approve: boolean; reject: boolean; execute: boolean; cancel: boolean; hasPermission: boolean };
}

export type Block =
  | { type: 'meta'; mode: 'llm' | 'deterministic'; label: string; model?: string; promptVersion?: string; confidence?: 'high' | 'medium' | 'low' }
  | { type: 'facts'; title?: string; items: FactItem[] }
  | { type: 'suggestions'; title?: string; items: SuggestionItem[] }
  | { type: 'limitations'; items: string[] }
  | { type: 'citations'; items: Citation[] }
  | { type: 'actions'; items: ActionCardData[] }
  | { type: 'tool_activity'; items: ToolActivityItem[] }
  | { type: 'notice'; tone: 'info' | 'warn' | 'danger'; title: string; text: string }
  | { type: 'context'; path?: string; title?: string; record?: { type: string; id: string; label?: string } | null; attachments?: { type: string; id: string; label?: string }[] };

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  blocks: Block[];
  feedback?: 'up' | 'down' | null;
  created_at?: string;
  pending?: boolean;
}

export interface AiConversation { id: string; title: string; created_at: string; updated_at: string; message_count?: number; preview?: string; messages?: AiMessage[]; running?: boolean }

export interface AiStatus {
  enabled: boolean; permitted: boolean; reason: string | null; code: string | null; canWrite: boolean;
  mode: 'llm' | 'deterministic'; modeReason: string | null; label: string; provider: string; model: string; promptVersion: string; actionApproval: string;
  usage: { today: { requests: number; limit: number | null; costUsd: number }; month: { costUsd: number; budgetUsd: number | null; tokens: number } } | null;
  limitReached: boolean; budgetReached: boolean; tools: string[]; permittedCategories: string[]; permittedModules: string[];
  resources: { name: string; label: string; plural: string }[]; retentionDays: number;
}

export interface TurnContext {
  path?: string; title?: string;
  record?: { type: string; id: string; label?: string } | null;
  attachments?: { type: string; id: string; label?: string }[];
  filters?: Record<string, unknown>;
}
