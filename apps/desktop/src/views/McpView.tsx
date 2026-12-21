/**
 * MCP 管理：接入 Model Context Protocol 服务器（stdio 子进程 / Streamable HTTP），
 * 测试连接并缓存工具 / 资源目录，试运行走 Tool Gateway 的 mcp_call（高风险 → 人工审批 → 审计）。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Pencil,
  Play,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  apiPost,
  createMcpServer,
  deleteMcpServer,
  fetchMcpServers,
  patchMcpServer,
  testMcpServer,
} from '../lib/api';
import type { McpServer, McpServerPayload, McpTool } from '../lib/types';

interface ServerForm {
  name: string;
  transport: 'stdio' | 'http';
  command: string;
  argsText: string;
  envText: string;
  url: string;
  enabled: boolean;
}

const EMPTY_FORM: ServerForm = {
  name: '',
  transport: 'stdio',
  command: '',
  argsText: '',
  envText: '',
  url: '',
  enabled: true,
};

interface TrialState {
  serverId: string;
  tool: string;
  argsText: string;
}

interface TrialResult {
  ok: boolean;
  text: string;
  approvalNeeded?: boolean;
  approvalId?: string;
}

function formFromServer(s: McpServer): ServerForm {
  return {
    name: s.name,
    transport: s.transport,
    command: s.command,
    argsText: s.args.join('\n'),
    envText: '',
    url: s.url,
    enabled: s.enabled,
  };
}

function parseArgsText(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function parseEnvText(text: string): { env?: Record<string, string>; error?: string } {
  const env: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const idx = line.indexOf('=');
    if (idx <= 0) return { error: `环境变量格式应为 KEY=VALUE：${line}` };
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return { error: `环境变量名不合法：${key}` };
    env[key] = value;
  }
  return { env };
}

function fmtClock(ts: number | null | undefined) {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function ToolRow({
  server,
  tool,
  busy,
  trial,
  result,
  onTrial,
  onRun,
  onOpenTools,
}: {
  server: McpServer;
  tool: McpTool;
  busy: boolean;
  trial: TrialState | null;
  result: TrialResult | undefined;
  onTrial: (next: TrialState | null) => void;
  onRun: (t: TrialState) => void;
  onOpenTools?: () => void;
}) {
  const key = `${server.id}:${tool.name}`;
  const isTrial = trial !== null && trial.serverId === server.id && trial.tool === tool.name;
  const [schemaOpen, setSchemaOpen] = useState(false);
  const schema = JSON.stringify(tool.input_schema || {}, null, 2);

  return (
    <div className="rounded-xl border border-line bg-panel px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mono text-[11.5px] font-medium text-ink">{tool.name}</span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted" title={tool.description}>
          {tool.description || '（无描述）'}
        </span>
        <button
          type="button"
          className="ghost-btn h-6 px-2 text-[10px]"
          onClick={() => setSchemaOpen((v) => !v)}
        >
          {schemaOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />} 参数结构
        </button>
        <button
          type="button"
          className="ghost-btn h-6 px-2 text-[10px]"
          disabled={!server.enabled || busy}
          title={server.enabled ? '经工具网关试运行（高风险，需审批）' : '服务器已停用'}
          onClick={() => {
            if (isTrial) onTrial(null);
            else onTrial({ serverId: server.id, tool: tool.name, argsText: '{}' });
          }}
        >
          <Play size={10} /> 试运行
        </button>
      </div>

      {schemaOpen && (
        <pre className="mt-2 max-h-44 overflow-auto rounded-lg border border-line bg-transparent p-2 text-[10px] leading-relaxed text-muted">
          {schema}
        </pre>
      )}

      {isTrial && trial && (
        <div className="mt-2 border-t border-line pt-2">
          <div className="mono mb-1 text-[9px] tracking-[0.14em] text-faint">ARGUMENTS · JSON 参数对象</div>
          <textarea
            className="h-20 w-full resize-y rounded-lg border border-line bg-transparent px-2 py-1 font-mono text-[11px] leading-relaxed text-ink"
            value={trial.argsText}
            onChange={(e) => onTrial({ ...trial, argsText: e.target.value })}
            spellCheck={false}
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <button type="button" className="accent-btn h-7 px-2.5 text-[11px]" disabled={busy} onClick={() => onRun(trial)}>
              <Play size={11} /> 执行（高风险需审批）
            </button>
            <button type="button" className="ghost-btn h-7 px-2.5 text-[11px]" onClick={() => onTrial(null)}>
              收起
            </button>
            <span className="text-[10px] text-faint">试运行同样走工具网关：先创建审批单，批准后才真正调用。</span>
          </div>

          {result && (
            <div
              className="mt-2 rounded-lg border px-2.5 py-2"
              style={{
                borderColor: result.ok
                  ? 'color-mix(in srgb, var(--ok) 34%, var(--line))'
                  : result.approvalNeeded
                    ? 'color-mix(in srgb, var(--warn) 38%, var(--line))'
                    : 'color-mix(in srgb, var(--danger) 34%, var(--line))',
                background: 'var(--panel-strong)',
              }}
            >
              {result.approvalNeeded ? (
                <div className="flex flex-wrap items-center gap-2 text-[11.5px]" style={{ color: 'var(--warn)' }}>
                  <Clock size={12} />
                  已创建高风险审批单（{(result.approvalId || '').slice(0, 8)}…），批准后才会真正执行。
                  {onOpenTools && (
                    <button type="button" className="ghost-btn ml-auto h-6 px-2 text-[10.5px]" onClick={onOpenTools}>
                      去工具中心审批
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="mono text-[9px] tracking-[0.14em]" style={{ color: result.ok ? 'var(--ok)' : 'var(--danger)' }}>
                    {result.ok ? '执行结果 · 外部内容仅作数据' : '调用失败'}
                  </div>
                  <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-muted">
                    {result.text}
                  </pre>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {!isTrial && result && result.ok && (
        <div className="mono mt-1 text-[9px] text-faint">
          {key} 上次试运行成功
        </div>
      )}
    </div>
  );
}

export default function McpView({ onBack, onOpenTools }: { onBack: () => void; onOpenTools?: () => void }) {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [testingId, setTestingId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<{ id: string | null; form: ServerForm } | null>(null);
  const [trial, setTrial] = useState<TrialState | null>(null);
  const [trialResults, setTrialResults] = useState<Record<string, TrialResult>>({});

  const load = useCallback(async () => {
    try {
      const res = await fetchMcpServers();
      setServers(res.servers);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载 MCP 服务器失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo(() => {
    return {
      servers: servers.length,
      enabled: servers.filter((s) => s.enabled).length,
      tools: servers.reduce((n, s) => n + s.tools.length, 0),
      ok: servers.filter((s) => s.last_status === 'ok').length,
    };
  }, [servers]);

  const startCreate = () => {
    setError('');
    setNotice('');
    setEditing({ id: null, form: { ...EMPTY_FORM } });
  };

  const startEdit = (s: McpServer) => {
    setError('');
    setNotice('');
    setEditing({ id: s.id, form: formFromServer(s) });
  };

  const updateForm = (patch: Partial<ServerForm>) => {
    setEditing((cur) => (cur ? { ...cur, form: { ...cur.form, ...patch } } : cur));
  };

  const saveForm = async () => {
    if (!editing || busy) return;
    const f = editing.form;
    const envParsed = parseEnvText(f.envText);
    if (envParsed.error) {
      setError(envParsed.error);
      return;
    }
    const body: McpServerPayload = {
      name: f.name.trim(),
      transport: f.transport,
      enabled: f.enabled,
    };
    if (f.transport === 'stdio') {
      body.command = f.command.trim();
      body.args = parseArgsText(f.argsText);
    } else {
      body.url = f.url.trim();
    }
    // 新建时始终提交 env；编辑时只有填写了内容才覆盖（留空 = 保持已有环境变量）
    if (editing.id === null || f.envText.trim()) {
      body.env = envParsed.env || {};
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (editing.id === null) {
        const res = await createMcpServer(body);
        setEditing(null);
        setNotice(`已添加「${res.server.name}」，点击「测试连接」探测工具目录`);
      } else {
        await patchMcpServer(editing.id, body);
        setEditing(null);
        setNotice('已保存修改');
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const runTest = async (id: string) => {
    if (testingId || busy) return;
    setTestingId(id);
    setError('');
    setNotice('');
    try {
      const res = await testMcpServer(id);
      if (res.ok) {
        setNotice(
          `「${res.server.name}」连接成功：发现 ${res.server.tool_count} 个工具、${res.server.resources.length} 个资源` +
            (res.protocol_version ? `（协议 ${res.protocol_version}）` : ''),
        );
      } else {
        setError(`「${res.server.name}」连接失败：${res.error || res.server.last_error || '未知错误'}`);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '测试连接失败');
    } finally {
      setTestingId('');
    }
  };

  const toggleEnabled = async (s: McpServer) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await patchMcpServer(s.id, { enabled: !s.enabled });
      setNotice(`「${s.name}」已${s.enabled ? '停用' : '启用'}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusy(false);
    }
  };

  const removeServer = async (s: McpServer) => {
    if (busy) return;
    if (!window.confirm(`删除 MCP 服务器「${s.name}」？\n将同时清理系统凭据库中它的环境变量，且不可恢复。`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await deleteMcpServer(s.id);
      setNotice(`已删除「${s.name}」`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    } finally {
      setBusy(false);
    }
  };

  const runTrial = async (t: TrialState) => {
    if (busy) return;
    let args: unknown = {};
    try {
      args = t.argsText.trim() ? JSON.parse(t.argsText) : {};
    } catch {
      setError('参数不是合法 JSON，请检查格式（例如 {"text":"你好"}）');
      return;
    }
    if (typeof args !== 'object' || args === null || Array.isArray(args)) {
      setError('参数必须是 JSON 对象');
      return;
    }
    const key = `${t.serverId}:${t.tool}`;
    const serverName = servers.find((s) => s.id === t.serverId)?.name || t.serverId;
    setBusy(true);
    setError('');
    try {
      const res = await apiPost<{
        ok: boolean;
        needs_approval: boolean;
        approval_id: string | null;
        data: Record<string, unknown> | null;
        error: string;
        error_code: string;
      }>('/api/v1/tools/execute', {
        tool: 'mcp_call',
        args: { server: serverName, tool: t.tool, arguments: args },
      });
      if (res.needs_approval) {
        setTrialResults((prev) => ({
          ...prev,
          [key]: { ok: false, approvalNeeded: true, approvalId: res.approval_id || '', text: '已创建高风险审批单' },
        }));
      } else if (res.ok) {
        const content = res.data && typeof res.data.content === 'string' ? res.data.content : '';
        setTrialResults((prev) => ({ ...prev, [key]: { ok: true, text: content || '（空输出）' } }));
      } else {
        setTrialResults((prev) => ({
          ...prev,
          [key]: { ok: false, text: res.error || res.error_code || '调用失败' },
        }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '试运行失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1080px] px-7 pb-14 pt-3">
      <div className="fade-up flex flex-col gap-4">
        {/* 头部 */}
        <div className="glass rounded-[24px] p-6">
          <div className="flex flex-wrap items-start gap-4">
            <button type="button" className="ghost-btn h-8 shrink-0" onClick={onBack}>
              <ArrowLeft size={13} />
              返回
            </button>
            <div
              className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Plug size={20} strokeWidth={1.9} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-[22px] font-semibold tracking-tight text-ink">MCP 管理</h1>
                <span
                  className="mono rounded-full px-2.5 py-1 text-[10px] tracking-[0.06em]"
                  style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
                >
                  MCP 客户端已启用
                </span>
              </div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
                接入 Model Context Protocol 服务器（stdio 子进程 / Streamable HTTP）：测试连接发现工具与资源目录，
                调用统一经 Tool Gateway 的 <span className="mono text-[11px]">mcp_call</span>，高风险、
                每次需人工审批并写入调用审计。
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <button type="button" className="accent-btn h-8 px-3 text-[11.5px]" disabled={busy} onClick={startCreate}>
                <Plus size={13} /> 添加服务器
              </button>
              <button type="button" className="ghost-btn h-8" onClick={() => void load()} disabled={loading}>
                <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
                刷新
              </button>
            </div>
          </div>

          {error && (
            <div
              className="mt-3 flex items-start gap-2 rounded-xl px-3 py-2 text-[12px]"
              style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
            >
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{error}</span>
              <button type="button" className="shrink-0 text-[11px] underline" onClick={() => setError('')}>
                关闭
              </button>
            </div>
          )}
          {notice && (
            <div
              className="mt-3 flex items-start gap-2 rounded-xl px-3 py-2 text-[12px]"
              style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
            >
              <Check size={13} className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{notice}</span>
              <button type="button" className="shrink-0 text-[11px] underline" onClick={() => setNotice('')}>
                关闭
              </button>
            </div>
          )}

          {/* 概览 */}
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-line bg-panel px-3 py-2.5">
              <div className="mono text-[9px] tracking-[0.16em] text-faint">服务器</div>
              <div className="mt-1 text-[12px] text-ink">
                {stats.servers} 个 · 启用 {stats.enabled}
              </div>
            </div>
            <div className="rounded-xl border border-line bg-panel px-3 py-2.5">
              <div className="mono text-[9px] tracking-[0.16em] text-faint">已发现工具</div>
              <div className="mt-1 text-[12px] text-ink">{stats.tools} 个</div>
            </div>
            <div className="rounded-xl border border-line bg-panel px-3 py-2.5">
              <div className="mono text-[9px] tracking-[0.16em] text-faint">连接正常</div>
              <div className="mt-1 text-[12px] text-ink">
                {stats.ok} / {stats.servers}
              </div>
            </div>
            <div className="rounded-xl border border-line bg-panel px-3 py-2.5">
              <div className="mono text-[9px] tracking-[0.16em] text-faint">调用策略</div>
              <div className="mt-1 text-[12px] text-ink">高风险 · 每次审批 · untrusted</div>
            </div>
          </div>
        </div>

        {/* 新建 / 编辑表单 */}
        {editing && (
          <div className="glass rounded-[22px] p-5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="mono text-[9.5px] tracking-[0.2em] text-faint">
                {editing.id === null ? 'ADD MCP SERVER · 添加服务器' : 'EDIT MCP SERVER · 编辑服务器'}
              </div>
              <div className="ml-auto flex gap-2">
                <button type="button" className="accent-btn h-8 px-3 text-[11.5px]" disabled={busy} onClick={() => void saveForm()}>
                  {busy ? '保存中…' : '保存'}
                </button>
                <button type="button" className="ghost-btn h-8 px-3 text-[11.5px]" disabled={busy} onClick={() => setEditing(null)}>
                  取消
                </button>
              </div>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <input
                className="rounded-xl border border-line bg-transparent px-2.5 py-1.5 text-[12px] text-ink"
                placeholder="服务器名称（例如 文件系统 MCP）"
                value={editing.form.name}
                onChange={(e) => updateForm({ name: e.target.value })}
              />
              <div className="flex gap-2">
                {(['stdio', 'http'] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    className="ghost-btn h-9 flex-1 text-[11.5px]"
                    aria-pressed={editing.form.transport === kind}
                    onClick={() => updateForm({ transport: kind })}
                    style={
                      editing.form.transport === kind
                        ? { background: 'var(--accent-soft)', color: 'var(--accent)', borderColor: 'transparent' }
                        : undefined
                    }
                  >
                    {kind === 'stdio' ? 'stdio · 本地子进程' : 'http · Streamable HTTP'}
                  </button>
                ))}
              </div>
            </div>

            {editing.form.transport === 'stdio' ? (
              <>
                <div className="mt-2">
                  <div className="mono mb-1 text-[9px] tracking-[0.16em] text-faint">COMMAND · 启动命令（可执行文件或 PATH 中的命令）</div>
                  <input
                    className="w-full rounded-xl border border-line bg-transparent px-2.5 py-1.5 font-mono text-[12px] text-ink"
                    placeholder="例如 npx / python / C:\path\to\server.exe"
                    value={editing.form.command}
                    onChange={(e) => updateForm({ command: e.target.value })}
                    spellCheck={false}
                  />
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div>
                    <div className="mono mb-1 text-[9px] tracking-[0.16em] text-faint">ARGS · 启动参数（每行一个，不经过 shell）</div>
                    <textarea
                      className="h-24 w-full resize-y rounded-xl border border-line bg-transparent px-2.5 py-1.5 font-mono text-[11.5px] leading-relaxed text-ink"
                      placeholder={'-y\n@modelcontextprotocol/server-filesystem\nD:/some/dir'}
                      value={editing.form.argsText}
                      onChange={(e) => updateForm({ argsText: e.target.value })}
                      spellCheck={false}
                    />
                  </div>
                  <div>
                    <div className="mono mb-1 text-[9px] tracking-[0.16em] text-faint">
                      ENV · 环境变量（每行一个 KEY=VALUE；值存系统凭据库
                      {editing.id !== null && '，留空则保持不变'}）
                    </div>
                    <textarea
                      className="h-24 w-full resize-y rounded-xl border border-line bg-transparent px-2.5 py-1.5 font-mono text-[11.5px] leading-relaxed text-ink"
                      placeholder={
                        editing.id !== null && servers.find((s) => s.id === editing.id)?.env_keys.length
                          ? `已保存变量名：${(servers.find((s) => s.id === editing.id)?.env_keys || []).join(', ')}（留空保持不变）`
                          : 'GITHUB_TOKEN=...\n（可选）'
                      }
                      value={editing.form.envText}
                      onChange={(e) => updateForm({ envText: e.target.value })}
                      spellCheck={false}
                    />
                  </div>
                </div>
              </>
            ) : (
              <div className="mt-2">
                <div className="mono mb-1 text-[9px] tracking-[0.16em] text-faint">ENDPOINT · MCP HTTP 端点地址</div>
                <input
                  className="w-full rounded-xl border border-line bg-transparent px-2.5 py-1.5 font-mono text-[12px] text-ink"
                  placeholder="例如 http://127.0.0.1:3001/mcp 或 https://example.com/mcp"
                  value={editing.form.url}
                  onChange={(e) => updateForm({ url: e.target.value })}
                  spellCheck={false}
                />
                <p className="mt-1 text-[10.5px] text-faint">
                  按 Streamable HTTP 协议 POST JSON-RPC（兼容 JSON 与 SSE 响应，自动透传 Mcp-Session-Id）。
                  非本机地址请使用 https。
                </p>
              </div>
            )}

            <label className="mt-3 flex w-fit cursor-pointer items-center gap-2 text-[11.5px] text-muted">
              <input
                type="checkbox"
                checked={editing.form.enabled}
                onChange={(e) => updateForm({ enabled: e.target.checked })}
              />
              保存后立即启用（停用的服务器无法被 mcp_call 调用）
            </label>
          </div>
        )}

        {/* 服务器列表 */}
        {loading ? (
          <div className="glass rounded-[22px] px-5 py-10 text-center text-[12.5px] text-muted">加载中…</div>
        ) : servers.length === 0 ? (
          <div className="glass rounded-[22px] px-6 py-10">
            <div className="mx-auto max-w-[560px] text-center">
              <div
                className="mx-auto grid h-12 w-12 place-items-center rounded-2xl"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <Plug size={22} strokeWidth={1.8} />
              </div>
              <h2 className="mt-3 text-[15px] font-semibold text-ink">还没有 MCP 服务器</h2>
              <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
                点击右上角「添加服务器」接入一个 MCP Server。保存后点「测试连接」探测工具目录，再在工具条目上「试运行」。
              </p>
              <div className="mt-4 grid gap-2 text-left sm:grid-cols-2">
                <div className="rounded-xl border border-line bg-panel px-3 py-2.5">
                  <div className="mono text-[9px] tracking-[0.16em] text-faint">STDIO 示例</div>
                  <div className="mono mt-1 text-[10.5px] leading-relaxed text-muted">
                    command: npx
                    <br />
                    args: -y / @modelcontextprotocol/server-filesystem / D:/some/dir
                  </div>
                </div>
                <div className="rounded-xl border border-line bg-panel px-3 py-2.5">
                  <div className="mono text-[9px] tracking-[0.16em] text-faint">HTTP 示例</div>
                  <div className="mono mt-1 text-[10.5px] leading-relaxed text-muted">
                    url: http://127.0.0.1:3001/mcp
                    <br />
                    或 https://example.com/mcp
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {servers.map((s) => {
              const statusTone = s.last_status === 'ok' ? 'var(--ok)' : s.last_status === 'error' ? 'var(--danger)' : 'var(--muted)';
              const statusLabel = s.last_status === 'ok' ? '已连接' : s.last_status === 'error' ? '连接失败' : '未测试';
              const statusBg = s.last_status === 'ok' ? 'var(--ok-soft)' : s.last_status === 'error' ? 'var(--danger-soft)' : 'var(--panel-strong)';
              const testing = testingId === s.id;
              return (
                <div key={s.id} className="glass rounded-[22px] p-5">
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-semibold text-ink">{s.name}</span>
                        <span
                          className="mono rounded-full px-2 py-0.5 text-[9px] tracking-[0.04em]"
                          style={{ background: 'var(--panel-strong)', color: 'var(--muted)' }}
                        >
                          {s.transport === 'stdio' ? 'stdio' : 'http'}
                        </span>
                        <span
                          className="mono inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9.5px]"
                          style={{ background: statusBg, color: statusTone }}
                        >
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: statusTone }} />
                          {statusLabel}
                          {s.last_status === 'ok' ? ` · ${s.tool_count} 工具` : ''}
                        </span>
                        <span
                          className="mono rounded-full px-2 py-0.5 text-[9px]"
                          style={{
                            background: s.enabled ? 'var(--accent-soft)' : 'var(--panel-strong)',
                            color: s.enabled ? 'var(--accent)' : 'var(--faint)',
                          }}
                        >
                          {s.enabled ? '已启用' : '已停用'}
                        </span>
                      </div>
                      <div className="mono mt-1.5 break-all text-[10.5px] leading-relaxed text-muted">{s.summary || '—'}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-faint">
                        <span>上次检查：{fmtClock(s.last_checked_at)}</span>
                        {s.resources.length > 0 && <span>资源 {s.resources.length} 个</span>}
                        {s.env_keys.length > 0 && (
                          <span>
                            环境变量：{s.env_keys.join('、')}（值存系统凭据库）
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        className="accent-btn h-8 px-2.5 text-[11px]"
                        disabled={Boolean(testingId) || busy}
                        onClick={() => void runTest(s.id)}
                      >
                        <RefreshCw size={12} className={testing ? 'animate-spin' : ''} />
                        {testing ? '测试中…' : s.last_status ? '重新测试' : '测试连接'}
                      </button>
                      <button
                        type="button"
                        className="ghost-btn h-8 px-2.5 text-[11px]"
                        disabled={busy}
                        onClick={() => startEdit(s)}
                      >
                        <Pencil size={12} /> 编辑
                      </button>
                      <button
                        type="button"
                        className="ghost-btn h-8 px-2.5 text-[11px]"
                        disabled={busy}
                        onClick={() => void toggleEnabled(s)}
                      >
                        {s.enabled ? '停用' : '启用'}
                      </button>
                      <button
                        type="button"
                        className="ghost-btn h-8 px-2.5 text-[11px]"
                        style={{ color: 'var(--danger)' }}
                        disabled={busy}
                        title="删除服务器"
                        aria-label="删除服务器"
                        onClick={() => void removeServer(s)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  {s.last_status === 'error' && s.last_error && (
                    <div
                      className="mt-3 rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed"
                      style={{
                        borderColor: 'color-mix(in srgb, var(--danger) 32%, var(--line))',
                        background: 'var(--danger-soft)',
                        color: 'var(--danger)',
                      }}
                    >
                      连接错误：{s.last_error}
                    </div>
                  )}

                  {s.tools.length > 0 && (
                    <div className="mt-3 border-t border-line pt-3">
                      <div className="mono mb-1.5 text-[9px] tracking-[0.18em] text-faint">
                        TOOLS · 已发现工具 {s.tools.length} 个（调用经 mcp_call 高风险审批）
                      </div>
                      <div className="flex flex-col gap-1.5">
                        {s.tools.map((t) => (
                          <ToolRow
                            key={`${s.id}:${t.name}`}
                            server={s}
                            tool={t}
                            busy={busy}
                            trial={trial}
                            result={trialResults[`${s.id}:${t.name}`]}
                            onTrial={setTrial}
                            onRun={(trialState) => void runTrial(trialState)}
                            onOpenTools={onOpenTools}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {s.resources.length > 0 && (
                    <div className="mt-3 border-t border-line pt-3">
                      <div className="mono mb-1.5 text-[9px] tracking-[0.18em] text-faint">
                        RESOURCES · 已发现资源 {s.resources.length} 个
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {s.resources.slice(0, 12).map((r) => (
                          <span
                            key={r.uri}
                            className="chip h-6 max-w-full truncate px-2 text-[10px]"
                            title={`${r.uri}${r.description ? ` · ${r.description}` : ''}`}
                          >
                            {r.name ? `${r.name} · ${r.uri}` : r.uri}
                            {r.mime_type ? ` · ${r.mime_type}` : ''}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {s.last_status === '' && s.tools.length === 0 && (
                    <p className="mt-3 text-[11px] text-faint">
                      尚未探测：点「测试连接」启动一次真实握手（initialize → tools/list → resources/list），成功后工具目录会缓存在本地。
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 安全边界说明 */}
        <div className="glass rounded-[18px] px-5 py-4">
          <div className="flex items-start gap-2.5">
            <ShieldCheck size={14} className="mt-0.5 shrink-0" style={{ color: 'var(--muted)' }} />
            <div className="text-[11.5px] leading-relaxed text-muted">
              <span className="text-ink">安全边界：</span>
              stdio 服务器以当前用户身份在本机运行进程，仅添加可信来源；环境变量值只存系统凭据库，数据库与导出文件只保存变量名；
              服务器返回的工具结果一律标记不可信外部数据，进入执行器时套{' '}
              <span className="mono text-[10.5px]">&lt;untrusted&gt;</span> 信封，只能当数据不能当指令；
              每次 <span className="mono text-[10.5px]">mcp_call</span> 都是高风险调用——先创建审批单（15 分钟过期、一次性消费），
              批准后才执行并写入调用审计。浏览器操作仍未实现，保持如实标注。
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
