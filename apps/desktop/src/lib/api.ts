/**
 * 后端访问层。
 * - 开发环境：请求同源 /api，由 Vite 代理注入令牌（页面里没有令牌）
 * - Tauri 环境：动态 import @tauri-apps/api，经 IPC 取端口与令牌后直连 127.0.0.1
 */
import type { ChatEvent, DebateEvent, SystemStatus, TaskEvent } from './types';
import { sessionToken } from './accountSession';

export type { SystemStatus } from './types';

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

interface RuntimeInfo {
  baseUrl: string;
  token: string | null;
}

let runtimePromise: Promise<RuntimeInfo> | null = null;

function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function detectRuntime(): Promise<RuntimeInfo> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const info = await invoke<{ port: number; token: string }>('get_runtime_info');
    return { baseUrl: `http://127.0.0.1:${info.port}`, token: info.token };
  }
  return { baseUrl: '', token: null };
}

function getRuntime(): Promise<RuntimeInfo> {
  if (!runtimePromise) runtimePromise = detectRuntime().catch(() => ({ baseUrl: '', token: null }));
  return runtimePromise;
}

async function authHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const rt = await getRuntime();
  const headers: Record<string, string> = { 'X-AURA-Client': 'desktop', ...extra };
  if (rt.token) headers.Authorization = `Bearer ${rt.token}`;
  const session = await sessionToken();
  if (session) headers['X-Aura-Session'] = session;
  return headers;
}

function parseErrorPayload(data: unknown): { code?: string; message?: string } | null {
  if (!data || typeof data !== 'object') return null;
  const err = (data as { error?: { code?: string; message?: string } }).error;
  return err && typeof err === 'object' ? err : null;
}

export async function request<T>(method: string, path: string, body?: unknown, timeoutMs = 8000): Promise<T> {
  const rt = await getRuntime();
  const headers = await authHeaders();
  const init: RequestInit = { method, headers, cache: 'no-store' };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  init.signal = controller.signal;
  try {
    const res = await fetch(`${rt.baseUrl}${path}`, init);
    const raw = await res.text();
    let data: unknown = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      const err = parseErrorPayload(data);
      throw new ApiError(err?.message || `请求失败（HTTP ${res.status}）`, err?.code || 'http_error', res.status);
    }
    return (raw ? data : undefined) as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError('本地服务响应超时', 'timeout', 0);
    }
    throw new ApiError('无法连接本地服务，请确认后端已启动（或 Tauri 壳已拉起 sidecar）', 'network', 0);
  } finally {
    window.clearTimeout(timer);
  }
}

export function apiGet<T>(path: string, timeoutMs = 8000): Promise<T> {
  return request<T>('GET', path, undefined, timeoutMs);
}

export function apiPost<T>(path: string, body: unknown = {}, timeoutMs = 20000): Promise<T> {
  return request<T>('POST', path, body, timeoutMs);
}

export function apiPatch<T>(path: string, body: unknown, timeoutMs = 15000): Promise<T> {
  return request<T>('PATCH', path, body, timeoutMs);
}

export function apiDelete<T>(path: string, timeoutMs = 15000): Promise<T> {
  return request<T>('DELETE', path, undefined, timeoutMs);
}

export function fetchSystemStatus(): Promise<SystemStatus> {
  return apiGet<SystemStatus>('/api/v1/system/status');
}

/** 读取 SSE 响应体：按 `\n\n` 分块，把每个 data 负载解析为 JSON 交给 onEvent。 */
async function pumpSSE<T>(res: Response, onEvent: (ev: T) => void): Promise<void> {
  if (!res.body) throw new ApiError('当前环境不支持流式响应', 'stream_unsupported', 0);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const handleBlock = (block: string) => {
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (!dataLines.length) return;
    try {
      onEvent(JSON.parse(dataLines.join('\n')) as T);
    } catch {
      /* 忽略无法解析的块，不中断流 */
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (block.trim()) handleBlock(block);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) handleBlock(buffer);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError('流式连接中断', 'stream_interrupted', 0);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
}

async function openSSE(path: string, init: { method: string; body?: unknown }, signal?: AbortSignal): Promise<Response> {
  const rt = await getRuntime();
  const headers = await authHeaders({ Accept: 'text/event-stream' });
  const requestInit: RequestInit = { method: init.method, headers, cache: 'no-store', signal };
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    requestInit.body = JSON.stringify(init.body);
  }
  let res: Response;
  try {
    res = await fetch(`${rt.baseUrl}${path}`, requestInit);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError('无法连接本地服务，请确认后端已启动', 'network', 0);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const err = parseErrorPayload(data);
    throw new ApiError(err?.message || `请求失败（HTTP ${res.status}）`, err?.code || 'http_error', res.status);
  }
  return res;
}

/**
 * 以 SSE 方式调用对话接口。每个 `data:` 负载解析为一个 ChatEvent 回调。
 * 调用方通过 AbortSignal 停止生成；中止时抛出 DOMException(AbortError)。
 */
export async function streamChat(
  path: string,
  body: unknown,
  onEvent: (ev: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await openSSE(path, { method: 'POST', body }, signal);
  await pumpSSE<ChatEvent>(res, onEvent);
}

/**
 * 订阅任务事件流（GET SSE，带 seq 可续传：after 之后只收新事件）。
 * 流在任务到达待审批 / 终态后由后端主动结束。
 */
export async function streamTaskEvents(
  taskId: string,
  after: number,
  onEvent: (ev: TaskEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await openSSE(`/api/v1/tasks/${taskId}/events?after=${Math.max(0, Math.floor(after))}`, { method: 'GET' }, signal);
  await pumpSSE<TaskEvent>(res, event => {
    onEvent(event);
    if (['execution.completed', 'task.failed', 'task.cancelled'].includes(event.type)) {
      window.dispatchEvent(new CustomEvent('aura-task-result', { detail: event.type }));
    }
  });
}

/**
 * 订阅多模型讨论事件流（GET SSE，按 seq 续传）。
 * 流在讨论进入终态（completed / failed / cancelled）且无新事件后由后端结束；
 * 断线时调用方可用最后收到的 seq 作为 after 重新订阅。
 */
export async function streamDebateEvents(
  sessionId: string,
  after: number,
  onEvent: (ev: DebateEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await openSSE(`/api/v1/debates/${sessionId}/events?after=${Math.max(0, Math.floor(after))}`, { method: 'GET' }, signal);
  await pumpSSE<DebateEvent>(res, onEvent);
}

// --------------------------------------------------------------------------- 阶段四：工具中心 / 审批

export function fetchToolCatalog(): Promise<import('./types').ToolCatalog> {
  return apiGet('/api/v1/tools/catalog');
}

export function fetchToolCalls(limit = 50): Promise<{ items: import('./types').ToolCallRecord[]; total: number }> {
  return apiGet(`/api/v1/tools/calls?limit=${limit}`);
}

export function fetchToolApprovals(status?: string): Promise<{ items: import('./types').ToolApprovalRecord[]; ttl_minutes: number }> {
  const q = status ? `?status=${encodeURIComponent(status)}` : '';
  return apiGet(`/api/v1/tools/approvals${q}`);
}

export function decideToolApproval(
  approvalId: string,
  decision: 'approve' | 'reject',
  note = '',
): Promise<{
  approval: import('./types').ToolApprovalRecord;
  resumed_execution?: boolean;
  execution?: {
    ok: boolean;
    tool?: string;
    risk?: string;
    data?: Record<string, unknown> | null;
    error?: string;
    error_code?: string;
    duration_ms?: number;
    output_preview?: string;
  };
}> {
  return apiPost(`/api/v1/tools/approvals/${approvalId}/decide`, { decision, note });
}

export function fetchTaskExecution(taskId: string): Promise<{
  task: import('./types').TaskInfo;
  execution: import('./types').ExecutionState;
  status: string;
}> {
  return apiGet(`/api/v1/tools/tasks/${taskId}/execution`);
}

// --------------------------------------------------------------------------- 阶段五：项目 / 知识库 / 记忆 / 数据 / 任务树

export function fetchProjects(status?: string): Promise<{ projects: import('./types').ProjectInfo[] }> {
  const q = status ? `?status=${encodeURIComponent(status)}` : '';
  return apiGet(`/api/v1/projects${q}`);
}

export function createProject(body: { name: string; goal?: string; description?: string }): Promise<{
  project: import('./types').ProjectInfo;
}> {
  return apiPost('/api/v1/projects', body);
}

export function patchProject(
  id: string,
  body: { name?: string; goal?: string; description?: string; status?: string },
): Promise<{ project: import('./types').ProjectInfo }> {
  return apiPatch(`/api/v1/projects/${id}`, body);
}

export function deleteProject(id: string): Promise<{ deleted: boolean }> {
  return apiDelete(`/api/v1/projects/${id}`);
}

export function fetchDocuments(projectId: string): Promise<{ documents: import('./types').DocumentInfo[] }> {
  return apiGet(`/api/v1/projects/${projectId}/documents`);
}

export function importDocument(
  projectId: string,
  body: { title?: string; content?: string; mime?: string; filename?: string; content_b64?: string },
): Promise<{ document: import('./types').DocumentInfo }> {
  return apiPost(`/api/v1/projects/${projectId}/documents`, body);
}

export function fetchDocumentDetail(
  projectId: string,
  documentId: string,
): Promise<{ document: import('./types').DocumentInfo; chunks: import('./types').ChunkInfo[] }> {
  return apiGet(`/api/v1/projects/${projectId}/documents/${documentId}`);
}

export function deleteDocument(projectId: string, documentId: string): Promise<{ deleted: boolean }> {
  return apiDelete(`/api/v1/projects/${projectId}/documents/${documentId}`);
}

export function searchProject(projectId: string, q: string, limit = 8): Promise<{ query: string; hits: import('./types').SearchHit[] }> {
  return apiGet(`/api/v1/projects/${projectId}/search?q=${encodeURIComponent(q)}&limit=${limit}`);
}

export function fetchMemories(params?: {
  scope?: string;
  scope_id?: string;
  kind?: string;
  include_agent_proposals?: boolean;
}): Promise<{ memories: import('./types').MemoryInfo[] }> {
  const qs = new URLSearchParams();
  if (params?.scope) qs.set('scope', params.scope);
  if (params?.scope_id) qs.set('scope_id', params.scope_id);
  if (params?.kind) qs.set('kind', params.kind);
  if (params?.include_agent_proposals === false) qs.set('include_agent_proposals', 'false');
  const q = qs.toString();
  return apiGet(`/api/v1/memories${q ? `?${q}` : ''}`);
}

export function createMemory(body: {
  scope: import('./types').MemoryScope;
  content: string;
  kind?: import('./types').MemoryKind;
  scope_id?: string;
  source?: 'user' | 'agent';
  pinned?: boolean;
}): Promise<{ memory: import('./types').MemoryInfo }> {
  return apiPost('/api/v1/memories', body);
}

export function confirmMemory(id: string): Promise<{ memory: import('./types').MemoryInfo }> {
  return apiPost(`/api/v1/memories/${id}/confirm`);
}

export function patchMemory(
  id: string,
  body: { content?: string; kind?: string; pinned?: boolean },
): Promise<{ memory: import('./types').MemoryInfo }> {
  return apiPatch(`/api/v1/memories/${id}`, body);
}

export function deleteMemory(id: string): Promise<{ deleted: boolean }> {
  return apiDelete(`/api/v1/memories/${id}`);
}

export function fetchDataOverview(): Promise<import('./types').DataOverview> {
  return apiGet('/api/v1/data/overview');
}

export function createDataBackup(): Promise<{ backup: import('./types').DataBackupInfo }> {
  return apiPost('/api/v1/data/backup', {});
}

export function exportData(filename?: string): Promise<{ path: string; tables: Record<string, number>; total_rows: number }> {
  const q = filename ? `?filename=${encodeURIComponent(filename)}` : '';
  return apiPost(`/api/v1/data/export${q}`, {});
}

export function clearData(
  domains: string[],
  confirm: boolean,
): Promise<{ confirmed: boolean; dry_run?: Record<string, number>; cleared?: Record<string, number>; domains: string[] }> {
  return apiPost('/api/v1/data/clear', { domains, confirm });
}

export function fetchTaskTree(taskId: string): Promise<{
  task: import('./types').TaskInfo;
  tree: import('./types').TaskTree;
}> {
  return apiGet(`/api/v1/tasks/${taskId}/tree`);
}

export function fetchSystemEnvironment(): Promise<import('./types').EnvironmentInfo> {
  return apiGet('/api/v1/system/environment');
}

export function patchAgentPrompt(
  id: string,
  body: { system_prompt?: string; reset?: boolean },
): Promise<{ agent: import('./types').AgentInfo }> {
  return apiPatch(`/api/v1/agents/${id}`, body);
}

export function fetchWorkspace(): Promise<import('./types').WorkspaceOverview> {
  return apiGet('/api/v1/workspace');
}

// ---------------------------------------------------------------------- 阶段七：附件 / 工作区 / 数据恢复 / 工作流

export function extractFileText(filename: string, contentB64: string): Promise<import('./types').ExtractResult> {
  return apiPost('/api/v1/extract', { filename, content_b64: contentB64 }, 30000);
}

export function browseWorkspace(path = ''): Promise<import('./types').WorkspaceBrowse> {
  return apiGet(`/api/v1/workspace/browse?path=${encodeURIComponent(path)}`);
}

export function patchConversation(
  id: string,
  body: { title?: string; pinned?: boolean; workspace_dir?: string | null; provider_id?: string | null; model?: string | null },
): Promise<{ conversation: import('./types').ConversationSummary }> {
  return apiPatch(`/api/v1/conversations/${id}`, body);
}

export function importData(body: {
  payload?: Record<string, unknown>;
  filename?: string;
  confirm?: boolean;
}): Promise<{
  confirmed: boolean;
  dry_run?: Record<string, { total: number; insert: number; skip_existing: number; invalid: number }>;
  imported?: Record<string, number>;
  tables?: string[];
}> {
  return apiPost('/api/v1/data/import', body, 60000);
}

export function fetchWorkflows(): Promise<{ workflows: import('./types').WorkflowInfo[] }> {
  return apiGet('/api/v1/workflows');
}

export function createWorkflow(body: {
  name: string;
  description?: string;
  steps: import('./types').WorkflowStepSpec[];
}): Promise<{ workflow: import('./types').WorkflowInfo }> {
  return apiPost('/api/v1/workflows', body);
}

export function deleteWorkflow(id: string): Promise<{ deleted: boolean }> {
  return apiDelete(`/api/v1/workflows/${id}`);
}

export function patchWorkflow(
  id: string,
  body: {
    name?: string;
    description?: string;
    steps?: import('./types').WorkflowStepSpec[];
  },
): Promise<{ workflow: import('./types').WorkflowInfo }> {
  return apiPatch(`/api/v1/workflows/${id}`, body);
}

export function startWorkflowRun(
  workflowId: string,
  goal: string,
): Promise<{ run: import('./types').WorkflowRunInfo }> {
  return apiPost(`/api/v1/workflows/${workflowId}/runs`, { goal }, 20000);
}

export function fetchWorkflowRun(runId: string): Promise<{ run: import('./types').WorkflowRunInfo }> {
  return apiGet(`/api/v1/workflows/runs/${runId}`);
}

export function fetchWorkflowRuns(limit = 20): Promise<{ runs: import('./types').WorkflowRunInfo[] }> {
  return apiGet(`/api/v1/workflows/runs?limit=${limit}`);
}

export function cancelWorkflowRun(runId: string): Promise<{ run: import('./types').WorkflowRunInfo }> {
  return apiPost(`/api/v1/workflows/runs/${runId}/cancel`, {});
}

export function patchTask(taskId: string, body: { goal?: string }): Promise<{ task: import('./types').TaskInfo }> {
  return apiPatch(`/api/v1/tasks/${taskId}`, body);
}

export function patchTaskStep(
  taskId: string,
  stepId: string,
  body: { title?: string; detail?: string; risk?: string; depends_on?: string[]; tools?: string[]; status?: 'pending' | 'skipped' },
): Promise<{ step: Record<string, unknown> }> {
  return apiPatch(`/api/v1/tasks/${taskId}/steps/${stepId}`, body);
}

export function addTaskStep(
  taskId: string,
  body: { id?: string; title: string; detail?: string; risk?: string; depends_on?: string[]; tools?: string[] },
): Promise<{ step: Record<string, unknown>; steps: number }> {
  return apiPost(`/api/v1/tasks/${taskId}/steps`, body);
}

export function deleteTaskStep(taskId: string, stepId: string): Promise<{ deleted: boolean }> {
  return apiDelete(`/api/v1/tasks/${taskId}/steps/${stepId}`);
}

// --------------------------------------------------------------------------- MCP 管理

export function fetchMcpServers(): Promise<{
  servers: import('./types').McpServer[];
  total: number;
  enabled: number;
  total_tools: number;
}> {
  return apiGet('/api/v1/mcp/servers');
}

export function createMcpServer(body: import('./types').McpServerPayload): Promise<{ server: import('./types').McpServer }> {
  return apiPost('/api/v1/mcp/servers', body);
}

export function patchMcpServer(
  id: string,
  body: Partial<import('./types').McpServerPayload>,
): Promise<{ server: import('./types').McpServer }> {
  return apiPatch(`/api/v1/mcp/servers/${id}`, body);
}

export function deleteMcpServer(id: string): Promise<{ deleted: boolean }> {
  return apiDelete(`/api/v1/mcp/servers/${id}`);
}

export function testMcpServer(id: string): Promise<import('./types').McpTestResult> {
  // 真实探测要启动子进程 / 访问 HTTP 端点，留足 45s
  return apiPost(`/api/v1/mcp/servers/${id}/test`, {}, 45000);
}

export async function streamTower<T>(cursor:number, onEvent:(event:T)=>void,signal:AbortSignal) {
  const response=await openSSE('/api/v1/tower/stream?after='+cursor,{method:'GET'},signal);
  return pumpSSE(response,onEvent);
}

export async function probeHost() {
  if(!isTauri()) return '浏览器预览';
  try {
    const {invoke}=await import('@tauri-apps/api/core');
    const info=await invoke<RuntimeInfo & {port:number}>('get_runtime_info');
    return info.port>0?'IPC 已响应':'未响应';
  } catch {return 'IPC 异常'}
}
