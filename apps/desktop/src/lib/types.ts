/** 前端共享类型（与后端接口字段一一对应）。 */

export type ProviderKind = 'openai' | 'anthropic' | 'gemini' | 'openai_compatible' | 'ollama';

export const KIND_LABELS: Record<ProviderKind, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Google Gemini',
  openai_compatible: 'OpenAI 兼容',
  ollama: 'Ollama（本地）',
};

export const KIND_DEFAULT_URL: Record<ProviderKind, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openai_compatible: '',
  ollama: 'http://127.0.0.1:11434',
};

export const KIND_NEEDS_KEY: Record<ProviderKind, boolean> = {
  openai: true,
  anthropic: true,
  gemini: true,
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

export interface DebateLimits {
  default_rounds: number;
  max_rounds: number;
  max_participants: number;
  token_budget: number;
  timeout_seconds: number;
  cost_budget: number;
}

export interface SystemStatus {
  app: { name: string; version: string; phase: string };
  platform: { os: string; release: string; python: string };
  paths: { data_dir: string; db: string; workspace: string; artifacts: string };
  database: { ok: boolean; path: string; size_bytes?: number; tables: Record<string, number>; error?: string };
  security: { auth: string; bind: string; port: number; cors_origins: string[]; max_file_size_mb: number };
  credentials: CredentialsInfo;
  discussion: DiscussionConfig;
  debate?: DebateLimits;
  features: FeatureInfo[];
}

export interface PricingConfig {
  input_per_mtok?: number;
  output_per_mtok?: number;
  currency?: string;
}

export interface ModelCapabilities {
  chat?: boolean;
  stream?: boolean;
  usage?: boolean;
  tools?: boolean;
  structured_output?: boolean;
  [key: string]: boolean | undefined;
}

export interface ModelCatalogItem {
  id: string;
  provider_id: string;
  model_id: string;
  label: string;
  context_window: number;
  input_price: number;
  output_price: number;
  currency: string;
  capabilities: ModelCapabilities;
  source: string;
  enabled: boolean;
  is_default: boolean;
}

export interface VendorPreset {
  key: string;
  label: string;
  kind: ProviderKind;
  base_url: string;
  models: string[];
  needs_key: boolean;
}

export interface FetchModelsResult {
  ok: boolean;
  code?: string;
  message?: string;
  fetched?: number;
  added?: number;
  models?: ModelCatalogItem[];
}

export interface Provider {
  id: string;
  name: string;
  kind: ProviderKind;
  vendor?: string;
  base_url: string;
  default_model: string;
  fallback_models: string[];
  pricing?: PricingConfig;
  capabilities?: ModelCapabilities;
  models?: ModelCatalogItem[];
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
  vendor?: string;
  base_url: string;
  default_model: string;
  fallback_models: string[];
  pricing?: PricingConfig;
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
  workspace_dir?: string;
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
  routeLock?: string;
  providerId: string;
  vendor?: string;
  providerName: string;
  model: string;
  isDefaultProvider: boolean;
  enabled: boolean;
}

/** 把供应商列表展开成可选模型列表（默认模型 + 备用模型 + 模型目录中启用的模型）。 */
export function buildModelOptions(providers: Provider[]): ModelOption[] {
  const out: ModelOption[] = [];
  const sorted = [...providers].sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.created_at - b.created_at);
  for (const p of sorted) {
    const catalog = (p.models ?? []).filter((m) => m.enabled !== false).map((m) => m.model_id);
    const disabled = new Set((p.models ?? []).filter(m => m.enabled === false).map(m => m.model_id));
    const models = [p.default_model, ...p.fallback_models, ...catalog].filter(m => m && !disabled.has(m));
    for (const model of Array.from(new Set(models))) {
      out.push({ providerId: p.id, providerName: p.name, vendor: p.vendor || p.kind, model, isDefaultProvider: p.is_default, enabled: p.enabled });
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
  | 'executing'
  | 'awaiting_tool_approval'
  | 'completed'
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
  execution?: ExecutionState | null;
}

export interface ExecutionStepState {
  id: string;
  title: string;
  risk: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'awaiting_approval' | string;
  tool_calls: {
    tool: string;
    ok?: boolean;
    preview?: string;
    error?: string;
    risk?: string;
    awaiting_approval?: boolean;
    approval_id?: string;
  }[];
  note: string;
}

export interface ExecutionState {
  status: string;
  started_at?: number;
  finished_at?: number;
  error?: string;
  steps: ExecutionStepState[];
  pending_tool_call_id?: string;
  pending_approval_id?: string;
}

export interface ToolCatalogItem {
  name: string;
  description: string;
  risk: string;
  permission: string;
  parameters: string[];
}

export interface ToolPermissionInfo {
  key: string;
  title: string;
  tools: string[];
  status: string;
  note?: string;
}

export interface ToolCallRecord {
  id: string;
  task_id: string | null;
  step_id: string;
  agent_id: string | null;
  tool_name: string;
  args: Record<string, unknown>;
  result: Record<string, unknown> | null;
  status: string;
  risk_level: string;
  approval_id: string | null;
  error: string;
  duration_ms: number;
  created_at: number;
  updated_at: number;
}

export interface ToolApprovalRecord {
  id: string;
  task_id: string | null;
  tool_call_id: string | null;
  action: string;
  target: string;
  reason: string;
  risk_level: string;
  status: string;
  requested_by: string;
  decided_by: string;
  decided_at: number | null;
  decision_note: string;
  created_at: number;
  updated_at: number;
  expires_at: number;
  ttl_minutes: number;
}

export interface ToolCatalog {
  tools: ToolCatalogItem[];
  permissions: ToolPermissionInfo[];
  risk_levels: { key: string; title: string; note: string }[];
  command_policy: { executable: string; decision: string; risk: string; note: string }[];
  workspace_root: string;
  max_file_size_mb: number;
  approval_ttl_minutes: number;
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
  syncError: boolean;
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

export const ACTIVE_TASK_STATUSES: TaskStatus[] = [
  'queued',
  'analyzing',
  'discussing',
  'drafting',
  'executing',
  'awaiting_tool_approval',
];
export const TERMINAL_TASK_STATUSES: TaskStatus[] = ['completed', 'rejected', 'cancelled', 'failed'];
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
  pending: '待执行',
  running: '运行中',
  skipped: '已跳过',
  success: '成功',
  blocked: '已拦截',
  expired: '已过期',
  queued: '排队中',
  analyzing: '总指挥分析中',
  discussing: '讨论室讨论中',
  drafting: '总指挥起草方案',
  paused: '已暂停',
  awaiting_approval: '等待审批',
  approved: '已批准',
  executing: '工具执行中',
  awaiting_tool_approval: '等待工具审批',
  completed: '已完成',
  rejected: '已拒绝',
  cancelled: '已取消',
  failed: '任务失败',
};

// --------------------------------------------------------------------------- 升级：多模型讨论模式

export type DebateStatus = 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
export type DebateStageKey = 'independent' | 'cross_review' | 'revise' | 'review' | 'done' | '';
export type ParticipantStatus =
  | 'idle'
  | 'queued'
  | 'thinking'
  | 'streaming'
  | 'reviewing'
  | 'challenging'
  | 'revising'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'waiting_approval'
  | 'removed'
  | string;

export interface DebateOptions {
  notes?: {text:string;round:number;stage:string;at:number}[];
  tallies?: {round:number;totals:Record<string,number>;votes:Record<string,string>;out:string[]}[];
  rounds?: number;
  token_budget?: number;
  timeout_seconds?: number;
  cost_budget?: number;
  reviewer_participant_id?: string;
  [key: string]: unknown;
}

export interface DebateCost {
  tokens_used?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  model_calls?: number;
  cost?: number;
  cost_budget?: number;
  currency?: string;
  pricing_configured?: boolean;
  budget?: number;
  rounds?: number;
}

export interface DebateSession {
  id: string;
  conversation_id: string | null;
  goal: string;
  status: DebateStatus;
  stage: DebateStageKey;
  round: number;
  rounds: number;
  options: DebateOptions;
  conclusion: DebateConclusion | null;
  cost: DebateCost;
  error: string;
  created_at: number;
  updated_at: number;
  participants?: DebateParticipant[];
}

export interface DebateParticipant {
  id: string;
  session_id: string;
  position: number;
  provider_id: string;
  provider_name: string;
  vendor: string;
  model: string;
  display_name: string;
  status: ParticipantStatus;
  stage: string;
  round: number;
  tokens_used: number;
  prompt_tokens: number;
  completion_tokens: number;
  calls: number;
  cost: number;
  last_latency_ms: number;
  error: string;
  created_at: number;
  updated_at: number;
}

export interface DebateReview {
  target_participant_id: string;
  target_label: string;
  strengths: string[];
  weaknesses: string[];
  omissions: string[];
  risks: string[];
  adoptable: string[];
}

export interface DebateMessage {
  id: string;
  session_id: string;
  participant_id: string;
  participant_label: string;
  round: number;
  stage: string;
  kind: 'analysis' | 'review' | 'revision' | 'final' | string;
  content: string;
  structured: {
    parsed: boolean;
    repaired?: boolean;
    reviews?: DebateReview[];
    historical_opinions?: Pick<DebateOpinion, 'target_label' | 'kind' | 'claim' | 'rationale' | 'severity'>[];
    change_summary?: string;
    accepted?: number;
    rejected?: number;
  } | null;
  token_in: number;
  token_out: number;
  duration_ms: number;
  seq: number;
  created_at: number;
}

export interface DebateOpinion {
  id: string;
  session_id: string;
  round: number;
  from_participant_id: string;
  from_label: string;
  target_participant_id: string;
  target_label: string;
  kind: string;
  claim: string;
  rationale: string;
  severity: string;
  accepted: boolean | null;
  response: string;
  created_at: number;
  updated_at: number;
}

export interface DebateRevision {
  id: string;
  session_id: string;
  participant_id: string;
  participant_label: string;
  round: number;
  original_content: string;
  revised_content: string;
  accepted: { opinion_id: string; claim: string; reason: string }[];
  rejected: { opinion_id: string; claim: string; reason: string }[];
  change_summary: string;
  created_at: number;
}

export interface DebateConclusion {
  id: string;
  session_id: string;
  reviewer_participant_id: string;
  reviewer_label: string;
  summary: string;
  consensus: string[];
  disagreements: { topic: string; positions: { model: string; stance: string }[]; reason: string }[];
  tradeoffs: string[];
  risks: string[];
  recommendation: { choice?: string; reason?: string; alternatives?: string[] };
  tasks: { title: string; detail: string; priority: string }[];
  degraded: boolean;
  stop_reason: string;
  created_at: number;
}

export interface DebateDetail {
  session: DebateSession;
  participants: DebateParticipant[];
  messages: DebateMessage[];
  opinions: DebateOpinion[];
  revisions: DebateRevision[];
  conclusion: DebateConclusion | null;
}

export interface DebateEvent {
  seq: number;
  type: string;
  session_id: string;
  payload: Record<string, any>;
  created_at: number;
}

export interface DebateLogEntry {
  seq: number;
  type: string;
  text: string;
  tone: 'info' | 'ok' | 'warn' | 'danger' | 'accent';
  created_at: number;
}

export const DEBATE_STAGE_LABELS: Record<string, string> = {
  independent: '独立分析',
  cross_review: '交叉阅读',
  revise: '修改方案',
  review: '最终评审',
  done: '已完成',
  '': '准备中',
};

export const DEBATE_STAGE_SHORT: Record<string, string> = {
  independent: '独立分析',
  cross_review: '交叉质疑',
  revise: '修改方案',
  review: '最终评审',
  done: '完成',
};

export const DEBATE_STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '进行中',
  paused: '已暂停',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

export const PARTICIPANT_STATUS_LABELS: Record<string, string> = {
  idle: '待命',
  queued: '排队中',
  thinking: '思考中',
  streaming: '生成中',
  reviewing: '评审中',
  challenging: '提出异议',
  revising: '修改方案',
  completed: '已完成',
  failed: '调用失败',
  cancelled: '已取消',
  waiting_approval: '等待批准',
  removed: '已移出',
};

export const OPINION_KIND_LABELS: Record<string, string> = {
  factual_error: '事实错误',
  logical_error: '逻辑错误',
  technical_disagreement: '技术分歧',
  preference: '个人偏好',
  acceptable_alternative: '可接受的不同方案',
};

export const SEVERITY_LABELS: Record<string, string> = { high: '高', medium: '中', low: '低' };
export const DEBATE_ACTIVE_STATUSES: DebateStatus[] = ['queued', 'running', 'paused'];
export const DEBATE_TERMINAL_STATUSES: DebateStatus[] = ['completed', 'failed', 'cancelled'];

// --------------------------------------------------------------------------- 阶段五：项目 / 知识库 / 记忆 / 数据 / 任务树

export interface ProjectCounts {
  documents: number;
  chunks: number;
}

export interface ProjectInfo {
  id: string;
  name: string;
  goal: string;
  description: string;
  workspace_dir: string;
  status: 'active' | 'archived' | string;
  created_at: number;
  updated_at: number;
  counts: ProjectCounts;
}

export interface DocumentInfo {
  id: string;
  project_id: string | null;
  title: string;
  mime: string;
  path: string;
  sha256: string;
  size_bytes: number;
  chunk_count: number | null;
  created_at: number;
  updated_at: number;
}

export interface ChunkInfo {
  id: string;
  document_id: string;
  ordinal: number;
  text: string;
  chars: number;
}

export interface SearchHit {
  chunk_id: string;
  document_id: string;
  title: string;
  project_id: string | null;
  ordinal: number;
  score: number;
  hits: string[];
  snippet: string;
}

export type MemoryScope = 'conversation' | 'task' | 'project' | 'user';
export type MemoryKind = 'fact' | 'preference' | 'decision' | 'context';

export interface MemoryInfo {
  id: string;
  scope: MemoryScope;
  scope_id: string;
  kind: MemoryKind;
  content: string;
  source: 'user' | 'agent' | string;
  pinned: boolean;
  created_at: number;
  updated_at: number;
}

export const MEMORY_KIND_LABELS: Record<string, string> = {
  fact: '事实',
  preference: '偏好',
  decision: '决策',
  context: '上下文',
};

export const MEMORY_SCOPE_LABELS: Record<string, string> = {
  conversation: '会话',
  task: '任务',
  project: '项目',
  user: '用户偏好',
};

export interface DataBackupInfo {
  name: string;
  size_bytes: number;
  mtime?: number;
  path?: string;
}

export interface DataOverview {
  counts: Record<string, number>;
  db_bytes: number;
  data_dir: string;
  backups: DataBackupInfo[];
  clear_domains: { key: string; label: string }[];
}

export interface TaskTreeNode {
  id: string;
  title: string;
  detail: string;
  risk: string;
  depends_on: string[];
  tools: string[];
  status: string;
  note: string;
  /** 阶段七：手动跳过标记（skipped / 空）；执行器读取此字段决定是否跳过 */
  manual_status?: string;
  tool_calls: {
    id: string;
    tool_name: string;
    status: string;
    risk_level: string;
    error: string;
    duration_ms: number | null;
    created_at: number;
  }[];
}

export interface TaskTree {
  goal: string;
  status: string;
  execution_status: string;
  started_at: number | null;
  finished_at: number | null;
  nodes: TaskTreeNode[];
  loose_tool_calls: TaskTreeNode['tool_calls'];
  counts: { steps: number; tool_calls: number; completed: number; failed: number; skipped: number; pending: number; running: number };
}

// --------------------------------------------------------------------------- 阶段六：环境检测

export type WebView2Status = 'installed' | 'missing' | 'unknown' | 'not_applicable';

export interface EnvironmentInfo {
  webview2: { status: WebView2Status; version: string | null; source: string; hint: string };
  runtime: { packaged: boolean; python: string; executable: string; os: string };
  paths: {
    data_dir: string;
    data_dir_writable: boolean;
    db: string;
    db_exists: boolean;
    workspace: string;
    artifacts: string;
  };
  network: { host: string; port: number; loopback_only: boolean };
  credentials: { backend: string; available: boolean; service: string };
  database: Record<string, number | string | boolean | null>;
}

export interface WorkspaceEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  size_bytes: number;
  depth: number;
}

export interface WorkspaceOverview {
  root: string;
  exists: boolean;
  writable: boolean;
  entry_count: number;
  truncated: boolean;
  entries: WorkspaceEntry[];
  backups: { name: string; size_bytes: number; mtime: number }[];
  file_tool_calls: {
    id: string;
    tool_name: string;
    status: string;
    risk_level: string;
    duration_ms: number;
    error: string;
    created_at: number;
  }[];
  note: string;
}

// ---------------------------------------------------------------------- 阶段七：附件 / 工作区 / 工作流

export interface AttachmentInfo {
  name: string;
  text: string;
  chars: number;
  mime: string;
}

export interface WorkspaceBrowse {
  path: string;
  parent: string;
  dirs: string[];
  quick: { label: string; path: string }[];
  default_root: string;
}

export interface ExtractResult {
  title: string;
  mime: string;
  content: string;
  chars: number;
  truncated: boolean;
}

export interface WorkflowStepSpec {
  skill?: string;
  key: string;
  name: string;
  agent_key: string;
  prompt: string;
  depends_on: string[];
}

export interface WorkflowInfo {
  id: string;
  name: string;
  description: string;
  steps: WorkflowStepSpec[];
  builtin: boolean;
  created_at: number;
  updated_at: number;
}

export interface WorkflowRunStepInfo {
  id: string;
  step_key: string;
  ordinal: number;
  name: string;
  agent_key: string;
  status: string;
  output: string;
  error: string;
  prompt?: string;
  started_at: number | null;
  finished_at: number | null;
}

export interface WorkflowRunInfo {
  id: string;
  workflow_id: string;
  goal: string;
  status: string;
  error: string;
  result: { tokens?: { prompt: number; completion: number; calls: number }; outputs?: Record<string, string> };
  started_at: number | null;
  finished_at: number | null;
  created_at: number;
  updated_at: number;
  steps?: WorkflowRunStepInfo[];
}

// --------------------------------------------------------------------------- MCP 管理（增量）

export interface McpTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface McpResource {
  uri: string;
  name: string;
  description: string;
  mime_type: string;
}

export interface McpServer {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command: string;
  args: string[];
  env_keys: string[];
  url: string;
  enabled: boolean;
  tools: McpTool[];
  resources: McpResource[];
  tool_count: number;
  last_status: '' | 'ok' | 'error';
  last_error: string;
  last_checked_at: number | null;
  summary: string;
  created_at: number;
  updated_at: number;
}

export interface McpServerPayload {
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  enabled?: boolean;
}

export interface McpTestResult {
  ok: boolean;
  error: string;
  protocol_version: string;
  server: McpServer;
}
