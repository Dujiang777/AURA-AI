/** 前端共享类型（与后端接口字段一一对应）。 */

export type ProviderKind = 'openai' | 'anthropic' | 'openai_compatible' | 'ollama';

export const KIND_LABELS: Record<ProviderKind, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  openai_compatible: 'OpenAI 兼容',
  ollama: 'Ollama（本地）',
};

export const KIND_DEFAULT_URL: Record<ProviderKind, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  openai_compatible: '',
  ollama: 'http://127.0.0.1:11434',
};

export const KIND_NEEDS_KEY: Record<ProviderKind, boolean> = {
  openai: true,
  anthropic: true,
  openai_compatible: true,
  ollama: false,
};

export interface CredentialsInfo {
  backend: string;
  available: boolean;
  service: string;
}

export interface FeatureInfo {
  key: string;
  title: string;
  phase: string;
  status: 'ready' | 'planned';
}

export interface DiscussionConfig {
  default_rounds: number;
  max_rounds: number;
  max_seats: number;
  token_budget: number;
  timeout_seconds: number;
}

export interface SystemStatus {
  app: { name: string; version: string; phase: string };
  platform: { os: string; release: string; python: string };
  paths: { data_dir: string; db: string; workspace: string; artifacts: string };
  database: { ok: boolean; path: string; size_bytes?: number; tables: Record<string, number>; error?: string };
  security: { auth: string; bind: string; port: number; cors_origins: string[]; max_file_size_mb: number };
  credentials: CredentialsInfo;
  discussion: DiscussionConfig;
  features: FeatureInfo[];
}

export interface Provider {
  id: string;
  name: string;
  kind: ProviderKind;
  base_url: string;
  default_model: string;
  fallback_models: string[];
  enabled: boolean;
  is_default: boolean;
  has_key: boolean;
  key_hint: string;
  api_key_ref: string;
  last_test_status: string;
  last_test_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface ProviderTestResult {
  ok: boolean;
  code?: string;
  message?: string;
  latency_ms?: number;
  reply?: string;
  model?: string;
  prompt_tokens?: number;
  completion_tokens?: number;
}

export interface ProviderPayload {
  name: string;
  kind: ProviderKind;
  base_url: string;
  default_model: string;
  fallback_models: string[];
  api_key?: string;
  enabled?: boolean;
  is_default?: boolean;
}

export interface ConversationSummary {
  id: string;
  title: string;
  mode: string;
  model_provider_id: string | null;
  model_name: string;
  pinned: boolean;
  created_at: number;
  updated_at: number;
  // 以下三项仅列表接口（含摘要）一定返回；创建 / 更新 / SSE 事件里的会话对象可能不带
  message_count?: number;
  last_message_preview?: string;
  last_message_role?: string;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  parent_id: string | null;
  role: 'user' | 'assistant' | 'system' | 'agent' | string;
  agent_id?: string | null;
  content: string;
  content_type: string;
  token_in: number;
  token_out: number;
  created_at: number;
  updated_at: number;
}

export interface ChatStartEvent {
  type: 'start';
  conversation: ConversationSummary;
  user_message: ChatMessage | null;
  assistant_message_id: string;
  provider_id: string;
  provider_name: string;
  model: string;
  regenerated_from: string | null;
}

export interface ChatDeltaEvent {
  type: 'delta';
  text: string;
}

export interface ChatDoneEvent {
  type: 'done';
  message: ChatMessage;
  conversation: ConversationSummary;
  usage: { prompt_tokens: number; completion_tokens: number };
  finish_reason: string;
}

export interface ChatErrorEvent {
  type: 'error';
  code: string;
  message: string;
  partial_message: ChatMessage | null;
}

export type ChatEvent = ChatStartEvent | ChatDeltaEvent | ChatDoneEvent | ChatErrorEvent;

export interface ModelOption {
  providerId: string;
  providerName: string;
  model: string;
  isDefaultProvider: boolean;
  enabled: boolean;
}

/** 把供应商列表展开成可选模型列表（默认模型 + 备用模型）。 */
export function buildModelOptions(providers: Provider[]): ModelOption[] {
  const out: ModelOption[] = [];
  const sorted = [...providers].sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.created_at - b.created_at);
  for (const p of sorted) {
    const models = [p.default_model, ...p.fallback_models].filter(Boolean);
    for (const model of Array.from(new Set(models))) {
      out.push({ providerId: p.id, providerName: p.name, model, isDefaultProvider: p.is_default, enabled: p.enabled });
    }
  }
  return out;
}

// --------------------------------------------------------------------------- 阶段三：多智能体任务

export type TaskStatus =
  | 'queued'
  | 'analyzing'
  | 'discussing'
  | 'drafting'
  | 'paused'
  | 'awaiting_approval'
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'failed';

export interface PlanStep {
  id: string;
  title: string;
  detail: string;
  owner: string;
  depends_on: string[];
  tools: string[];
  estimated_tokens: number;
  risk: 'low' | 'medium' | 'high' | string;
}

export interface PlanCost {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  budget: number;
  model_calls: number;
}

export interface TaskPlan {
  goal: string;
  summary: string;
  steps: PlanStep[];
  deliverables: string[];
  risks: string[];
  required_permissions: string[];
  open_disagreements: string[];
  revision: number;
  degraded: boolean;
  stop_reason: string;
  cost: PlanCost;
}

export interface TaskCost {
  tokens_used?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  budget?: number;
  model_calls?: number;
  max_rounds?: number;
  seats?: string[];
  revision?: number;
}

export interface TaskResult {
  revision?: number;
  approval_id?: string;
  degraded?: boolean;
  stop_reason?: string;
  approved_at?: number;
  rejected_at?: number;
  decision_note?: string;
  rework_note?: string;
  max_rounds?: number;
  token_budget?: number;
  timeout_seconds?: number;
}

export interface TaskInfo {
  id: string;
  conversation_id: string | null;
  project_id?: string | null;
  goal: string;
  complexity: string;
  status: TaskStatus;
  plan: TaskPlan | null;
  result: TaskResult | null;
  cost: TaskCost;
  error: string;
  created_at: number;
  updated_at: number;
}

export interface ApprovalInfo {
  id: string;
  task_id: string | null;
  action: string;
  target: string;
  reason: string;
  risk_level: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | string;
  requested_by: string;
  decided_by: string;
  decided_at: number | null;
  decision_note: string;
  created_at: number;
  updated_at: number;
}

export interface TaskEvent {
  seq: number;
  type: string;
  task_id: string;
  payload: Record<string, any>;
  created_at: number;
}

export interface AgentInfo {
  id: string;
  key: string;
  name: string;
  role: string;
  description: string;
  system_prompt: string;
  model_provider_id: string | null;
  model_name: string;
  tool_allowlist: string[];
  enabled: boolean;
  builtin: boolean;
}

export interface SupervisorDecision {
  complexity: 'simple' | 'complex' | string;
  reason: string;
  focus: string;
  seats: { key: string; name: string }[];
  rounds: number;
  provider_name?: string;
  model?: string;
}

export interface TaskProgress {
  round: number;
  roundLabel: string;
  activeAgent: string | null;
  spoken: Record<string, number>;
  seats: { key: string; name: string }[];
}

export interface TaskLogEntry {
  seq: number;
  type: string;
  text: string;
  created_at: number;
}

/** 右侧任务面板需要的任务视图（由 ChatView 组装并上抛，回调直接指向当前会话的操作）。 */
export interface TaskViewState {
  task: TaskInfo;
  approval: ApprovalInfo | null;
  decision: SupervisorDecision | null;
  progress: TaskProgress;
  log: TaskLogEntry[];
  deciding: boolean;
  onDecide: (decision: 'approve' | 'reject' | 'rework', note: string) => Promise<void>;
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onCancel: () => Promise<void>;
}

export const ACTIVE_TASK_STATUSES: TaskStatus[] = ['queued', 'analyzing', 'discussing', 'drafting'];
export const TERMINAL_TASK_STATUSES: TaskStatus[] = ['approved', 'rejected', 'cancelled', 'failed'];
export const ROUND_LABELS: Record<string, string> = { 'agent.r0': '独立分析', 'agent.r1': '交叉质询', 'agent.r2': '收敛表态' };
export const RISK_LABELS: Record<string, string> = { low: '低风险', medium: '中风险', high: '高风险' };
export const PERMISSION_LABELS: Record<string, string> = {
  read_files: '读取文件',
  write_files: '写入文件',
  run_terminal: '运行终端命令',
  browser: '浏览器操作',
  network: '访问网络',
  mcp: 'MCP 工具',
};
export const TASK_STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  analyzing: '总指挥分析中',
  discussing: '讨论室讨论中',
  drafting: '总指挥起草方案',
  paused: '已暂停',
  awaiting_approval: '等待审批',
  approved: '已批准',
  rejected: '已拒绝',
  cancelled: '已取消',
  failed: '任务失败',
};
