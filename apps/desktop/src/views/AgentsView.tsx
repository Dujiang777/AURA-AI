import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Bot, Check, Pencil, RefreshCw, RotateCcw, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import { ApiError, apiGet, patchAgentPrompt } from '../lib/api';
import { AGENT_SHORT } from '../lib/nav';
import type { AgentInfo } from '../lib/types';

interface Props {
  onBack: () => void;
}

const SEAT_KEYS = ['researcher', 'planner', 'analyst', 'reviewer'];

function shortOf(a: AgentInfo): string {
  return AGENT_SHORT[a.key] ?? a.name;
}

/** 席位系统提示词：平时只读且不可选中（防旁人复制），点「编辑」才进入可改态 */
function PromptEditor({ agent, onSaved }: { agent: AgentInfo; onSaved: (a: AgentInfo) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(agent.system_prompt);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const save = async (reset: boolean) => {
    setSaving(true);
    setErr('');
    try {
      const res = await patchAgentPrompt(agent.id, reset ? { reset: true } : { system_prompt: draft });
      onSaved(res.agent);
      setEditing(false);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="mt-3 border-t border-line pt-2.5">
      <summary className="mono flex cursor-pointer items-center gap-2 text-[10px] tracking-[0.08em] text-faint">
        系统提示词
        <span className="chip mono-chip h-5 px-1.5 text-[8.5px]">后台可改</span>
      </summary>
      {editing ? (
        <div className="mt-2">
          <textarea
            className="field min-h-[140px] w-full resize-y text-[11.5px] leading-relaxed"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={8000}
            aria-label={`编辑 ${agent.name} 系统提示词`}
          />
          {err && <div className="mt-1.5 text-[11px] text-red-400">{err}</div>}
          <div className="mt-2 flex items-center gap-2">
            <button type="button" className="primary-btn h-7 px-2.5 text-[11px] disabled:opacity-50" disabled={saving || draft.trim().length < 10} onClick={() => void save(false)}>
              <Check size={12} /> 保存
            </button>
            <button type="button" className="ghost-btn h-7 px-2.5 text-[11px] disabled:opacity-50" disabled={saving} onClick={() => void save(true)}>
              <RotateCcw size={12} /> 恢复默认
            </button>
            <button
              type="button"
              className="ghost-btn h-7 px-2.5 text-[11px]"
              disabled={saving}
              onClick={() => {
                setDraft(agent.system_prompt);
                setEditing(false);
                setErr('');
              }}
            >
              <X size={12} /> 取消
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-2">
          <pre className="select-none whitespace-pre-wrap break-words rounded-xl border border-line bg-panel px-3 py-2.5 text-[11.5px] leading-relaxed text-muted">
            {agent.system_prompt}
          </pre>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
            <button
              type="button"
              className="ghost-btn h-7 shrink-0 whitespace-nowrap px-2.5 text-[11px]"
              onClick={() => {
                setDraft(agent.system_prompt);
                setEditing(true);
              }}
            >
              <Pencil size={12} /> 编辑提示词
            </button>
            <span className="w-full text-[10px] leading-relaxed text-faint">
              提示词默认不可选中，防止旁人复制；修改立即对讨论室生效
            </span>
          </div>
        </div>
      )}
    </details>
  );
}

export default function AgentsView({ onBack }: Props) {
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiGet<{ agents: AgentInfo[] }>('/api/v1/agents');
      setAgents(res.agents);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '读取智能体团队失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto w-full max-w-[1040px] px-7 pb-14 pt-3">
      <div className="fade-up glass rounded-[28px] p-7">
        <div className="flex flex-wrap items-start gap-4">
          <div
            className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <Bot size={22} strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[24px] font-semibold tracking-tight text-ink">智能体团队</h1>
              <span
                className="mono rounded-full px-2.5 py-1 text-[10px] tracking-[0.06em]"
                style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
              >
                阶段三 · 6 席已启用
              </span>
            </div>
            <p className="mt-2 max-w-[680px] text-[13px] leading-[1.85] text-muted">
              六个预置席位在服务启动时幂等写入本地数据库：Supervisor 负责分析需求、组队与裁决；
              其他席位进入讨论室轮流发言。其中 <span className="text-ink">研究员 / 策划师 / 分析师 / 审核员</span> 为讨论室候选席位，
              默认每轮 3 席、最多 2 轮；Agent 只输出文字提案，不执行任何系统操作。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="ghost-btn h-9" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              刷新
            </button>
            <button type="button" className="ghost-btn h-9" onClick={onBack}>
              <ArrowLeft size={13} />
              返回启动台
            </button>
          </div>
        </div>

        {error && (
          <div
            className="mt-5 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12.5px] text-ink"
            style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'var(--danger-soft)' }}
          >
            <TriangleAlert size={14} style={{ color: 'var(--danger)' }} />
            <span className="flex-1">{error}</span>
            <button type="button" className="ghost-btn h-7" onClick={() => void load()}>
              重试
            </button>
          </div>
        )}

        {loading && agents.length === 0 ? (
          <div className="mt-6 flex items-center gap-2 text-[12.5px] text-muted">
            <RefreshCw size={14} className="animate-spin" />
            正在读取智能体配置…
          </div>
        ) : (
          <div className="mt-6 grid gap-4 xl:grid-cols-2">
            {agents.map((a) => {
              const isSeat = SEAT_KEYS.includes(a.key);
              return (
                <article
                  key={a.id}
                  className="rounded-2xl border px-4 py-4 transition-colors"
                  style={{
                    borderColor: a.key === 'supervisor' ? 'color-mix(in srgb, var(--accent) 36%, var(--line))' : 'var(--line)',
                    background: a.key === 'supervisor' ? 'var(--panel-strong)' : 'var(--panel)',
                  }}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className="mono grid h-10 w-10 shrink-0 place-items-center rounded-xl text-[13px] font-semibold"
                      style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                      aria-hidden="true"
                    >
                      {shortOf(a).slice(0, 1)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-medium text-ink">{a.name}</span>
                        <span className="mono text-[9.5px] text-faint">{a.key}</span>
                        {a.key === 'supervisor' ? (
                          <span className="rounded-full px-2 py-0.5 text-[9.5px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                            总指挥 · 不参与讨论
                          </span>
                        ) : isSeat ? (
                          <span className="rounded-full px-2 py-0.5 text-[9.5px]" style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}>
                            讨论室候选席位
                          </span>
                        ) : (
                          <span className="rounded-full px-2 py-0.5 text-[9.5px]" style={{ background: 'var(--panel-strong)', color: 'var(--muted)' }}>
                            阶段四执行席位
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[12px] text-muted">{a.role}</div>
                    </div>
                  </div>

                  <p className="mt-3 text-[12px] leading-relaxed text-muted">{a.description}</p>

                  <div className="mono mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-faint">
                    <span>模型绑定：{a.model_name || '跟随默认模型'}</span>
                    <span>状态：{a.enabled ? '已启用' : '已停用'}</span>
                    <span>{a.builtin ? '预置' : '自定义'}</span>
                  </div>

                  {a.tool_allowlist.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {a.tool_allowlist.map((t) => (
                        <span key={t} className="chip mono-chip h-6 px-2 text-[9.5px]">
                          {t}
                        </span>
                      ))}
                    </div>
                  )}

                  <PromptEditor
                    agent={a}
                    onSaved={(next) => setAgents((list) => list.map((x) => (x.id === next.id ? next : x)))}
                  />
                </article>
              );
            })}
          </div>
        )}

        <div className="mt-5 flex items-start gap-2 rounded-2xl border border-line bg-panel px-3.5 py-3 text-[11.5px] leading-relaxed text-muted">
          <ShieldCheck size={14} className="mt-0.5 shrink-0" style={{ color: 'var(--ok)' }} />
          <span>
            安全边界：席位提示词明确要求「只输出文字、不执行操作」；方案 JSON 经后端逐字段清洗（忽略 approved / status 等注入字段），
            审批单只能由持有本机令牌的用户在审批门批准，模型输出无法自我批准。
          </span>
        </div>
      </div>
    </div>
  );
}
