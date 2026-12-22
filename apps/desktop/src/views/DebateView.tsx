import { ModuleArt, ProviderMark } from '../components/ModuleArt';
import ModuleHeader from '../components/ModuleHeader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Coins,
  Download,
  Gauge,
  History,
  Layers,
  ListTree,
  Network,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Timer,
  Trash2,
  TriangleAlert,
  UserMinus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import Markdown from '../components/Markdown';
import { ApiError, apiDelete, apiGet, apiPost, streamDebateEvents } from '../lib/api';
import {
  DEBATE_STAGE_LABELS,
  DEBATE_TERMINAL_STATUSES,
  OPINION_KIND_LABELS,
  SEVERITY_LABELS,
  type DebateConclusion,
  type DebateCost,
  type DebateDetail,
  type DebateEvent,
  type DebateLimits,
  type DebateLogEntry,
  type DebateMessage,
  type DebateOpinion,
  type DebateParticipant,
  type DebateRevision,
  type DebateSession,
  type DebateStageKey,
  type Provider,
} from '../lib/types';
import {
  actorRef,
  debateStatusTone,
  describeDebateEvent,
  fmtClock,
  fmtCost,
  fmtDateTime,
  fmtDuration,
  fmtTokens,
  isWorkingStatus,
  opinionKindTone,
  participantTone,
  vendorLabel,
} from '../lib/debate';

interface Props {
  providers: Provider[];
  limits: DebateLimits | null;
  activeSessionId: string | null;
  onActiveSessionChange: (id: string | null) => void;
  onOpenModels: () => void;
  onConversationsChanged: () => void;
}

interface Pickable {
  key: string;
  providerId: string;
  providerName: string;
  vendor: string;
  model: string;
  isDefault: boolean;
  hasKey: boolean;
}

type HistoryItem = DebateSession & { participants: DebateParticipant[] };

const STAGE_ORDER: DebateStageKey[] = ['independent', 'cross_review', 'revise', 'review'];

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

function buildPickables(providers: Provider[]): Pickable[] {
  const out: Pickable[] = [];
  for (const p of providers) {
    if (!p.enabled) continue;
    const catalog = (p.models ?? []).filter((m) => m.enabled !== false).map((m) => m.model_id);
    const models = Array.from(new Set([p.default_model, ...(p.fallback_models ?? []), ...catalog].filter(Boolean)));
    for (const model of models) {
      out.push({
        key: `${p.id}::${model}`,
        providerId: p.id,
        providerName: p.name,
        vendor: p.vendor || p.kind,
        model,
        isDefault: model === p.default_model,
        hasKey: p.has_key,
      });
    }
  }
  return out;
}

function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const idx = list.findIndex((x) => x.id === item.id);
  if (idx === -1) return [...list, item];
  const next = list.slice();
  next[idx] = { ...next[idx], ...item };
  return next;
}

/** 用后端真实事件增量更新讨论详情（不含任何前端推测） */
function applyEvent(prev: DebateDetail, ev: DebateEvent): DebateDetail {
  const p = ev.payload || {};
  const s = prev.session;
  const active = s.status === 'queued' || s.status === 'running' || s.status === 'paused';
  switch (ev.type) {
    case 'debate.created': {
      const src = (p.session || {}) as Partial<DebateSession>;
      return {
        ...prev,
        session: {
          ...s,
          goal: src.goal ?? s.goal,
          rounds: src.rounds ?? s.rounds,
          options: src.options ?? s.options,
        },
      };
    }
    case 'debate.started':
      if (!active) return prev;
      return { ...prev, session: { ...s, status: s.status === 'paused' ? s.status : 'running', rounds: Number(p.rounds || s.rounds) } };
    case 'round.started':
      if (!active) return prev;
      return { ...prev, session: { ...s, round: Number(p.round || s.round) } };
    case 'stage.started':
      if (!active && s.status !== 'completed') return prev;
      return { ...prev, session: { ...s, stage: (p.stage as DebateStageKey) || s.stage, round: Number(p.round || s.round) } };
    case 'participant.status':
      return {
        ...prev,
        participants: prev.participants.map((x) =>
          x.id === p.participant_id
            ? { ...x, status: p.status, stage: p.stage ?? x.stage, round: p.round ?? x.round }
            : x,
        ),
      };
    case 'participant.failed':
      return {
        ...prev,
        participants: prev.participants.map((x) =>
          x.id === p.participant_id ? { ...x, status: 'failed', error: p.message || p.code || x.error } : x,
        ),
      };
    case 'participant.retried':
      return {
        ...prev,
        participants: prev.participants.map((x) => (x.id === p.participant_id ? { ...x, status: 'queued', error: '' } : x)),
      };
    case 'participant.removed':
      return {
        ...prev,
        participants: prev.participants.map((x) => (x.id === p.participant_id ? { ...x, status: 'removed', error: '' } : x)),
      };
    case 'usage.updated': {
      const part = (p.participant || {}) as Record<string, any>;
      return {
        ...prev,
        session: { ...s, cost: p.session ? { ...s.cost, ...(p.session as DebateCost) } : s.cost },
        participants: prev.participants.map((x) =>
          x.id === part.participant_id
            ? {
                ...x,
                tokens_used: part.tokens_used ?? x.tokens_used,
                cost: part.cost ?? x.cost,
                calls: part.calls ?? x.calls,
                last_latency_ms: part.last_latency_ms ?? x.last_latency_ms,
              }
            : x,
        ),
      };
    }
    case 'message.created': {
      const m = p.message as DebateMessage | undefined;
      // 历史 SSE 可能仍是旧格式，不用重放的创建事件覆盖详情接口已恢复的内容。
      if (!m || prev.messages.some((message) => message.id === m.id)) return prev;
      return { ...prev, messages: [...prev.messages, m] };
    }
    case 'opinion.created':
    case 'opinion.updated': {
      const o = p.opinion as DebateOpinion | undefined;
      return o ? { ...prev, opinions: upsertById(prev.opinions, o) } : prev;
    }
    case 'revision.created': {
      const r = p.revision as DebateRevision | undefined;
      return r ? { ...prev, revisions: upsertById(prev.revisions, r) } : prev;
    }
    case 'conclusion.ready': {
      const c = p.conclusion as DebateConclusion | undefined;
      return {
        ...prev,
        conclusion: c ?? prev.conclusion,
        session: {
          ...s,
          conclusion: c ?? s.conclusion,
          cost: p.cost ? { ...s.cost, ...(p.cost as DebateCost) } : s.cost,
        },
      };
    }
    case 'debate.paused':
      if (!active) return prev;
      return { ...prev, session: { ...s, status: 'paused' } };
    case 'debate.resumed':
      if (!active) return prev;
      return { ...prev, session: { ...s, status: 'running' } };
    case 'debate.completed':
      return {
        ...prev,
        session: { ...s, status: 'completed', stage: 'done', cost: p.cost ? { ...s.cost, ...(p.cost as DebateCost) } : s.cost },
        participants: prev.participants.map((x) =>
          ['failed', 'cancelled', 'removed'].includes(x.status) ? x : { ...x, status: 'completed', stage: 'done' },
        ),
      };
    case 'debate.cancelled':
      return {
        ...prev,
        session: { ...s, status: 'cancelled' },
        participants: prev.participants.map((x) => (x.status === 'completed' || x.status === 'failed' || x.status === 'removed' ? x : { ...x, status: 'cancelled' })),
      };
    case 'debate.failed':
      return {
        ...prev,
        session: { ...s, status: 'failed', error: p.message || p.code || s.error },
      };
    default:
      return prev;
  }
}

function DetailStat({ icon: Icon, label, value }: { icon: typeof Users; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-line bg-panel px-3 py-2">
      <Icon size={13} className="shrink-0 text-faint" />
      <div className="min-w-0">
        <div className="text-[10px] leading-none text-faint">{label}</div>
        <div className="mono mt-1 truncate text-[11.5px] leading-none text-ink">{value}</div>
      </div>
    </div>
  );
}

function KeyValueList({ label, items, tone }: { label: string; items: string[]; tone: string }) {
  if (!items || items.length === 0) return null;
  return (
    <div className="mt-2.5 grid grid-cols-[4em_minmax(0,1fr)] items-start gap-2 text-[12px]">
      <span className="rounded-md px-1.5 py-0.5 text-center text-[10.5px] font-medium" style={{ background: tone, color: 'var(--text)' }}>
        {label}
      </span>
      <ul className="space-y-1 leading-relaxed text-muted [overflow-wrap:anywhere]">
        {items.map((point) => <li key={point}>{point}</li>)}
      </ul>
    </div>
  );
}

function reviewItems(m: DebateMessage) {
  return (m.structured?.reviews ?? []).filter((r) =>
    [r.strengths, r.weaknesses, r.omissions, r.risks, r.adoptable].some((items) => items?.length),
  );
}

// 保留正常的 Markdown 回复。结构化数据损坏时只在展开原文后显示，避免整屏代码。
function hasRawEnvelope(m: DebateMessage) {
  return m.stage !== 'independent' && !m.structured?.parsed &&
    /^(?:\s*\{|\s*\[\s*\{|\s*```(?:json|\s*\{))|\{\s*["“]?(?:reviews|opinions|decisions|summary|revised_plan)["”]?\s*:/i.test(m.content);
}

function outputSummary(m: DebateMessage) {
  if (hasRawEnvelope(m)) return '回复格式不完整，可展开原始公开输出。';
  if (m.stage === 'cross_review' && m.structured?.parsed) {
    const items = reviewItems(m);
    return items.length ? `已提交 ${items.length} 条分项评价` : '已完成交叉阅读';
  }
  if (m.stage === 'review' && m.structured?.parsed) return '已提交最终评审，详见最终结论。';
  const text = m.content.replace(/\s+/g, ' ');
  return text.length > 120 ? text.slice(0, 120) + '…' : text;
}

/** 单条公开输出：按阶段渲染结构化内容 + 修改前后对比 */
function MessageCard({
  m,
  participants,
  revisions,
}: {
  m: DebateMessage;
  participants: DebateParticipant[];
  revisions: DebateRevision[];
}) {
  const [openRaw, setOpenRaw] = useState(false);
  const ref = actorRef(participants, m.participant_id);
  const review = m.stage === 'cross_review' && m.structured?.parsed ? m.structured : null;
  const items = reviewItems(m);
  const recovered = review?.historical_opinions ?? [];
  const rawOnly = hasRawEnvelope(m);
  const revision = m.stage === 'revise' ? revisions.find((r) => r.participant_id === m.participant_id && r.round === m.round) : undefined;

  return (
    <article className="rounded-2xl border border-line bg-panel px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md px-1.5 py-0.5 text-[10.5px] font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
          {ref}
        </span>
        <span className="mono text-[10px] text-faint">第 {m.round} 轮 · {DEBATE_STAGE_LABELS[m.stage] || m.stage}</span>
        {m.structured?.repaired && <span className="text-[10.5px] text-muted">已整理原文格式</span>}
        <span className="mono ml-auto text-[10px] text-faint">
          {fmtTokens(m.token_in + m.token_out)} tokens · {fmtDuration(m.duration_ms)}
        </span>
      </div>

      {rawOnly ? (
        <p className="mt-2.5 text-[12px] leading-relaxed text-muted">
          未能完整识别这条回复。可展开原始公开输出查看详情。
        </p>
      ) : review ? (
        <div className="mt-2.5">
          {!items.length && !recovered.length && <div className="text-[12px] text-faint">本轮没有分项评价。</div>}
          <div className="flex flex-col gap-2">
            {items.map((r, idx) => (
              <div key={idx} className="rounded-xl border border-line bg-panel-strong px-3 py-2.5">
                <div className="flex items-center gap-1.5 text-[12px] text-ink">
                  <ArrowRight size={12} className="text-faint" />
                  评价 <span className="mono text-[11px]">{r.target_participant_id ? actorRef(participants, r.target_participant_id) : r.target_label}</span>
                </div>
                <KeyValueList label="优点" items={r.strengths || []} tone="var(--ok-soft)" />
                <KeyValueList label="不足" items={r.weaknesses || []} tone="var(--danger-soft)" />
                <KeyValueList label="遗漏" items={r.omissions || []} tone="color-mix(in srgb, var(--amber) 18%, transparent)" />
                <KeyValueList label="风险" items={r.risks || []} tone="var(--danger-soft)" />
                <KeyValueList label="可借鉴" items={r.adoptable || []} tone="var(--accent-soft)" />
              </div>
            ))}
            {recovered.length > 0 && (
              <section className="rounded-xl border border-line px-3 py-2.5 text-[12px] leading-relaxed [overflow-wrap:anywhere]">
                <h4 className="font-medium text-ink">原文中的不同意见 · {recovered.length}</h4>
                <p className="text-[11px] text-faint">从历史记录恢复，仅供查看，不改变当轮决策。</p>
                {recovered.map((op, index) => (
                  <div key={index} className="mt-2 border-t border-line pt-2">
                    <div className="text-[11px] text-muted">{op.target_label} · {OPINION_KIND_LABELS[op.kind]} · {SEVERITY_LABELS[op.severity]}优先级</div>
                    <p className="text-ink">{op.claim}</p>
                    {op.rationale && <p className="text-muted">{op.rationale}</p>}
                  </div>
                ))}
              </section>
            )}
          </div>
        </div>
      ) : m.stage === 'revise' && revision ? (
        <div className="mt-2.5">
          <div className="text-[12px] text-muted">
            <span className="text-faint">修改说明：</span>
            {revision.change_summary || '（模型未给出修改说明）'}
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {revision.accepted.length === 0 && revision.rejected.length === 0 && (
              <span className="text-[11.5px] text-faint">未明确回应任何意见（保持或重述了方案）</span>
            )}
            {revision.accepted.map((x) => (
              <span
                key={`a-${x.opinion_id}`}
                className="rounded-full px-2 py-0.5 text-[10.5px]"
                style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
                title={x.reason}
              >
                接受 · {x.claim || '意见'}
              </span>
            ))}
            {revision.rejected.map((x) => (
              <span
                key={`r-${x.opinion_id}`}
                className="rounded-full px-2 py-0.5 text-[10.5px]"
                style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}
                title={x.reason}
              >
                拒绝 · {x.claim || '意见'}：{x.reason || '未说明理由'}
              </span>
            ))}
          </div>
          <details className="mt-2.5 rounded-xl border border-line bg-panel-strong px-3 py-2" open>
            <summary className="cursor-pointer select-none text-[11.5px] text-muted">修改前后对比</summary>
            <div className="mt-2 grid gap-2 md:grid-cols-2">
              <div className="rounded-lg border border-line px-2.5 py-2">
                <div className="mono mb-1 text-[9.5px] tracking-[0.14em] text-faint">修改前</div>
                <div className="max-h-[220px] overflow-y-auto">
                  <Markdown content={revision.original_content} />
                </div>
              </div>
              <div className="rounded-lg border px-2.5 py-2" style={{ borderColor: 'color-mix(in srgb, var(--ok) 30%, var(--line))' }}>
                <div className="mono mb-1 text-[9.5px] tracking-[0.14em]" style={{ color: 'var(--ok)' }}>
                  修改后
                </div>
                <div className="max-h-[220px] overflow-y-auto">
                  <Markdown content={revision.revised_content} />
                </div>
              </div>
            </div>
          </details>
        </div>
      ) : m.stage === 'review' && m.structured?.parsed ? (
        <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-line bg-panel-strong px-3 py-2 text-[12px] text-muted">
          <CheckCircle2 size={13} style={{ color: 'var(--ok)' }} />
          评审模型已按结构化格式返回结论，完整内容见下方「最终结论」卡片。
        </div>
      ) : (
        <div className="mt-2.5">
          <Markdown content={m.content} />
        </div>
      )}

      {(rawOnly || m.structured?.parsed || (m.stage === 'revise' && revision)) && (
        <button type="button" aria-expanded={openRaw} className="msg-action mt-2" onClick={() => setOpenRaw((v) => !v)}>
          {openRaw ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          原始公开输出
        </button>
      )}
      {openRaw && (m.stage === 'cross_review' || m.stage === 'revise' || m.stage === 'review') && (
        <pre className="mono mt-2 max-h-[220px] overflow-auto whitespace-pre-wrap rounded-xl border border-line bg-panel-strong px-3 py-2 text-[11px] leading-relaxed text-muted [overflow-wrap:anywhere]">
          {m.content}
        </pre>
      )}
    </article>
  );
}

/** 最终结论卡片：综合方案 / 共识 / 分歧 / 权衡 / 风险 / 推荐 / 可执行任务 */
function ConclusionCard({ conclusion, onExport }: { conclusion: DebateConclusion; onExport: (format: 'markdown' | 'json') => void }) {
  const c = conclusion;
  return (
    <section
      className="fade-up rounded-[24px] border p-5"
      style={{
        borderColor: c.degraded ? 'color-mix(in srgb, var(--amber) 42%, var(--line))' : 'color-mix(in srgb, var(--ok) 38%, var(--line))',
        background: c.degraded ? 'color-mix(in srgb, var(--amber) 6%, var(--panel))' : 'color-mix(in srgb, var(--ok) 5%, var(--panel-strong))',
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles size={16} style={{ color: c.degraded ? 'var(--amber)' : 'var(--ok)' }} />
        <h3 className="text-[15px] font-semibold text-ink">最终结论</h3>
        <span
          className="mono rounded-full px-2 py-0.5 text-[9.5px]"
          style={{
            background: c.degraded ? 'color-mix(in srgb, var(--amber) 16%, transparent)' : 'var(--ok-soft)',
            color: c.degraded ? 'var(--amber)' : 'var(--ok)',
          }}
        >
          {c.degraded ? `降级结论 · ${c.stop_reason || '提前结束'}` : '模型评审通过'}
        </span>
        {c.reviewer_label && <span className="mono text-[10px] text-faint">评审：{c.reviewer_label}</span>}
        <div className="ml-auto flex items-center gap-1.5">
          <button type="button" className="ghost-btn h-8" onClick={() => onExport('markdown')}>
            <Download size={12} />
            Markdown
          </button>
          <button type="button" className="ghost-btn h-8" onClick={() => onExport('json')}>
            <Download size={12} />
            JSON
          </button>
        </div>
      </div>

      {c.degraded && (
        <div className="mt-3 rounded-xl border px-3 py-2 text-[12px] leading-relaxed text-ink" style={{ borderColor: 'color-mix(in srgb, var(--amber) 40%, transparent)', background: 'color-mix(in srgb, var(--amber) 10%, transparent)' }}>
          本次结论未经完整模型评审，由系统根据已产出的公开方案汇总生成，请结合各模型原始方案自行判断。
        </div>
      )}

      {c.summary && (
        <div className="mt-3 rounded-2xl border border-line bg-panel px-4 py-3">
          <div className="mono mb-1.5 text-[9.5px] tracking-[0.2em] text-faint">综合方案</div>
          <div className="text-[13px] leading-[1.85] text-ink">
            <Markdown content={c.summary} />
          </div>
        </div>
      )}

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        {c.consensus.length > 0 && (
          <div className="rounded-2xl border border-line bg-panel px-4 py-3">
            <div className="mono mb-2 text-[9.5px] tracking-[0.2em]" style={{ color: 'var(--ok)' }}>
              共同认可
            </div>
            <ul className="flex flex-col gap-1.5">
              {c.consensus.map((x, i) => (
                <li key={i} className="flex gap-2 text-[12.5px] leading-relaxed text-muted">
                  <CheckCircle2 size={13} className="mt-[3px] shrink-0" style={{ color: 'var(--ok)' }} />
                  <span>{x}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {c.recommendation && (c.recommendation.choice || c.recommendation.reason) && (
          <div className="rounded-2xl border border-line bg-panel px-4 py-3">
            <div className="mono mb-2 text-[9.5px] tracking-[0.2em]" style={{ color: 'var(--accent)' }}>
              推荐方案与理由
            </div>
            <div className="text-[13px] font-medium text-ink">{c.recommendation.choice || '（未指定唯一选项）'}</div>
            {c.recommendation.reason && <div className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{c.recommendation.reason}</div>}
            {(c.recommendation.alternatives || []).length > 0 && (
              <div className="mt-2 text-[11.5px] text-faint">备选：{(c.recommendation.alternatives || []).join('；')}</div>
            )}
          </div>
        )}
      </div>

      {c.disagreements.length > 0 && (
        <div className="mt-3 rounded-2xl border border-line bg-panel px-4 py-3">
          <div className="mono mb-2 text-[9.5px] tracking-[0.2em]" style={{ color: 'var(--danger)' }}>
            仍存分歧
          </div>
          <div className="flex flex-col gap-2.5">
            {c.disagreements.map((d, i) => (
              <div key={i} className="rounded-xl border border-line bg-panel-strong px-3 py-2.5">
                <div className="text-[12.5px] font-medium text-ink">{d.topic}</div>
                <div className="mt-1.5 flex flex-col gap-1">
                  {(d.positions || []).map((pos, j) => (
                    <div key={j} className="flex gap-2 text-[12px] leading-relaxed">
                      <span className="mono shrink-0 rounded-md px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                        {pos.model}
                      </span>
                      <span className="text-muted">{pos.stance}</span>
                    </div>
                  ))}
                </div>
                {d.reason && <div className="mt-1.5 text-[11.5px] text-faint">争议原因：{d.reason}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        {c.tradeoffs.length > 0 && (
          <div className="rounded-2xl border border-line bg-panel px-4 py-3">
            <div className="mono mb-2 text-[9.5px] tracking-[0.2em] text-faint">权衡 / 优缺点</div>
            <ul className="flex list-disc flex-col gap-1.5 pl-4">
              {c.tradeoffs.map((x, i) => (
                <li key={i} className="text-[12.5px] leading-relaxed text-muted">
                  {x}
                </li>
              ))}
            </ul>
          </div>
        )}
        {c.risks.length > 0 && (
          <div className="rounded-2xl border border-line bg-panel px-4 py-3">
            <div className="mono mb-2 text-[9.5px] tracking-[0.2em]" style={{ color: 'var(--amber)' }}>
              风险清单
            </div>
            <ul className="flex flex-col gap-1.5">
              {c.risks.map((x, i) => (
                <li key={i} className="flex gap-2 text-[12.5px] leading-relaxed text-muted">
                  <TriangleAlert size={12} className="mt-[4px] shrink-0" style={{ color: 'var(--amber)' }} />
                  <span>{x}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {c.tasks.length > 0 && (
        <div className="mt-3 rounded-2xl border border-line bg-panel px-4 py-3">
          <div className="mono mb-2 text-[9.5px] tracking-[0.2em] text-faint">可执行任务清单（仅为建议，不会自动执行）</div>
          <div className="flex flex-col gap-1.5">
            {c.tasks.map((t, i) => (
              <div key={i} className="flex items-start gap-2 rounded-xl border border-line bg-panel-strong px-3 py-2">
                <span
                  className="mono mt-[1px] shrink-0 rounded-md px-1.5 py-0.5 text-[9.5px]"
                  style={{
                    background: t.priority === 'high' ? 'var(--danger-soft)' : t.priority === 'low' ? 'var(--panel)' : 'color-mix(in srgb, var(--amber) 14%, transparent)',
                    color: t.priority === 'high' ? 'var(--danger)' : t.priority === 'low' ? 'var(--faint)' : 'var(--amber)',
                  }}
                >
                  {SEVERITY_LABELS[t.priority] || t.priority || '中'}优先
                </span>
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-ink">{t.title}</div>
                  {t.detail && <div className="mt-0.5 text-[11.5px] leading-relaxed text-muted">{t.detail}</div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export default function DebateView({
  providers,
  limits,
  activeSessionId,
  onActiveSessionChange,
  onOpenModels,
  onConversationsChanged,
}: Props) {
  const pickables = useMemo(() => buildPickables(providers), [providers]);
  const maxParticipants = limits?.max_participants ?? 5;
  const maxRounds = limits?.max_rounds ?? 3;

  // 发起讨论表单
  const [selected, setSelected] = useState<string[]>([]);
  const topicField = useRef<HTMLTextAreaElement>(null);
  const [goal, setGoal] = useState('');
  const [rounds, setRounds] = useState<number>(limits?.default_rounds ?? 1);
  const [tokenBudget, setTokenBudget] = useState<number>(limits?.token_budget ?? 32000);
  const [timeoutSec, setTimeoutSec] = useState<number>(limits?.timeout_seconds ?? 300);
  const [costBudget, setCostBudget] = useState<number>(limits?.cost_budget ?? 0);
  const [reviewerIdx, setReviewerIdx] = useState<string>('auto');
  const [advanced, setAdvanced] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // 历史
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // 当前讨论
  const [detail, setDetail] = useState<DebateDetail | null>(null);
  const [logs, setLogs] = useState<DebateLogEntry[]>([]);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [viewError, setViewError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // 讨论室的视图与筛选
  const [viewMode, setViewMode] = useState<'timeline' | 'columns' | 'graph'>('timeline');
  const [roundFilter, setRoundFilter] = useState<'all' | number>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(false);

  const mounted = useRef(true);
  const detailRef = useRef<DebateDetail | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // 同步后端护栏默认值（system/status 加载后）
  useEffect(() => {
    if (!limits) return;
    setRounds((r) => Math.min(Math.max(1, r), limits.max_rounds));
  }, [limits]);

  // 默认选中前两个可用模型
  useEffect(() => {
    if (selected.length > 0) return;
    const keys = Array.from(new Set(pickables.map((p) => p.key)));
    if (keys.length > 0) setSelected(keys.slice(0, Math.min(2, keys.length, maxParticipants)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickables, maxParticipants]);

  // 已选里的失效项清理（例如供应商被删除 / 停用）
  useEffect(() => {
    const valid = new Set(pickables.map((p) => p.key));
    setSelected((prev) => {
      const next = prev.filter((k) => valid.has(k));
      return next.length === prev.length ? prev : next;
    });
  }, [pickables]);

  // 提示自动消失
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await apiGet<{ debates: HistoryItem[]; total: number }>('/api/v1/debates?limit=60');
      if (mounted.current) setHistory(res.debates);
    } catch {
      /* 历史加载失败不阻塞主流程 */
    } finally {
      if (mounted.current) setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeSessionId) return;
    void loadHistory();
  }, [activeSessionId, loadHistory]);

  // ------------------------------------------------------------------ 订阅当前讨论（详情 + SSE）

  useEffect(() => {
    setDetail(null);
    setLogs([]);
    setPreviews({});
    setViewError(null);
    setActionError(null);
    setRoundFilter('all');
    setExpandedId(null);
    if (!activeSessionId) return;

    let disposed = false;
    const ctrl = new AbortController();
    const sid = activeSessionId;
    setLoadingDetail(true);

    const pushLog = (entry: DebateLogEntry) => {
      setLogs((prev) => {
        if (prev.some((x) => x.seq === entry.seq && x.type === entry.type)) return prev;
        const next = [...prev, entry];
        return next.length > 400 ? next.slice(next.length - 400) : next;
      });
    };

    const refresh = async () => {
      const d = await apiGet<DebateDetail>(`/api/v1/debates/${sid}`);
      if (disposed) return null;
      detailRef.current = d;
      setDetail(d);
      return d;
    };

    const run = async () => {
      try {
        const first = await refresh();
        if (disposed) return;
        setLoadingDetail(false);
        let terminal = Boolean(first && DEBATE_TERMINAL_STATUSES.includes(first.session.status));
        let after = 0;

        while (!disposed) {
          try {
            await streamDebateEvents(
              sid,
              after,
              (ev) => {
                if (disposed) return;
                after = Math.max(after, ev.seq);
                if (!terminal) setDetail((prev) => (prev ? applyEvent(prev, ev) : prev));
                const { entry, terminal: term } = describeDebateEvent(ev, (detailRef.current?.participants) || []);
                pushLog(entry);
                if (!terminal && ev.type === 'participant.delta') {
                  const stage = ev.payload.stage;
                  const preview = stage && stage !== 'independent'
                    ? `${DEBATE_STAGE_LABELS[stage] || '整理回复'} · 已接收 ${ev.payload.chars} 字符`
                    : String(ev.payload.preview || '');
                  setPreviews((p) => ({ ...p, [ev.payload.participant_id]: preview }));
                }
                if (ev.type === 'message.created') {
                  const pid = ev.payload.participant_id || ev.payload.message?.participant_id;
                  if (pid) setPreviews((p) => ({ ...p, [pid]: '' }));
                }
                if (ev.type === 'participant.failed' || ev.type === 'participant.removed') {
                  setPreviews((p) => ({ ...p, [ev.payload.participant_id]: '' }));
                }
                if (term) terminal = true;
              },
              ctrl.signal,
            );
          } catch (err) {
            if (disposed || (err instanceof DOMException && err.name === 'AbortError')) break;
            await sleep(1200);
            if (disposed) break;
            try {
              const d = await refresh();
              if (disposed) return;
              if (d && DEBATE_TERMINAL_STATUSES.includes(d.session.status)) terminal = true;
            } catch {
              /* 本地服务暂时不可用，继续重试事件流 */
            }
            if (terminal) break;
            continue;
          }
          if (disposed || terminal) break;
          // 事件流意外结束但会话未到终态：刷新后按最后 seq 续传
          try {
            const d = await refresh();
            if (disposed) return;
            if (d && DEBATE_TERMINAL_STATUSES.includes(d.session.status)) break;
          } catch {
            await sleep(1000);
          }
        }
        if (!disposed) {
          try {
            await refresh();
          } catch {
            /* ignore */
          }
        }
      } catch (err) {
        if (disposed) return;
        setLoadingDetail(false);
        setViewError(err instanceof ApiError ? err.message : '读取讨论详情失败，请确认本地服务在线');
      }
    };

    void run();
    return () => {
      disposed = true;
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSessionId]);

  // ------------------------------------------------------------------ 操作

  const togglePick = (key: string) => {
    setFormError(null);
    setSelected((prev) => {
      if (prev.includes(key)) {
        const next = prev.filter((k) => k !== key);
        if (Number(reviewerIdx) >= next.length) setReviewerIdx('auto');
        return next;
      }
      if (prev.length >= maxParticipants) {
        setFormError(`最多支持 ${maxParticipants} 个模型同时参与讨论`);
        return prev;
      }
      return [...prev, key];
    });
  };

  const buildParticipants = () => {
    const byKey = new Map(pickables.map((p) => [p.key, p]));
    return selected
      .map((k) => byKey.get(k))
      .filter((p): p is Pickable => Boolean(p))
      .map((p) => ({ provider_id: p.providerId, model: p.model }));
  };

  const createDebate = async (rawGoal?: string) => {
    if (creating) return;
    const text = (rawGoal ?? goal).trim();
    if (!text) {
      setFormError('请先填写讨论目标');
      return;
    }
    const participants = buildParticipants();
    if (participants.length === 0) {
      setFormError('请至少选择一个参与讨论的模型');
      return;
    }
    setCreating(true);
    setFormError(null);
    setActionError(null);
    try {
      const body: Record<string, unknown> = {
        goal: text,
        participants,
        rounds: Math.min(Math.max(1, Number(rounds) || 1), maxRounds),
        token_budget: Number(tokenBudget) || undefined,
        timeout_seconds: Number(timeoutSec) || undefined,
        cost_budget: Number(costBudget) || 0,
      };
      if (reviewerIdx !== 'auto' && Number(reviewerIdx) < participants.length) {
        body.reviewer_index = Number(reviewerIdx);
      }
      const res = await apiPost<{ session: DebateSession }>('/api/v1/debates', body, 30000);
      setGoal('');
      setReviewerIdx('auto');
      setNotice('讨论已发起，正在召唤参与模型…');
      onActiveSessionChange(res.session.id);
      onConversationsChanged();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : '发起讨论失败，请稍后重试');
    } finally {
      setCreating(false);
    }
  };

  const control = async (action: 'pause' | 'resume' | 'finish' | 'cancel') => {
    if (!activeSessionId || busy) return;
    setBusy(action);
    setActionError(null);
    try {
      await apiPost(`/api/v1/debates/${activeSessionId}/${action}`, {});
      if (action === 'pause') setNotice('暂停请求已提交：当前模型调用完成后挂起');
      if (action === 'resume') setNotice('继续请求已提交');
      if (action === 'finish') setNotice('已请求提前结束：不会再发起新阶段，将生成降级结论');
      if (action === 'cancel') setNotice('讨论已取消');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '操作失败，请稍后重试');
    } finally {
      setBusy(null);
    }
  };

  const retryParticipant = async (p: DebateParticipant) => {
    if (!activeSessionId) return;
    setBusy(`retry-${p.id}`);
    setActionError(null);
    try {
      await apiPost(`/api/v1/debates/${activeSessionId}/participants/${p.id}/retry`, {});
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              participants: prev.participants.map((x) => (x.id === p.id ? { ...x, status: 'queued', error: '' } : x)),
            }
          : prev,
      );
      setNotice(`${p.display_name} 已重新排队，将在当前阶段或下一阶段重试`);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '重试失败');
    } finally {
      setBusy(null);
    }
  };

  const removeParticipant = async (p: DebateParticipant) => {
    if (!activeSessionId) return;
    setBusy(`remove-${p.id}`);
    setActionError(null);
    try {
      await apiDelete(`/api/v1/debates/${activeSessionId}/participants/${p.id}`);
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              participants: prev.participants.map((x) => (x.id === p.id ? { ...x, status: 'removed', error: '' } : x)),
            }
          : prev,
      );
      setConfirmRemoveId(null);
      setNotice(`${p.display_name} 已移出讨论，后续阶段不再调用`);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '移出失败');
    } finally {
      setBusy(null);
    }
  };

  const exportDebate = async (format: 'markdown' | 'json') => {
    if (!activeSessionId) return;
    try {
      const res = await apiGet<{ filename: string; content: string }>(`/api/v1/debates/${activeSessionId}/export?format=${format}`, 20000);
      const blob = new Blob([res.content], { type: format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setNotice(`已导出 ${res.filename}`);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '导出失败');
    }
  };

  const deleteHistory = async (id: string) => {
    setBusy(`del-${id}`);
    setActionError(null);
    try {
      await apiDelete(`/api/v1/debates/${id}`);
      setConfirmDeleteId(null);
      if (activeSessionId === id) onActiveSessionChange(null);
      await loadHistory();
      onConversationsChanged();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '删除讨论失败');
    } finally {
      setBusy(null);
    }
  };

  const leaveActive = () => {
    onActiveSessionChange(null);
    void loadHistory();
  };

  // ------------------------------------------------------------------ 派生数据

  const session = detail?.session ?? null;
  const participants = detail?.participants ?? [];
  const messages = useMemo(() => [...(detail?.messages ?? [])].sort((a, b) => a.seq - b.seq), [detail]);
  const opinions = detail?.opinions ?? [];
  const revisions = detail?.revisions ?? [];
  const conclusion = detail?.conclusion ?? session?.conclusion ?? null;
  const isActive = Boolean(session && !DEBATE_TERMINAL_STATUSES.includes(session.status));
  const roundsInMessages = useMemo(() => Array.from(new Set(messages.map((m) => m.round))).sort((a, b) => a - b), [messages]);
  const visibleMessages = useMemo(
    () => (roundFilter === 'all' ? messages : messages.filter((m) => m.round === roundFilter)),
    [messages, roundFilter],
  );

  const providerNames = useMemo(() => {
    const names = new Set<string>();
    for (const p of participants) names.add(p.provider_name);
    if (names.size === 0) {
      for (const k of selected) {
        const hit = pickables.find((p) => p.key === k);
        if (hit) names.add(hit.providerName);
      }
    }
    return Array.from(names);
  }, [participants, selected, pickables]);

  const stageIdx = session ? STAGE_ORDER.indexOf(session.stage) : -1;
  const cost = session?.cost ?? {};
  const tokenUsed = Number(cost.tokens_used || 0);
  const tokenBudgetNum = Number(cost.budget || limits?.token_budget || 32000);
  const tokenPct = Math.min(100, Math.round((tokenUsed / Math.max(1, tokenBudgetNum)) * 100));
  const costBudgetNum = Number(cost.cost_budget || 0);

  const selectedModels = selected
    .map((k) => pickables.find((p) => p.key === k))
    .filter((p): p is Pickable => Boolean(p));

  // ================================================================== 渲染：讨论大厅

  if (!activeSessionId) {
    return (
      <div className="mx-auto w-full max-w-[1180px] px-7 pb-16 pt-3">
        <section className="fade-up glass rounded-[28px] p-7">
          <ModuleHeader icon={Users} title="多模型讨论室"
            description="多个模型先独立分析，再相互质询、修订方案，最后由评审模型汇总结论。">
            <button type="button" className="ghost-btn" onClick={onOpenModels}>
                模型中心
                <ArrowRight size={13} />
              </button>
          </ModuleHeader>
        </section>

        {(actionError || formError) && (
          <div className="mt-4 flex items-center gap-3 rounded-2xl border px-4 py-3" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'var(--danger-soft)' }}>
            <TriangleAlert size={15} style={{ color: 'var(--danger)' }} />
            <span className="text-[12.5px] text-ink">{actionError || formError}</span>
            <button type="button" className="icon-btn ml-auto h-7 w-7" onClick={() => { setActionError(null); setFormError(null); }} aria-label="关闭提示">
              <X size={13} />
            </button>
          </div>
        )}

        <div className="debate-setup mt-5 grid gap-5">
          {/* 发起表单 */}
          <section className="fade-up rounded-[24px] border border-line bg-panel p-5">
            <label className="block">
              <span className="mb-2 block">讨论议题</span>
              <textarea
                ref={topicField}
                className="quick-input"
                style={{ minHeight: 136, border: '1px solid var(--line-strong)', borderRadius: 9, padding: '12px 14px', background: 'var(--bg-elev)',fontSize:14 }}
                value={goal}
                onChange={(e) => {
                  setGoal(e.target.value);
                  setFormError(null);
                }}
                placeholder="描述希望模型一起讨论的问题、目标和限制条件…"
                maxLength={4000}
              />
            </label>
            <div className="topic-ideas">
              {!goal && ([
                [Layers, '比较方案', '对比本地部署和云端部署两种方案，从隐私、性能和维护成本三个方面说明取舍。'],
                [ShieldCheck, '评估风险', '请从安全、用户体验和工程实现三个角度，评估离线同步功能上线前的主要风险。'],
                [ListTree, '拆解计划', '为一款本地优先的知识库设计两周迭代计划，列出依赖关系和每一步的验收标准。'],
              ] as const).map(([Icon, title, example]) => (
                <button type="button" key={title} title={example} onClick={() => {
                  setGoal(example);
                  setFormError(null);
                  topicField.current?.focus();
                }}>
                  <Icon size={13}/>{title}
                </button>
              ))}
              <span>{goal.length} / 4000</span>
            </div>

            <div className="mt-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="debate-caption">参与模型</span>
                <span className="mono text-[10px] text-faint">已选 {selected.length} / {maxParticipants}</span>
              </div>
              {pickables.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line px-4 py-6 text-center">
                  <div className="text-[13px] text-muted">还没有可用的模型服务</div>
                  <div className="mt-1 text-[11.5px] text-faint">添加一个模型即可开始，选择多个模型可交叉讨论。</div>
                  <button type="button" className="primary-btn mt-3" style={{ height: 34 }} onClick={onOpenModels}>
                    配置模型
                  </button>
                </div>
              ) : (
                <div className="grid max-h-[260px] gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                  {pickables.map((p) => {
                    const idx = selected.indexOf(p.key);
                    const on = idx >= 0;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => togglePick(p.key)}
                        className="flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors"
                        style={{
                          borderColor: on ? 'color-mix(in srgb, var(--accent) 50%, var(--line))' : 'var(--line)',
                          background: on ? 'var(--accent-soft)' : 'var(--panel-strong)',
                        }}
                        title={`${p.providerName} · ${vendorLabel(p.vendor)} · ${p.model}`}
                      >
                        <span className="h-5 w-5 shrink-0"><ProviderMark vendor={p.vendor} /></span>
                        <span
                          className="mono grid h-5 w-5 shrink-0 place-items-center rounded-md text-[9.5px]"
                          style={{ background: on ? 'var(--accent)' : 'var(--panel)', color: on ? '#fff' : 'var(--faint)' }}
                        >
                          {on ? idx + 1 : '+'}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12.5px] text-ink">{p.model}</span>
                          <span className="mono block truncate text-[9.5px] text-faint">
                            {p.providerName} · {vendorLabel(p.vendor)}
                            {!p.hasKey && p.vendor !== 'ollama' ? ' · 未配置 Key' : ''}
                          </span>
                        </span>
                        {on && <CheckCircle2 size={13} className="shrink-0" style={{ color: 'var(--accent)' }} />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className="ghost-btn h-8" onClick={() => setAdvanced((v) => !v)}>
                {advanced ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                轮数 / 预算 / 超时 / 评审模型
              </button>
              <span className="mono text-[10px] text-faint">
                {rounds} 轮 · {fmtTokens(tokenBudget)} tokens · 最长 {timeoutSec}s{costBudget > 0 ? ` · 费用上限 ${costBudget}` : ''}
              </span>
            </div>

            {advanced && (
              <div className="mt-3 grid gap-3 rounded-2xl border border-line bg-panel-strong p-3.5 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-[11.5px] text-muted">讨论轮数（1–{maxRounds}）</span>
                  <input
                    className="field mono"
                    type="number"
                    min={1}
                    max={maxRounds}
                    value={rounds}
                    onChange={(e) => setRounds(Math.min(maxRounds, Math.max(1, Number(e.target.value) || 1)))}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11.5px] text-muted">Token 预算（400–400000）</span>
                  <input
                    className="field mono"
                    type="number"
                    min={400}
                    max={400000}
                    step={1000}
                    value={tokenBudget}
                    onChange={(e) => setTokenBudget(Number(e.target.value) || 0)}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11.5px] text-muted">超时（秒，10–1800）</span>
                  <input
                    className="field mono"
                    type="number"
                    min={10}
                    max={1800}
                    value={timeoutSec}
                    onChange={(e) => setTimeoutSec(Number(e.target.value) || 0)}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11.5px] text-muted">费用预算（0 表示不限制；按模型单价估算）</span>
                  <input
                    className="field mono"
                    type="number"
                    min={0}
                    step={0.01}
                    value={costBudget}
                    onChange={(e) => setCostBudget(Number(e.target.value) || 0)}
                  />
                </label>
                <label className="block sm:col-span-2">
                  <span className="mb-1 block text-[11.5px] text-muted">最终评审模型</span>
                  <select className="field" value={reviewerIdx} onChange={(e) => setReviewerIdx(e.target.value)}>
                    <option value="auto">自动（由第一个产出方案的模型评审）</option>
                    {selectedModels.map((p, i) => (
                      <option key={p.key} value={String(i)}>
                        P{i + 1} · {p.model}（{p.providerName}）
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className="primary-btn" style={{ height: 38 }} disabled={creating || pickables.length === 0} onClick={() => void createDebate()}>
                {creating ? <RefreshCw size={14} className="animate-spin" /> : <Send size={14} />}
                {creating ? '正在发起…' : '开始讨论'}
              </button>
              <span className="text-[11.5px] leading-relaxed text-faint">
                {selectedModels.length > 0 ? `将调用 ${selectedModels.length} 个模型，跨 ${new Set(selectedModels.map((p) => p.providerId)).size} 个供应商` : '至少选择 1 个模型'} · 讨论不会读写本机文件，也不会触发任何工具或审批
              </span>
            </div>
          </section>

          {/* 发送范围 + 护栏 */}
          <aside className="fade-up flex flex-col gap-4">
            <div className="rounded-[22px] border border-line bg-panel p-4">
              <section className="module-scene debate-map">
                <strong>{selected.length} 个模型</strong>
                <span>{rounds} 轮讨论</span>
                <ModuleArt scene="debate"/>
              </section>
              <h3 className="debate-caption mb-3">发送范围</h3>
              <div className="text-[12px] leading-relaxed text-muted">
                已选供应商
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {providerNames.length === 0 ? (
                    <span className="text-faint">尚未选择模型</span>
                  ) : (
                    providerNames.map((n) => (
                      <span key={n} className="chip">
                        {n}
                      </span>
                    ))
                  )}
                </div>
                <div className="mt-2.5 text-[11.5px] text-faint">
                  模型只会收到讨论议题和其他模型的公开方案。历史对话、文件、系统提示词和密钥不会包含在议题中。
                </div>
              </div>
            </div>

            <div className="rounded-[22px] border border-line bg-panel p-4">
              <h3 className="debate-caption mb-4">讨论限制</h3>
              <dl className="debate-limits">
                <div><dt>讨论轮数</dt><dd>默认 {limits?.default_rounds ?? 1} 轮 · 最多 {maxRounds} 轮</dd></div>
                <div><dt>模型上限</dt><dd>{maxParticipants} 个</dd></div>
                <div><dt>默认预算</dt><dd>{fmtTokens(limits?.token_budget ?? 32000)} tokens</dd></div>
                <div><dt>默认超时</dt><dd>{limits?.timeout_seconds ?? 300} 秒</dd></div>
              </dl>
              <div className="mt-2.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-faint">
                <ShieldCheck size={12} className="mt-[2px] shrink-0" />
                讨论结论仅供参考，不会自动执行任务、修改配置或批准高风险操作。
              </div>
            </div>
          </aside>
        </div>

        {/* 历史讨论 */}
        <section className="mt-7">
          <div className="mb-3 flex items-end justify-between px-1">
            <div>
              <h2 className="mt-1 text-[16px] font-medium text-ink">历史讨论</h2>
            </div>
            <button type="button" className="ghost-btn h-8" onClick={() => void loadHistory()}>
              <RefreshCw size={12} className={historyLoading ? 'animate-spin' : ''} />
              刷新
            </button>
          </div>
          {history.length === 0 ? (
            <div className="rounded-[22px] border border-dashed border-line px-6 py-8 text-center text-[12.5px] text-muted">
              {historyLoading ? '正在读取历史讨论…' : '还没有讨论记录。填写目标并选择模型，发起第一场多模型讨论。'}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {history.map((h) => {
                const tone = debateStatusTone(h.status);
                const hc = h.cost || {};
                return (
                  <article key={h.id} className="fade-up flex flex-wrap items-center gap-3 rounded-[20px] border border-line bg-panel px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ background: tone.bg, color: tone.fg }}>
                          {tone.label}
                        </span>
                        <span className="truncate text-[13px] font-medium text-ink">{h.goal}</span>
                      </div>
                      <div className="mono mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-faint">
                        <span>{fmtDateTime(h.created_at)}</span>
                        <span>{h.rounds} 轮</span>
                        <span>{h.participants.length} 个模型</span>
                        <span>{h.participants.map((p) => p.model).join(' · ')}</span>
                        <span>{fmtTokens(hc.tokens_used)} tokens</span>
                        <span>{fmtCost(hc.cost, hc.currency)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button type="button" className="ghost-btn h-8" onClick={() => onActiveSessionChange(h.id)}>
                        查看
                        <ArrowRight size={12} />
                      </button>
                      {confirmDeleteId === h.id ? (
                        <>
                          <button
                            type="button"
                            className="ghost-btn h-8"
                            style={{ color: 'var(--danger)', borderColor: 'color-mix(in srgb, var(--danger) 45%, transparent)' }}
                            disabled={busy === `del-${h.id}`}
                            onClick={() => void deleteHistory(h.id)}
                          >
                            确认删除
                          </button>
                          <button type="button" className="ghost-btn h-8" onClick={() => setConfirmDeleteId(null)}>
                            取消
                          </button>
                        </>
                      ) : (
                        <button type="button" className="ghost-btn h-8" onClick={() => setConfirmDeleteId(h.id)} aria-label="删除讨论">
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  }

  // ================================================================== 渲染：讨论进行页 / 详情

  if (loadingDetail && !detail) {
    return (
      <div className="mx-auto flex h-full w-full max-w-[1180px] flex-col items-center justify-center gap-3 px-7 py-16 text-muted">
        <RefreshCw size={18} className="animate-spin" />
        正在读取讨论详情与事件流…
      </div>
    );
  }

  if (!detail || !session) {
    return (
      <div className="mx-auto w-full max-w-[760px] px-7 py-14 text-center">
        <TriangleAlert size={22} className="mx-auto" style={{ color: 'var(--danger)' }} />
        <div className="mt-3 text-[14px] text-ink">{viewError || '讨论不存在或已被删除'}</div>
        <button type="button" className="ghost-btn mt-4" onClick={leaveActive}>
          <ArrowLeft size={13} />
          返回讨论大厅
        </button>
      </div>
    );
  }

  const stTone = debateStatusTone(session.status);

  return (
    <div className="mx-auto w-full max-w-[1400px] px-6 pb-8 pt-2">
      {/* 头部：目标、状态、护栏与操作 */}
      <section className="fade-up glass rounded-[24px] p-5">
        <div className="flex flex-wrap items-start gap-3">
          <button type="button" className="icon-btn mt-0.5 h-8 w-8" onClick={leaveActive} title="返回讨论大厅" aria-label="返回讨论大厅">
            <ArrowLeft size={15} />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium" style={{ background: stTone.bg, color: stTone.fg }}>
                <span className={`h-1.5 w-1.5 rounded-full ${stTone.active ? 'pulse-dot' : ''}`} style={{ background: stTone.fg, color: stTone.fg }} />
                {stTone.label}
              </span>
              <span className="mono text-[10px] text-faint">
                第 {Math.max(1, session.round)} / {session.rounds} 轮 · {DEBATE_STAGE_LABELS[session.stage] || '准备中'}
              </span>
              <span className="mono text-[10px] text-faint">· {participants.length} 个模型</span>
            </div>
            <h1 className="mt-1.5 text-[16.5px] font-semibold leading-snug text-ink">{session.goal}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {isActive && session.status !== 'paused' && (
              <button type="button" className="ghost-btn h-8" disabled={Boolean(busy)} onClick={() => void control('pause')}>
                <Pause size={12} />
                暂停
              </button>
            )}
            {isActive && session.status === 'paused' && (
              <button type="button" className="ghost-btn h-8" disabled={Boolean(busy)} onClick={() => void control('resume')}>
                <Play size={12} />
                继续
              </button>
            )}
            {isActive && (
              <button type="button" className="ghost-btn h-8" disabled={Boolean(busy)} onClick={() => void control('finish')} title="停止发起新阶段，直接生成降级结论">
                <Square size={12} />
                提前结束
              </button>
            )}
            {isActive && (
              <button
                type="button"
                className="ghost-btn h-8"
                style={{ color: 'var(--danger)', borderColor: 'color-mix(in srgb, var(--danger) 42%, transparent)' }}
                disabled={Boolean(busy)}
                onClick={() => void control('cancel')}
              >
                <XCircle size={12} />
                取消讨论
              </button>
            )}
            <button type="button" className="ghost-btn h-8" onClick={() => void exportDebate('markdown')}>
              <Download size={12} />
              导出
            </button>
            <button type="button" className="ghost-btn h-8" onClick={leaveActive}>
              <Plus size={12} />
              新讨论
            </button>
          </div>
        </div>

        {/* 指标条 */}
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <DetailStat icon={Gauge} label="Token 用量 / 预算" value={`${fmtTokens(tokenUsed)} / ${fmtTokens(tokenBudgetNum)}（${tokenPct}%）`} />
          <DetailStat
            icon={Coins}
            label="费用估算（按供应商单价）"
            value={fmtCost(cost.cost, cost.currency) + (costBudgetNum > 0 ? ` / 上限 ${costBudgetNum}` : '') + (cost.pricing_configured ? '' : ' · 未配置单价')}
          />
          <DetailStat icon={Activity} label="模型调用次数" value={String(cost.model_calls ?? 0)} />
          <DetailStat icon={Timer} label="超时上限" value={`${session.options?.timeout_seconds ?? limits?.timeout_seconds ?? 300} s · 每轮 ${session.rounds} 轮`} />
        </div>
        <div className="mt-2.5 h-1.5 overflow-hidden rounded-full" style={{ background: 'var(--panel-strong)' }}>
          <div
            className="h-full rounded-full transition-[width] duration-500"
            style={{ width: `${tokenPct}%`, background: tokenPct >= 90 ? 'var(--danger)' : 'linear-gradient(90deg, var(--accent), var(--accent2))' }}
          />
        </div>

        {/* 阶段进度 */}
        <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
          {STAGE_ORDER.map((st, i) => {
            const label = DEBATE_STAGE_LABELS[st];
            const hasStage = messages.some((m) => m.stage === st);
            const current = isActive && session.stage === st;
            const passed = session.status === 'completed' || stageIdx > i;
            const reached = passed || (stageIdx === i && hasStage);
            const inProgressHere = stageIdx === i && isActive;
            const skipped = !current && !inProgressHere && !hasStage && (passed || stageIdx > i) && (st === 'cross_review' || st === 'revise');
            const ok = reached || (session.status === 'completed' && st === 'review');
            const fg = current ? 'var(--accent)' : ok ? 'var(--ok)' : 'var(--faint)';
            const bg = current ? 'var(--accent-soft)' : ok ? 'var(--ok-soft)' : 'var(--panel)';
            return (
              <div key={st} className="flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[11px]" style={{ background: bg, color: fg }}>
                  {current ? <span className="pulse-dot h-1.5 w-1.5 rounded-full" style={{ background: fg, color: fg }} /> : ok ? <CheckCircle2 size={11} /> : <Circle size={10} />}
                  {i + 1}. {label}
                  {skipped && !inProgressHere ? '（跳过）' : ''}
                </span>
                {i < STAGE_ORDER.length - 1 && <ChevronRight size={12} className="text-faint" />}
              </div>
            );
          })}
        </div>

        {session.error && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-[12px] text-ink" style={{ borderColor: 'color-mix(in srgb, var(--danger) 42%, transparent)', background: 'var(--danger-soft)' }}>
            <AlertCircle size={13} className="mt-[2px] shrink-0" style={{ color: 'var(--danger)' }} />
            <span>{session.status === 'failed' ? `讨论失败：${session.error}` : session.error}</span>
          </div>
        )}
        {actionError && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border px-3 py-2 text-[12px] text-ink" style={{ borderColor: 'color-mix(in srgb, var(--danger) 42%, transparent)', background: 'var(--danger-soft)' }}>
            <TriangleAlert size={13} style={{ color: 'var(--danger)' }} />
            <span>{actionError}</span>
            <button type="button" className="icon-btn ml-auto h-6 w-6" onClick={() => setActionError(null)} aria-label="关闭提示">
              <X size={12} />
            </button>
          </div>
        )}
      </section>

      {/* 主体：左侧讨论区 + 右侧参与模型实时状态 */}
      <div className="debate-live mt-4 grid items-start gap-4">
        <div className="min-w-0">
          {/* 视图切换 + 轮次筛选 */}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="segmented">
              <button type="button" className={`segmented-item ${viewMode === 'timeline' ? 'active' : ''}`} onClick={() => setViewMode('timeline')}>
                <ListTree size={12} className="mr-1.5" />
                时间线
              </button>
              <button type="button" className={`segmented-item ${viewMode === 'columns' ? 'active' : ''}`} onClick={() => setViewMode('columns')}>
                <Layers size={12} className="mr-1.5" />
                并列对比
              </button>
              <button type="button" className={`segmented-item ${viewMode === 'graph' ? 'active' : ''}`} onClick={() => setViewMode('graph')}>
                <Network size={12} className="mr-1.5" />
                意见关系
              </button>
            </div>
            {roundsInMessages.length > 1 && viewMode !== 'graph' && (
              <div className="flex flex-wrap items-center gap-1">
                <button type="button" className={`chip cursor-pointer ${roundFilter === 'all' ? 'border-line-strong text-ink' : ''}`} onClick={() => setRoundFilter('all')}>
                  全部轮次
                </button>
                {roundsInMessages.map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`chip cursor-pointer ${roundFilter === r ? 'border-line-strong text-ink' : ''}`}
                    onClick={() => setRoundFilter(r)}
                  >
                    第 {r} 轮
                  </button>
                ))}
              </div>
            )}
            {conclusion && (
              <button
                type="button"
                className="ghost-btn h-8"
                onClick={() => document.getElementById('debate-conclusion')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              >
                <Sparkles size={12} />
                跳到最终结论
              </button>
            )}
            <span className="mono ml-auto text-[10px] text-faint">
              状态与用量均来自后端真实事件流 · 最近更新 {fmtClock(session.updated_at)}
            </span>
          </div>

          {/* 空状态 / 等待首个输出 */}
          {messages.length === 0 && !conclusion && (
            <div className="rounded-[22px] border border-dashed border-line px-6 py-10 text-center">
              <div className="mx-auto grid h-10 w-10 place-items-center rounded-2xl" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                {isActive ? <RefreshCw size={18} className="animate-spin" /> : <History size={18} />}
              </div>
              <div className="mt-3 text-[13px] text-ink">
                {isActive ? (session.status === 'paused' ? '讨论已暂停，点击右上角「继续」恢复' : '讨论已启动，等待各模型返回独立分析…') : '本次讨论没有产生任何公开输出'}
              </div>
              <div className="mt-1 text-[11.5px] text-faint">右侧卡片会随真实模型调用事件更新状态（排队 / 思考 / 流式输出 / 评审 / 修改）</div>
            </div>
          )}

          {/* 时间线 */}
          {viewMode === 'timeline' && messages.length > 0 && (
            <div className="flex flex-col gap-4">
              {Array.from(new Set(visibleMessages.map((m) => m.round)))
                .sort((a, b) => a - b)
                .map((r) => {
                  const roundMsgs = visibleMessages.filter((m) => m.round === r);
                  const mainStages = STAGE_ORDER.filter((st) => st !== 'review');
                  const finalMsgs = roundMsgs.filter((m) => m.stage === 'review');
                  return (
                    <div key={r} className="flex flex-col gap-3">
                      {roundsInMessages.length > 1 && (
                        <div className="flex items-center gap-2">
                          <span className="mono text-[9.5px] tracking-[0.2em] text-faint">ROUND {r}</span>
                          <span className="h-px flex-1" style={{ background: 'var(--line)' }} />
                        </div>
                      )}
                      {mainStages.map((st) => {
                        const msgs = roundMsgs.filter((m) => m.stage === st).sort((a, b) => a.seq - b.seq);
                        if (msgs.length === 0) return null;
                        return (
                          <div key={st}>
                            <div className="mb-1.5 flex items-center gap-2">
                              <span className="text-[12px] font-medium text-ink">{DEBATE_STAGE_LABELS[st]}</span>
                              <span className="mono text-[9.5px] text-faint">{msgs.length} 条公开输出</span>
                              <span className="h-px flex-1" style={{ background: 'var(--line)' }} />
                            </div>
                            <div className="flex flex-col gap-2">
                              {msgs.map((m) => (
                                <MessageCard key={m.id} m={m} participants={participants} revisions={revisions} />
                              ))}
                            </div>
                          </div>
                        );
                      })}
                      {finalMsgs.length > 0 && (
                        <div>
                          <div className="mb-1.5 flex items-center gap-2">
                            <span className="text-[12px] font-medium text-ink">最终评审输出</span>
                            <span className="h-px flex-1" style={{ background: 'var(--line)' }} />
                          </div>
                          <div className="flex flex-col gap-2">
                            {finalMsgs.map((m) => (
                              <MessageCard key={m.id} m={m} participants={participants} revisions={revisions} />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}

          {/* 并列对比 */}
          {viewMode === 'columns' && messages.length > 0 && (
            <div className="flex gap-3 overflow-x-auto pb-2">
              {participants.map((p) => {
                const mine = visibleMessages.filter((m) => m.participant_id === p.id);
                const planMsg = [...mine].reverse().find((m) => m.stage === 'independent' || m.stage === 'revise');
                const reviewMsg = [...mine].reverse().find((m) => m.stage === 'cross_review');
                const tone = participantTone(p.status);
                return (
                  <div key={p.id} className="flex w-[290px] shrink-0 flex-col gap-2 rounded-2xl border border-line bg-panel p-3.5" style={{ borderColor: tone.border }}>
                    <div className="flex items-center gap-2">
                      <span className="mono rounded-md px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                        P{p.position + 1}
                      </span>
                      <span className="h-4 w-4 shrink-0"><ProviderMark vendor={p.vendor} /></span>
                      <span className="truncate text-[12.5px] font-medium text-ink">{p.display_name}</span>
                      <span className="ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px]" style={{ background: tone.bg, color: tone.fg }}>
                        {tone.label}
                      </span>
                    </div>
                    <div className="mono text-[9.5px] text-faint">{p.provider_name} · {vendorLabel(p.vendor)}</div>
                    {!planMsg ? (
                      <div className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-[11.5px] text-faint">暂无方案输出</div>
                    ) : (
                      <div className="max-h-[360px] overflow-y-auto rounded-xl border border-line bg-panel-strong px-3 py-2.5">
                        <div className="mono mb-1.5 text-[9px] tracking-[0.16em] text-faint">
                          第 {planMsg.round} 轮 · {planMsg.kind === 'revision' ? '修改后方案' : '独立方案'}
                        </div>
                        <div className="text-[12px] leading-relaxed">
                          {hasRawEnvelope(planMsg) ? '方案格式不完整，可在讨论记录中查看原文。' : <Markdown content={planMsg.content} />}
                        </div>
                      </div>
                    )}
                    {reviewMsg && (
                      <div className="rounded-xl border border-line px-3 py-2 text-[11.5px] leading-relaxed text-muted">
                        <span className="text-faint">交叉阅读 · </span>
                        {reviewMsg.structured?.parsed === false
                          ? '查看讨论记录'
                          : `${reviewItems(reviewMsg).length} 条分项评价`}
                      </div>
                    )}
                    <div className="mono mt-auto flex flex-wrap gap-x-3 gap-y-1 text-[9.5px] text-faint">
                      <span>{fmtTokens(p.tokens_used)} tokens</span>
                      <span>{p.calls} 次调用</span>
                      <span>{fmtCost(p.cost, cost.currency)}</span>
                      <span>提出意见 {opinions.filter((o) => o.from_participant_id === p.id).length}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 意见关系 */}
          {viewMode === 'graph' && (
            <div className="rounded-2xl border border-line bg-panel p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium text-ink">不同意见与处理关系</span>
                <span className="mono text-[10px] text-faint">{opinions.length} 条意见</span>
                <div className="ml-auto flex flex-wrap gap-1.5">
                  {Object.entries(OPINION_KIND_LABELS).map(([k, label]) => {
                    const t = opinionKindTone(k);
                    return (
                      <span key={k} className="rounded-full px-2 py-0.5 text-[10px]" style={{ background: t.bg, color: t.fg }}>
                        {label}
                      </span>
                    );
                  })}
                </div>
              </div>
              {opinions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line px-4 py-7 text-center text-[12px] text-muted">
                  本次讨论没有模型提出不同意见。这是允许的：系统不会为了「讨论效果」强迫模型互相反对。
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {opinions.map((o) => {
                    const kt = opinionKindTone(o.kind);
                    const state = o.accepted === true ? { label: '已接受', fg: 'var(--ok)', bg: 'var(--ok-soft)' } : o.accepted === false ? { label: '已拒绝', fg: 'var(--danger)', bg: 'var(--danger-soft)' } : { label: '未回应', fg: 'var(--faint)', bg: 'var(--panel-strong)' };
                    const sev = SEVERITY_LABELS[o.severity] || o.severity;
                    return (
                      <div key={o.id} className="rounded-xl border border-line bg-panel-strong px-3.5 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md px-1.5 py-0.5 text-[10.5px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                            {o.from_label}
                          </span>
                          <ArrowRight size={12} className="text-faint" />
                          <span className="rounded-md px-1.5 py-0.5 text-[10.5px]" style={{ background: 'var(--panel)', color: 'var(--text)', border: '1px solid var(--line)' }}>
                            {o.target_label || '全体 / 无明确对象'}
                          </span>
                          <span className="rounded-full px-2 py-0.5 text-[10px]" style={{ background: kt.bg, color: kt.fg }}>
                            {kt.label}
                          </span>
                          <span className="mono text-[9.5px] text-faint">严重度 {sev} · 第 {o.round} 轮</span>
                          <span className="ml-auto rounded-full px-2 py-0.5 text-[10px]" style={{ background: state.bg, color: state.fg }}>
                            {state.label}
                          </span>
                        </div>
                        <div className="mt-2 text-[12.5px] font-medium leading-relaxed text-ink">{o.claim}</div>
                        {o.rationale && <div className="mt-1 text-[12px] leading-relaxed text-muted">理由：{o.rationale}</div>}
                        {o.response && (
                          <div className="mt-1.5 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-[11.5px] leading-relaxed text-muted">
                            <span className="text-faint">处理说明：</span>
                            {o.response}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 结论 */}
          {conclusion && (
            <div className="mt-4 scroll-mt-4" id="debate-conclusion">
              <ConclusionCard conclusion={conclusion} onExport={(f) => void exportDebate(f)} />
            </div>
          )}

          {/* 事件日志 */}
          <div className="mt-4 rounded-2xl border border-line bg-panel">
            <button type="button" className="flex w-full items-center gap-2 px-4 py-3 text-left" onClick={() => setLogOpen((v) => !v)}>
              {logOpen ? <ChevronDown size={13} className="text-faint" /> : <ChevronRight size={13} className="text-faint" />}
              <span className="text-[12.5px] font-medium text-ink">实时事件日志</span>
              <span className="mono text-[10px] text-faint">{logs.length} 条 · SSE seq 可续传</span>
              <span className="mono ml-auto text-[9.5px] text-faint">来自后端真实事件</span>
            </button>
            {logOpen && (
              <div className="max-h-[240px] overflow-y-auto border-t border-line px-4 py-2.5">
                {logs.length === 0 ? (
                  <div className="py-3 text-center text-[11.5px] text-faint">暂无事件</div>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {logs.map((l) => {
                      const color = l.tone === 'ok' ? 'var(--ok)' : l.tone === 'warn' ? 'var(--amber)' : l.tone === 'danger' ? 'var(--danger)' : l.tone === 'accent' ? 'var(--accent)' : 'var(--muted)';
                      return (
                        <li key={`${l.seq}-${l.type}`} className="flex items-start gap-2 text-[11px] leading-relaxed">
                          <span className="mono shrink-0 text-[9.5px] text-faint">#{l.seq}</span>
                          <span className="mono shrink-0 text-[9.5px] text-faint">{fmtClock(l.created_at)}</span>
                          <span style={{ color }}>{l.text}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* 底部输入框：发起新讨论（使用当前已选模型） */}
          <div className="composer mt-4 rounded-[22px] border p-3.5">
            <div className="flex items-center gap-2 text-[11px] text-faint">
              <Plus size={12} />
              发起新的讨论（当前选择 {selectedModels.length} 个模型：{selectedModels.map((p) => p.model).join(' · ') || '未选择'}）
              {selectedModels.length === 0 && (
                <button type="button" className="ml-auto text-[11px]" style={{ color: 'var(--accent)' }} onClick={leaveActive}>
                  去大厅选择模型
                </button>
              )}
            </div>
            <div className="mt-2 flex items-end gap-2">
              <textarea
                className="composer-input"
                rows={2}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="输入新的讨论目标，直接使用当前已选模型发起另一场讨论…"
                maxLength={4000}
              />
              <button
                type="button"
                className="primary-btn shrink-0"
                style={{ height: 36 }}
                disabled={creating || selectedModels.length === 0 || !goal.trim()}
                onClick={() => void createDebate()}
              >
                {creating ? <RefreshCw size={13} className="animate-spin" /> : <Send size={13} />}
                {creating ? '发起中…' : '发起讨论'}
              </button>
            </div>
            <div className="mt-1.5 text-[10.5px] leading-relaxed text-faint">
              将向 {providerNames.join('、') || '所选供应商'} 发送目标与公开方案；不包含历史对话、文件或任何 API Key。
            </div>
          </div>
        </div>

        {/* 右侧：参与模型实时状态卡片 */}
        <aside className="flex flex-col gap-2.5 xl:sticky xl:top-2">
          <div className="flex items-center justify-between px-1">
            <span className="mono text-[9.5px] tracking-[0.2em] text-faint">PARTICIPANTS · 实时状态</span>
            <span className="mono text-[9.5px] text-faint">{participants.filter((p) => !['removed', 'failed', 'cancelled'].includes(p.status)).length} 活跃 / {participants.length}</span>
          </div>
          {participants.map((p) => {
            const tone = participantTone(p.status);
            const mine = messages.filter((m) => m.participant_id === p.id);
            const lastMsg = mine[mine.length - 1];
            const preview = previews[p.id];
            const myOpinions = opinions.filter((o) => o.from_participant_id === p.id);
            const lastReview = [...mine].reverse().find((m) => m.stage === 'cross_review' && m.structured?.parsed);
            const reviewCount = lastReview ? reviewItems(lastReview).length : 0;
            const myRevision = revisions.filter((r) => r.participant_id === p.id);
            const expanded = expandedId === p.id;
            const working = isWorkingStatus(p.status);
            const canRetry = p.status === 'failed' && isActive;
            const canRemove = isActive && !['removed', 'cancelled'].includes(p.status);
            const summary = lastMsg ? outputSummary(lastMsg) : '';
            return (
              <article
                key={p.id}
                className="rounded-[20px] border px-3.5 py-3 transition-colors"
                style={{
                  borderColor: tone.border,
                  background: working ? 'color-mix(in srgb, var(--accent) 4%, var(--panel))' : 'var(--panel)',
                  opacity: p.status === 'removed' ? 0.62 : 1,
                }}
              >
                <div className="flex items-center gap-2">
                  <span className="mono grid h-6 w-6 shrink-0 place-items-center rounded-lg text-[10px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                    P{p.position + 1}
                  </span>
                  <span className="h-5 w-5 shrink-0"><ProviderMark vendor={p.vendor} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium text-ink">{p.display_name}</div>
                    <div className="mono truncate text-[9.5px] text-faint">
                      {p.provider_name} · {vendorLabel(p.vendor)} · {p.model}
                    </div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ background: tone.bg, color: tone.fg }}>
                    <span className={`h-1.5 w-1.5 rounded-full ${tone.active ? 'pulse-dot' : ''}`} style={{ background: tone.fg, color: tone.fg }} />
                    {tone.label}
                  </span>
                </div>

                <div className="mono mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[9.5px] text-faint">
                  <span>第 {p.round || session.round || 1} 轮</span>
                  <span>阶段：{DEBATE_STAGE_LABELS[p.stage] || DEBATE_STAGE_LABELS[session.stage] || '准备中'}</span>
                  <span>{p.calls} 次调用</span>
                  <span>最近耗时 {fmtDuration(p.last_latency_ms)}</span>
                </div>

                {working && preview && (
                  <div className="mt-2 rounded-xl border px-2.5 py-1.5 text-[11px] leading-relaxed text-muted" style={{ borderColor: 'color-mix(in srgb, var(--accent) 32%, transparent)', background: 'var(--accent-soft)' }}>
                    <span className="mono mr-1 text-[9.5px]" style={{ color: 'var(--accent)' }}>
                      流式输出
                    </span>
                    {preview.slice(-160)}
                  </div>
                )}
                {!working && summary && (
                  <div className="mt-2 line-clamp-2 text-[11px] leading-relaxed text-muted">
                    <span className="text-faint">最近输出：</span>
                    {summary}
                  </div>
                )}

                {p.error && (
                  <div className="mt-2 rounded-xl border px-2.5 py-1.5 text-[11px] leading-relaxed text-ink" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'var(--danger-soft)' }}>
                    <TriangleAlert size={11} className="mr-1 inline" style={{ color: 'var(--danger)' }} />
                    {p.error}
                  </div>
                )}

                <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[10.5px] text-muted">
                  <div>
                    <span className="text-faint">提出意见：</span>
                    <span className="mono">{myOpinions.length}</span> 条
                  </div>
                  <div>
                    <span className="text-faint">评价模型：</span>
                    <span className="mono">{reviewCount}</span> 个
                  </div>
                  <div>
                    <span className="text-faint">方案修改：</span>
                    {myRevision.length > 0 ? <span style={{ color: 'var(--ok)' }}>已修改 v{myRevision.length}</span> : <span className="text-faint">未修改</span>}
                  </div>
                  <div>
                    <span className="text-faint">费用：</span>
                    <span className="mono">{fmtCost(p.cost, cost.currency)}</span>
                  </div>
                  <div>
                    <span className="text-faint">Tokens：</span>
                    <span className="mono">{fmtTokens(p.tokens_used)}</span>
                  </div>
                  <div>
                    <span className="text-faint">最近耗时：</span>
                    <span className="mono">{fmtDuration(p.last_latency_ms)}</span>
                  </div>
                </div>

                {myOpinions.length > 0 && (
                  <div className="mt-2 flex flex-col gap-1">
                    {myOpinions.slice(0, 3).map((o) => {
                      const kt = opinionKindTone(o.kind);
                      return (
                        <div key={o.id} className="truncate rounded-lg px-2 py-1 text-[10.5px]" style={{ background: kt.bg, color: kt.fg }} title={o.claim}>
                          {o.accepted === true ? '已接受' : o.accepted === false ? '已拒绝' : '待回应'} · {kt.label}：{o.claim}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <button type="button" className="msg-action" onClick={() => setExpandedId(expanded ? null : p.id)} disabled={mine.length === 0}>
                    {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    {expanded ? '收起公开输出' : `展开公开输出（${mine.length}）`}
                  </button>
                  {canRetry && (
                    <button type="button" className="msg-action" disabled={busy === `retry-${p.id}`} onClick={() => void retryParticipant(p)}>
                      <RotateCcw size={12} />
                      重试
                    </button>
                  )}
                  {canRemove && confirmRemoveId !== p.id && (
                    <button type="button" className="msg-action" onClick={() => setConfirmRemoveId(p.id)}>
                      <UserMinus size={12} />
                      移出
                    </button>
                  )}
                  {confirmRemoveId === p.id && (
                    <>
                      <button
                        type="button"
                        className="msg-action"
                        style={{ color: 'var(--danger)' }}
                        disabled={busy === `remove-${p.id}`}
                        onClick={() => void removeParticipant(p)}
                      >
                        确认移出
                      </button>
                      <button type="button" className="msg-action" onClick={() => setConfirmRemoveId(null)}>
                        取消
                      </button>
                    </>
                  )}
                </div>

                {expanded && (
                  <div className="mt-2 flex max-h-[280px] flex-col gap-2 overflow-y-auto border-t border-line pt-2">
                    {mine.map((m) => (
                      <MessageCard key={m.id} m={m} participants={participants} revisions={revisions} />
                    ))}
                  </div>
                )}
              </article>
            );
          })}

          <div className="rounded-2xl border border-line bg-panel px-3.5 py-3 text-[11px] leading-relaxed text-faint">
            <div className="mb-1 flex items-center gap-1.5 text-muted">
              <ShieldCheck size={12} />
              共享内容由系统控制
            </div>
            模型之间只交换用户目标与公开方案/意见，不共享 API Key、系统配置、历史对话与本机文件；输出无法绕过审批或触发工具。
          </div>
        </aside>
      </div>

      {notice && (
        <div className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-line bg-elev px-4 py-2.5 text-[12px] text-ink shadow-lg">
          <CheckCircle2 size={13} style={{ color: 'var(--ok)' }} />
          {notice}
          <button type="button" className="icon-btn ml-1 h-6 w-6" onClick={() => setNotice(null)} aria-label="关闭提示">
            <X size={12} />
          </button>
        </div>
      )}
    </div>
  );
}
