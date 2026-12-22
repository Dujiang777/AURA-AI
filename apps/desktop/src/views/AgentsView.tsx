import ModuleHeader from '../components/ModuleHeader';
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Network,
  Check,
  Pencil,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  TriangleAlert,
  X,
} from 'lucide-react';
import { ApiError, apiGet, patchAgentPrompt } from '../lib/api';
import AgentIcon from '../components/AgentIcon';
import AgentPortrait from '../components/AgentPortrait';
import type { AgentInfo } from '../lib/types';

interface Props {
  onBack: () => void;
  target: { key: string } | null;
}

const SEAT_KEYS = ['researcher', 'planner', 'analyst', 'reviewer'];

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
    <details open className="agent-prompt">
      <summary className="mono flex cursor-pointer items-center gap-2 text-[10px] tracking-[0.08em] text-faint">
        系统提示词
        <Pencil size={12} />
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
            <button
              type="button"
              className="primary-btn h-7 px-2.5 text-[11px] disabled:opacity-50"
              disabled={saving || draft.trim().length < 10}
              onClick={() => void save(false)}
            >
              <Check size={12} /> 保存
            </button>
            <button
              type="button"
              className="ghost-btn h-7 px-2.5 text-[11px] disabled:opacity-50"
              disabled={saving}
              onClick={() => void save(true)}
            >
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
              保存后，新的提示词会立即用于讨论室。
            </span>
          </div>
        </div>
      )}
    </details>
  );
}

export default function AgentsView({ onBack, target }: Props) {
  const [selected, setSelected] = useState(target?.key);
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

  useEffect(() => {
    if (!target || !agents.length) return;
    setSelected(target.key);
    const card = document.getElementById('member-' + target.key);
    if (!card) return;
    card.focus({ preventScroll: true });
    card.scrollIntoView({
      block: 'center',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }, [target, agents.length]);

  const active = agents.find((agent) => agent.key === selected) ?? agents[0];
  return (
    <div className="mx-auto w-full max-w-[1040px] px-7 pb-14 pt-3">
      <div className="fade-up glass rounded-[28px] p-7">
        <ModuleHeader
          icon={Network}
          title="智能体团队"
          badge={<>{agents.filter((a) => a.enabled).length} 席已启用</>}
          description="总指挥负责组队与决策，其他成员分工讨论、执行和审核。"
        >
          <button type="button" className="ghost-btn h-9" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            刷新
          </button>
          <button type="button" className="ghost-btn h-9" onClick={onBack}>
            <ArrowLeft size={13} />
            返回启动台
          </button>
        </ModuleHeader>

        {error && (
          <div
            className="mt-5 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12.5px] text-ink"
            style={{
              borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)',
              background: 'var(--danger-soft)',
            }}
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
          <div className="module-split agent-catalog">
            <aside>
              <h2>团队成员</h2>
              {agents.map((a) => (
                <button
                  type="button"
                  key={a.key}
                  id={'member-' + a.key}
                  onClick={() => setSelected(a.key)}
                  aria-pressed={a === active}
                  className="member-link"
                  data-agent={a.key}
                >
                  <AgentIcon name={a.key} />
                  <span>
                    <strong>{a.name.split(' · ').at(-1)}</strong>
                    <small>{a.name.split(' · ')[0]}</small>
                  </span>
                </button>
              ))}
            </aside>
            <section>
              {agents.map((a) => {
                const seat =
                  a.key === 'supervisor'
                    ? '总指挥 · 不参与讨论'
                    : SEAT_KEYS.includes(a.key)
                      ? '讨论室候选席位'
                      : '执行席位';
                return (
                  <article key={a.id} hidden={a !== active} className="agent-profile" data-agent={a.key}>
                    <header>
                      <div className="agent-identity">
                        <span className={a.enabled ? 'enabled' : ''}>{a.enabled ? '已启用' : '已停用'}</span>
                        <h2>{a.name}</h2>
                        <p>{a.role}</p>
                      </div>
                      {a === active && <AgentPortrait name={a.key} />}
                    </header>
                    <p>{a.description}</p>
                    <dl className="agent-facts">
                      <div>
                        <dt>席位类型</dt>
                        <dd>
                          {seat} · {a.builtin ? '预置' : '自定义'}
                        </dd>
                      </div>
                      <div>
                        <dt>模型绑定</dt>
                        <dd>{a.model_name || '跟随默认模型'}</dd>
                      </div>
                      <div>
                        <dt>工具权限</dt>
                        <dd>
                          {a.tool_allowlist.length
                            ? a.tool_allowlist.map((t) => (
                                <code className="chip" key={t}>
                                  {t}
                                </code>
                              ))
                            : '无'}
                        </dd>
                      </div>
                    </dl>
                    <PromptEditor
                      agent={a}
                      onSaved={(next) => setAgents((list) => list.map((x) => (x.id === next.id ? next : x)))}
                    />
                  </article>
                );
              })}
            </section>
          </div>
        )}

        <div className="mt-5 flex items-start gap-2 rounded-2xl border border-line bg-panel px-3.5 py-3 text-[11.5px] leading-relaxed text-muted">
          <ShieldCheck size={14} className="mt-0.5 shrink-0" style={{ color: 'var(--ok)' }} />
          <span>智能体可以提出方案，只有你可以批准执行。</span>
        </div>
      </div>
    </div>
  );
}
