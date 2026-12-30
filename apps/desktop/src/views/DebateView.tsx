import '../debate.css';
import { DebateDesk, OpinionMap, formats } from '../components/DebateDesk';
import { useDraft } from '../lib/useDraft';
import PromptLibrary from '../components/PromptLibrary';
import { ExcerptButton, useSaved } from '../components/ExcerptButton';
import { ModuleArt, ProviderMark } from '../components/ModuleArt';
import ModuleHeader from '../components/ModuleHeader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Copy, MessagesSquare, Scale, PenLine, SlidersHorizontal, GitFork, Search,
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

import RelayButton from './RelayButton';
import type { Visit } from '../lib/studio';

const strategies = [
  { id: 'general', label: '综合讨论', icon: MessagesSquare, hint: '多角度求解',
    placeholder: '描述你想解决的问题、背景和期望结果…', guide: '先给答案，再说明依据',
    example: '团队有两周时间改善首次使用体验。如何确定首先应该优化哪一步？', template: '背景与限制：\n希望得到的结果：' },
  { id: 'decision', label: '方案决策', icon: Scale, hint: '比较成本与收益',
    placeholder: '列出候选方案、判断标准和不可妥协的条件…', guide: '统一标准，明确首选和改选条件',
    example: '一个 5 人团队需要共享项目文档。对比本地部署和云端服务，优先考虑隐私与维护成本，给出选型建议。', template: '候选方案：\n优先考虑：\n不可接受的代价：' },
  { id: 'risk', label: '风险审查', icon: ShieldCheck, hint: '找漏洞与盲点',
    placeholder: '贴入待审方案，说明使用场景、风险边界和已知问题…', guide: '核查触发条件、影响与补救措施',
    example: '桌面应用将上线离线编辑和自动同步。请按影响列出三个最重要的数据一致性风险和验证方法。', template: '影响范围：\n已知限制：\n重点核查：' },
  { id: 'writing', label: '内容创作', icon: PenLine, hint: '逐稿打磨成品',
    placeholder: '写下主题、受众、语气、篇幅和必须保留的信息…', guide: '按要求交付成稿，评语单独展示',
    example: '给刚入行的开发者写一段 100 字以内的建议，主题是如何和 AI 结对编程。语气自然，只给正文。', template: '目标受众：\n语气与风格：\n字数与格式：' },
];

strategies.push(...formats);
function strategyOf(id: unknown) {
  return strategies.find(option => option.id === id) ?? strategies[0];
}

interface Props {
  visit:Visit;
  arena:()=>void;
  handoff:(s:string)=>void;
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
    const disabled = new Set((p.models ?? []).filter(m => m.enabled === false).map(m => m.model_id));
    for (const model of models) {
      if (disabled.has(model)) continue;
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
function CopyAnswer({ text, label = '复制答案' }: { text: string; label?: string }) {
  const [status, setStatus] = useState('');
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(''), 2000);
    return () => clearTimeout(timer);
  }, [status]);
  return <button type="button" className="ghost-btn db-copy" onClick={async () => {
    try { await navigator.clipboard.writeText(text); setStatus('已复制'); }
    catch { setStatus('复制失败，请手动选择'); }
  }}><Copy size={12} />{status || label}</button>;
}

function MessageCard({
  m,
  participants,
  revisions,
}: {
  m: DebateMessage;
  participants: DebateParticipant[];
  revisions: DebateRevision[];
}) {
  const [compact, setCompact] = useState(false);
  const [openRaw, setOpenRaw] = useState(false);
  const ref = actorRef(participants, m.participant_id);
  const review = m.stage === 'cross_review' && m.structured?.parsed ? m.structured : null;
  const items = reviewItems(m);
  const recovered = review?.historical_opinions ?? [];
  const rawOnly = hasRawEnvelope(m);
  const revision = m.stage === 'revise' ? revisions.find((r) => r.participant_id === m.participant_id && r.round === m.round) : undefined;

  return (
    <article className="db-message rounded-2xl border border-line bg-panel px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md px-1.5 py-0.5 text-[10.5px] font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
          {ref}
        </span>
        <span className="mono text-[10px] text-faint">第 {m.round} 轮 · {DEBATE_STAGE_LABELS[m.stage] || m.stage}</span>
        {m.structured?.repaired && <span className="text-[10.5px] text-muted">已整理原文格式</span>}
        <span className="mono ml-auto text-[10px] text-faint">
          {fmtTokens(m.token_in + m.token_out)} tokens · {fmtDuration(m.duration_ms)}
        </span>
        {!rawOnly && (m.stage === 'independent' || m.stage === 'revise') && <CopyAnswer text={m.content} label="复制" />}
        <button className="icon-btn" type="button" aria-label={compact ? '展开回答' : '折叠回答'} aria-expanded={!compact}
          onClick={() => setCompact(!compact)}>{compact ? <ChevronRight size={14}/> : <ChevronDown size={14}/>}</button>
      </div>
      {compact && <p className="mt-2 truncate text-xs text-muted">{outputSummary(m)}</p>}
      {!compact && <>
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
      </>}
    </article>
  );
}

/** 最终结论卡片：综合方案 / 共识 / 分歧 / 权衡 / 风险 / 推荐 / 可执行任务 */
function ConclusionCard({ goal, conclusion, onExport, follow, session }: { goal: string; session: DebateSession; follow: () => void; conclusion: DebateConclusion; onExport: (format: 'markdown' | 'json') => void }) {
  const c = conclusion;
  const saved = useSaved(session.conversation_id);
  // Only flag explicit, unambiguous upper bounds in the current request.
  const request = goal.split('\n本次追问\n').at(-1) ?? goal;
  const matches = [...request.normalize('NFKC').matchAll(
    /(?:不超过|最多|至多|上限为?|限)\s*(\d{1,5})\s*个?字(?!节)|(?<![\d.,])(\d{1,5})\s*个?字\s*(?:以内|之内|以下|内)/g
  )];
  const limit = matches.length === 1 ? Number(matches[0][1] || matches[0][2]) : 0;
  const length = Array.from((c.summary || '').replace(/\s/g, '')).length;
  return (
    <section
      className="db-answer fade-up rounded-[24px] border p-5" data-degraded={c.degraded}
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
          {c.degraded ? `降级结论 · ${c.stop_reason || '提前结束'}` : '已综合评审'}
        </span>
        {c.reviewer_label && <span className="mono text-[10px] text-faint">评审：{c.reviewer_label}</span>}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {c.summary && <ExcerptButton source={session.id} saved={saved.includes(session.id)} debate/>}
          {c.summary && <CopyAnswer text={c.summary}/>}
          {c.summary && <button type="button" className="ghost-btn h-8" title="用原议题与公开结论创建可编辑的新讨论" onClick={follow}><MessagesSquare size={13}/>继续追问</button>}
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
          <div className="db-final-text">
            <Markdown content={c.summary} />
          </div>
          {!c.degraded && length > 0 && (
            <div className="db-count" data-over={!!limit && length > limit}>
              <span>{length} {limit > 0 ? ' / ' + limit : ''} 字符{limit > 0 && length > limit ? ' · 超出 ' + (length - limit) + ' 个' : ''}</span>
              按原文计数，含标点，不含空白
            </div>
          )}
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
  visit,
  providers,
  limits,
  activeSessionId,
  onActiveSessionChange,
  onOpenModels,
  onConversationsChanged,
  arena,
  handoff,
}: Props) {
  const pickables = useMemo(() => buildPickables(providers), [providers]);
  const maxParticipants = limits?.max_participants ?? 5;
  const maxRounds = limits?.max_rounds ?? 3;

  // 发起讨论表单
  const [selection, storeSelection] = useDraft('debate-participants');
  const selected: string[] = useMemo(() => selection ? JSON.parse(selection) : [], [selection]);
  const setSelected = useCallback((next: string[]) => storeSelection(JSON.stringify(next)), [storeSelection]);
  const topicField = useRef<HTMLTextAreaElement>(null);
  const [goal, setGoal] = useDraft('debate');
  const [rounds, setRounds] = useState<number>(limits?.default_rounds ?? 1);
  const [tokenBudget, setTokenBudget] = useState<number>(limits?.token_budget ?? 32000);
  const [timeoutSec, setTimeoutSec] = useState<number>(limits?.timeout_seconds ?? 300);
  const [costBudget, setCostBudget] = useState<number>(limits?.cost_budget ?? 0);
  const [reviewerKey, setReviewerKey] = useDraft('debate-reviewer');
  const [strategy, setStrategy] = useDraft('debate-strategy');
  const [modelFilter, setModelFilter] = useState('');
  const [historyFilter, setHistoryFilter] = useState('');
  const [stageFilter, setStageFilter] = useState('all');
  const [speaker, setSpeaker] = useState('');
  const [messageQuery, setMessageQuery] = useState('');
  const [detail, setDetail] = useState<DebateDetail | null>(null);
  const [fullGoal, setFullGoal] = useState(false);
  const [clipped, setClipped] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const node = heading.current;
    if (!node || fullGoal) return;
    const observer = new ResizeObserver(() => setClipped(node.scrollHeight > node.clientHeight + 1));
    observer.observe(node);
    return () => observer.disconnect();
  }, [fullGoal, detail?.session.id]);
  const [confirmStop, setConfirmStop] = useState<'finish' | 'cancel' | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // 历史
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // 当前讨论
  const [logs, setLogs] = useState<DebateLogEntry[]>([]);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [viewError, setViewError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // 讨论室的视图与筛选
  const [viewChoice, setViewMode] = useState<'auto' | 'timeline' | 'columns' | 'graph' | 'result' | 'replay'>('auto');
  const [focusPerson,focusOn]=useState('');
  const [frame,seek]=useState(0);
  const [play,animate]=useState(false);
  const [more,expand]=useState(false);
  const [followWho,followWith]=useState('');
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

  useEffect(() => {
    if (!pickables.length) return;
    const valid = new Set(pickables.map(p => p.key));
    if (!selection) setSelected([...valid].slice(0, Math.min(2, maxParticipants)));
    else {
      const next = selected.filter(k => valid.has(k)).slice(0, maxParticipants);
      if (next.length !== selected.length) setSelected(next);
      if (reviewerKey && !next.includes(reviewerKey)) setReviewerKey('');
    }
  }, [pickables, selection, selected, maxParticipants, reviewerKey, setReviewerKey, setSelected]);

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
    setViewMode('auto');
    focusOn('');seek(0);animate(false);followWith('');
    setStageFilter('all');
    setSpeaker('');
    setMessageQuery('');
    setFullGoal(false);
    setClipped(false);
    setConfirmStop(null);
    setConfirmRemoveId(null);
    setLogOpen(false);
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
                if (!terminal && (ev.type==='debate.votes'||ev.type==='debate.intervention')) void refresh().catch(()=>{});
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
    if (selected.includes(key)) setSelected(selected.filter(k => k !== key));
    else if (selected.length >= maxParticipants) setFormError(`最多支持 ${maxParticipants} 个模型同时参与讨论`);
    else setSelected([...selected, key]);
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
      topicField.current?.focus();
      return;
    }
    const participants = buildParticipants();
    if (participants.length<2 && ['sides','redblue','blind','tournament','vote'].includes(direction.id)) {
      setFormError('该模式至少需要两个不同模型。');
      return;
    }
    if (participants.length === 0) {
      setFormError('请至少选择一个参与讨论的模型');
      return;
    }
    if (!Number.isInteger(tokenBudget) || tokenBudget < 400 || tokenBudget > 400000 ||
        !Number.isInteger(timeoutSec) || timeoutSec < 10 || timeoutSec > 1800 ||
        !Number.isFinite(costBudget) || costBudget < 0 || costBudget > 100000) {
      setAdvanced(true);
      setFormError('请检查预算范围。Token 需为 400–400000 的整数，超时为 10–1800 秒，费用为 0–100000。');
      return;
    }
    setCreating(true);
    setFormError(null);
    setActionError(null);
    try {
      const body: Record<string, unknown> = {
        goal: text,
        participants,
        strategy: direction.id,
        rounds: effectiveRounds,
        token_budget: Number(tokenBudget) || undefined,
        timeout_seconds: Number(timeoutSec) || undefined,
        cost_budget: Number(costBudget) || 0,
      };
      const reviewerIndex = selectedModels.findIndex(p => p.key === reviewerKey);
      if (reviewerIndex >= 0) body.reviewer_index = reviewerIndex;
      const res = await apiPost<{ session: DebateSession }>('/api/v1/debates', body, 30000);
      setGoal('');
      setNotice(null);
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
  const viewMode = viewChoice === 'auto' ? (conclusion ? 'result' : 'timeline') : viewChoice;
  useEffect(()=>{
    if(!play||viewMode!=='replay')return;
    if(frame>=messages.length-1){animate(false);return}
    const timer=window.setTimeout(()=>seek(f=>f+1),3600);
    return ()=>clearTimeout(timer);
  },[play,frame,viewMode,messages.length]);
  const visibleMessages = useMemo(() => messages.filter(m =>
    (roundFilter === 'all' || m.round === roundFilter) &&
    (viewMode !== 'timeline' || (
      (stageFilter === 'all' || m.stage === stageFilter) &&
      (!speaker || m.participant_id === speaker) &&
      m.content.toLowerCase().includes(messageQuery.trim().toLowerCase())
    ))), [messages, roundFilter, viewMode, stageFilter, speaker, messageQuery]);

  const providerNames = useMemo(() => {
    const names = new Set<string>();
    for (const k of selected) {
      const hit = pickables.find((p) => p.key === k);
      if (hit) names.add(hit.providerName);
    }
    return Array.from(names);
  }, [selected, pickables]);

  const stageIdx = session ? STAGE_ORDER.indexOf(session.stage) : -1;
  const cost = session?.cost ?? {};
  const tokenUsed = Number(cost.tokens_used || 0);
  const tokenBudgetNum = Number(cost.budget || limits?.token_budget || 32000);
  const tokenPct = Math.min(100, Math.round((tokenUsed / Math.max(1, tokenBudgetNum)) * 100));
  const costBudgetNum = Number(cost.cost_budget || 0);

  const selectedModels = selected
    .map((k) => pickables.find((p) => p.key === k))
    .filter((p): p is Pickable => Boolean(p));

  const effectiveRounds = selectedModels.length < 2 ? 1 : rounds;
  const direction = strategyOf(strategy);
  const filteredModels = pickables.filter(p =>
    (p.model + ' ' + p.providerName + ' ' + vendorLabel(p.vendor)).toLowerCase().includes(modelFilter.trim().toLowerCase()));
  const filteredHistory = history.filter(h => [h.goal, ...h.participants.map(p => p.model)].join(' ').toLowerCase()
    .includes(historyFilter.trim().toLowerCase()));

  // Copy into the editor only. A new request always requires an explicit submission.
  const reuse = (h: DebateSession, roster: DebateParticipant[], follow = false, issue='') => {
    const chosen = [...roster].sort((a, b) => a.position - b.position)
      .map(p => ({ id: p.id, key: p.provider_id + '::' + p.model }))
      .filter(p => pickables.some(option => option.key === p.key)).slice(0, maxParticipants);
    const previous = h.options ?? {};
    const question = follow && conclusion?.summary
      ? '原议题\n' + h.goal.slice(0, 1550) + '\n\n上次公开结论\n' + conclusion.summary.slice(0, 2000) + '\n\n本次追问\n'
      : h.goal;
    setGoal(issue?'请围绕以下争议点重新评审，说明可核实依据、反例与改变判断的条件。\n'+issue.slice(0,1450)+'\n原议题\n'+h.goal.slice(0,2400):question);
    setStrategy((issue||roster.length===1&&follow)?'general':strategyOf(previous.strategy).id);
    setRounds(Math.min(maxRounds, h.rounds));
    setTokenBudget(previous.token_budget ?? limits?.token_budget ?? 32000);
    setCostBudget(previous.cost_budget ?? 0);
    setTimeoutSec(previous.timeout_seconds ?? limits?.timeout_seconds ?? 300);
    setReviewerKey(chosen.find(p => p.id === previous.reviewer_participant_id)?.key ?? '');
    setSelected(chosen.map(p => p.key));
    setModelFilter('');
    setFormError(chosen.length < roster.length ? '部分原模型已不可用，请重新核对参与模型。'
      : follow && (h.goal.length > 1550 || (conclusion?.summary.length ?? 0) > 2000) ? '上次内容过长，已截取部分上下文，请核对。' : null);
    onActiveSessionChange(null);
    requestAnimationFrame(() => {
      const field = topicField.current;
      field?.scrollIntoView({ block: 'center' });
      field?.focus();
      field?.setSelectionRange(question.length, question.length);
    });
  };

  if (!activeSessionId) {
    return (
      <div className="mx-auto w-full max-w-[1180px] px-7 pb-16 pt-3">
        <section className="fade-up glass rounded-[28px] p-7">
          <ModuleHeader page="debate" title="多模型讨论室" badge="2.0"
            description="独立作答、交叉评审，再把不同观点整理成一份可用的答案。">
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

        <div className="db-studio">
          <div className="db-editor">
            <div className="db-compose">
            <h2 className="db-heading"><span>01</span>讨论方向
              <button className="ghost-btn ml-auto" aria-expanded={more} onClick={()=>expand(!more)}>
                {more?'收起':'全部 11 种模式'}<ChevronDown size={14}/></button>
            </h2>
            <div className="db-kind" role="group" aria-label="讨论方向">
              {(more?strategies:strategies.filter((s,i)=>i<4||(s.id===direction.id))).map(({ id, label, icon: Icon, hint }) => (
                <button key={id} type="button" data-kind={id} aria-pressed={direction.id === id}
                  onClick={() => { setStrategy(id); topicField.current?.focus(); }}>
                  <Icon size={17} /><span>{label}</span><small>{hint}</small>
                </button>
              ))}
              {more&&<button type="button" className="db-arena-link" onClick={arena}><ArrowRight size={17}/><span>去竞技场</span><small>人工盲评打分</small></button>}
            </div>
            <section className="db-pad">
              <div className="db-caption">
                <label className="db-heading" htmlFor="debate-topic"><span aria-hidden="true">02</span>讨论议题</label>
                <span>{goal.length.toLocaleString()} / 4,000</span>
              </div>
              <textarea id="debate-topic" ref={topicField} value={goal} maxLength={4000}
                onChange={e => { setGoal(e.target.value); setFormError(null); }}
                onKeyDown={e => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void createDebate();
                  }
                }} placeholder={direction.placeholder} />
              <div className="db-pad-foot">
                <PromptLibrary input={topicField} draft={goal} surface="debate" limit={4000} disabled={creating}
                  onInsert={value => { setGoal(value); setFormError(null); }}/>
                {!goal.trim() ? (
                  <button type="button" onClick={() => { setGoal(direction.example); topicField.current?.focus(); }}>
                    <Sparkles size={13} />填入示例
                  </button>
                ) : (
                  <button type="button" onClick={() => {
                    const end = goal.trimEnd() + '\n\n' + direction.template;
                    if (end.length <= 4000 && !goal.includes(direction.template)) setGoal(end);
                    topicField.current?.focus();
                  }} disabled={goal.includes(direction.template) || goal.length + direction.template.length + 2 > 4000}
                  title={direction.template}><Plus size={13} />补充约束模板</button>
                )}
                <span>{direction.guide}</span>
              </div>
            </section>

            </div>
            <div className="db-caption db-roster">
              <h2 className="db-heading"><span>03</span>参与模型 <em>{selectedModels.length} / {maxParticipants}</em></h2>
              {pickables.length > 4 && <input type="search" placeholder="查找模型或供应商" aria-label="查找模型或供应商" className="field"
                value={modelFilter} onChange={e => setModelFilter(e.target.value)} />}
            </div>
            {pickables.length > 0 ? (
              <div className="db-grid">
                {filteredModels.map(p => {
                  const index = selected.indexOf(p.key);
                  return (
                    <button type="button" key={p.key} aria-pressed={index >= 0} onClick={() => togglePick(p.key)}
                      title={p.providerName + ' · ' + p.model}>
                      <div className="db-logo"><ProviderMark vendor={p.vendor} /></div>
                      <div><strong>{p.model}</strong>
                        <small>{p.providerName}{!p.hasKey && p.vendor !== 'ollama' ? ' · 未配置 Key' : ''}</small>
                      </div>
                      <span>{index >= 0 ? 'P' + (index + 1) : <Plus size={14} />}</span>
                    </button>
                  );
                })}
                {!filteredModels.length && <small>没有匹配的模型，请修改搜索条件。</small>}
              </div>
            ) : (
              <div className="db-empty">
                <div className="db-logo"><Network size={18} /></div>
                <div><strong>添加第一个模型</strong><small>单模型可独立作答与评审，选择两个以上可交叉讨论。</small></div>
                <button type="button" className="ghost-btn" onClick={onOpenModels}>配置模型<ArrowRight size={13}/></button>
              </div>
            )}
          </div>
          <aside className="db-options">
            <div className="db-map">
              <div aria-live="polite">
                <span className="db-format">{direction.label}</span>
                <strong>{selectedModels.length || '未选'}{selectedModels.length ? ' 个模型' : '模型'}</strong>
                <small>{selectedModels.length ? (selectedModels.length === 1 ? '独立作答 · 最终评审' : rounds + ' 轮讨论 · 交叉评审') : '选择模型后开始'}</small>
              </div>
              <ModuleArt scene="debate" />
            </div>
            {selectedModels.length > 0 && (
              <ol className="db-lineup" aria-label="已选模型">
                {selectedModels.map((model, index) => (
                  <li key={model.key}>
                    <div className="db-logo"><ProviderMark vendor={model.vendor} /></div>
                    <div>
                      <strong title={model.model}>{model.model}</strong>
                      <small>P{index + 1} · {model.providerName}{model.key === reviewerKey && ' · 评审'}</small>
                    </div>
                    <button type="button" className="icon-btn" disabled={creating}
                      aria-label={'移除参与模型 ' + model.model} title="从本次讨论中移除"
                      onClick={() => togglePick(model.key)}><X size={14} /></button>
                  </li>
                ))}
              </ol>
            )}
            <div className="db-config">
              <div className="db-caption">
                <h2>讨论轮数</h2>
                <div className="db-rounds" role="group" aria-label="讨论轮数">
                  {Array.from({ length: maxRounds }, (_, i) => i + 1).map(n =>
                    <button type="button" key={n} aria-pressed={effectiveRounds === n}
                      disabled={selectedModels.length < 2 && n > 1} onClick={() => setRounds(n)}>{n}</button>)}
                </div>
              </div>
              <label>最终评审模型
                <select className="field" value={selected.includes(reviewerKey) ? reviewerKey : ''} onChange={e => setReviewerKey(e.target.value)}>
                  <option value="">自动 · 首个可用方案</option>
                  {selectedModels.map((p, i) => <option key={p.key} value={p.key}>P{i+1} · {p.model}（{p.providerName}）</option>)}
                </select>
              </label>
              <button type="button" className="db-caption db-tune" aria-expanded={advanced} onClick={() => setAdvanced(v => !v)}>
                <span><SlidersHorizontal size={13}/>预算与超时</span>
                <small>{fmtTokens(tokenBudget)} · {timeoutSec}s{costBudget > 0 && ' · ' + costBudget}{advanced ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}</small>
              </button>
              {advanced && (
                <div className="db-budget">
                  <label>Token 预算<input className="field" type="number" min={400} max={400000} value={tokenBudget || ''}
                    onChange={e => setTokenBudget(Number(e.target.value))}/></label>
                  <label>超时（秒）<input className="field" type="number" min={10} max={1800} value={timeoutSec || ''}
                    onChange={e => setTimeoutSec(Number(e.target.value))}/></label>
                  <label>费用预算（按单价估算，0 不限制）<input className="field" type="number" min={0} max={100000} step={0.01}
                    value={costBudget} onChange={e => setCostBudget(Number(e.target.value))}/></label>
                </div>
              )}
              <div className="db-scope">
                <div><ShieldCheck size={14}/>发送范围</div>
                {providerNames.length > 0 && <b>{providerNames.join(' · ')}</b>}
                仅共享本次议题、公开方案和意见。不会自动读取历史对话、文件或执行工具。
              </div>
              <button type="button" className="primary-btn db-submit" disabled={creating || !selectedModels.length}
                onClick={() => void createDebate()}>
                {creating ? <RefreshCw size={14} className="animate-spin" /> : <Send size={14} />}
                {creating ? '正在发起…' : '开始讨论'}<kbd>Ctrl ↵</kbd>
              </button>
              {!!selectedModels.length && <small className="db-forecast" title="首次独立作答，每轮交叉评审及按需修订，最后一次综合评审。不含失败重试。">
                预计调用 {selectedModels.length === 1 ? 2 :
                  ((1 + effectiveRounds) * selectedModels.length + 1) + ' – ' + ((1 + 2 * effectiveRounds) * selectedModels.length + 1)} 次，重试另计
              </small>}
            </div>
          </aside>
        </div>

        {/* 历史讨论 */}
        <section className="mt-7 db-past">
          <div className="mb-3 flex items-end justify-between px-1">
            <div>
              <h2 className="mt-1 text-[16px] font-medium text-ink">历史讨论</h2>
            </div>
            {history.length > 0 && <input className="field ml-auto" type="search" value={historyFilter} aria-label="搜索近期讨论" placeholder="查找近期议题或模型" onChange={e => setHistoryFilter(e.target.value)} />}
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
              {filteredHistory.length === 0 && <small>最近 60 条记录中没有匹配的讨论。</small>}
              {filteredHistory.map((h) => {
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
                        <span>{hc.pricing_configured ? fmtCost(hc.cost, hc.currency) : '费用未知'}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button type="button" className="ghost-btn h-8" onClick={() => reuse(h, h.participants)} title="复用议题、参与模型与预算"><GitFork size={12}/>复用</button>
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
    <div className="db-room mx-auto w-full max-w-[1400px] px-6 pb-8 pt-2">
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
                {strategyOf(session.options?.strategy).label} · 第 {Math.max(1, session.round)} / {session.rounds} 轮
              </span>
              <span className="mono text-[10px] text-faint">· {participants.length} 个模型</span>
            </div>
            <h1 ref={heading} className="db-goal" data-full={fullGoal}>{session.goal}</h1>
            {(clipped || fullGoal) &&
              <button type="button" className="text-xs text-muted" onClick={() => setFullGoal(!fullGoal)}>{fullGoal ? '收起议题' : '完整议题'}</button>}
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
              <button type="button" className="ghost-btn h-8" disabled={Boolean(busy)} onClick={() => setConfirmStop('finish')} title="停止发起新阶段，直接生成降级结论">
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
                onClick={() => setConfirmStop('cancel')}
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

        {isActive && confirmStop && <div className="db-confirm" role="alert">
          {confirmStop === 'cancel' ? '取消将中止本场讨论，保留已有记录。' : '提前结束将停止后续阶段，仅整理已有回答。'}
          <button type="button" className="ghost-btn" onClick={() => setConfirmStop(null)}>返回</button>
          <button type="button" className="ghost-btn" disabled={!!busy} onClick={() => {
            void control(confirmStop); setConfirmStop(null);
          }}>{confirmStop === 'cancel' ? '确认取消讨论' : '确认结束'}</button>
        </div>}
        {/* 指标条 */}
        <div className="db-stats mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <DetailStat icon={Gauge} label="Token 用量 / 预算" value={`${fmtTokens(tokenUsed)} / ${fmtTokens(tokenBudgetNum)}（${tokenPct}%）`} />
          <DetailStat
            icon={Coins}
            label="费用估算（按供应商单价）"
            value={(cost.pricing_configured ? fmtCost(cost.cost, cost.currency) : '未知 · 未配置单价') + (costBudgetNum > 0 ? ` / 上限 ${costBudgetNum}` : '')}
          />
          <DetailStat icon={Activity} label="模型调用次数" value={String(cost.model_calls ?? 0)} />
          <DetailStat icon={Timer} label="超时上限" value={`${session.options?.timeout_seconds ?? limits?.timeout_seconds ?? 300} 秒`} />
        </div>
        <div className="mt-2.5 h-1.5 overflow-hidden rounded-full" style={{ background: 'var(--panel-strong)' }}>
          <div
            className="h-full rounded-full transition-[width] duration-500"
            style={{ width: `${tokenPct}%`, background: tokenPct >= 90 ? 'var(--danger)' : 'linear-gradient(90deg, var(--accent), var(--accent2))' }}
          />
        </div>

        <div className="db-steps" aria-label="按阶段查看讨论">
          {STAGE_ORDER.map((st, i) => {
            const count = messages.filter(m => m.stage === st).length;
            const current = isActive && session.stage === st;
            const skipped = !count && !current && (session.status === 'completed' || stageIdx > i);
            return <button key={st} type="button" disabled={!count}
              aria-current={current ? 'step' : undefined}
              onClick={() => {
                setStageFilter(st); setViewMode('timeline'); setRoundFilter('all'); setMessageQuery(''); setSpeaker('');
              }}>
              {current ? <Activity size={14}/> : count ? <CheckCircle2 size={14}/> : <Circle size={12}/>}
              {DEBATE_STAGE_LABELS[st]}
              <span>{current ? (session.status === 'paused' ? '暂停' : '进行中') : count || (skipped ? '已跳过' : '—')}</span>
            </button>;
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
      <DebateDesk session={session} key={session.id} active={isActive} onNotes={notes=>setDetail(prev=>prev&&prev.session.id===session.id?
        {...prev,session:{...prev.session,options:{...prev.session.options,notes}}}:prev)}/>
      <div className="debate-live mt-4 grid items-start gap-4">
        <div className="min-w-0">
          {/* 视图切换 + 轮次筛选 */}
          <div className="db-switch mb-3 flex flex-wrap items-center gap-2">
            <div className="segmented">
              {conclusion && <button type="button" className={`segmented-item ${viewMode === 'result' ? 'active' : ''}`} onClick={() => setViewMode('result')}>
                <Sparkles size={13} className="mr-1.5"/>最终答案
              </button>}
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
              {messages.length>0&&<button className={'segmented-item '+(viewMode==='replay'?'active':'')} onClick={()=>setViewMode('replay')}><Play size={13}/>回放</button>}
            </div>
            {roundsInMessages.length > 1 && (viewMode === 'timeline' || viewMode === 'columns') && (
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
            <span className="mono ml-auto text-[10px] text-faint">更新于 {fmtClock(session.updated_at)}</span>
          </div>
          {viewMode === 'timeline' && !!messages.length && (
            <div className="db-filters">
              <label><Search size={13}/><input type="search" value={messageQuery} placeholder="搜索公开回答" aria-label="搜索公开回答"
                onChange={e => { setViewMode('timeline'); setMessageQuery(e.target.value); }} /></label>
              <select aria-label="按模型筛选" value={speaker} onChange={e => { setViewMode('timeline'); setSpeaker(e.target.value); }}>
                <option value="">全部模型</option>
                {participants.map(p => <option key={p.id} value={p.id}>P{p.position + 1} · {p.display_name}</option>)}
              </select>
              <select aria-label="按阶段筛选" value={stageFilter} onChange={e => { setViewMode('timeline'); setStageFilter(e.target.value); }}>
                <option value="all">全部阶段</option>
                {STAGE_ORDER.map(st => <option key={st} value={st}>{DEBATE_STAGE_LABELS[st]}</option>)}
              </select>
              <span>{visibleMessages.length} 条</span>
              {(messageQuery || speaker || stageFilter !== 'all' || roundFilter !== 'all') &&
                <button type="button" onClick={() => {
                  setStageFilter('all'); setSpeaker(''); setMessageQuery(''); setRoundFilter('all');
                }}>重置</button>}
            </div>
          )}
          {viewMode === 'timeline' && !!messages.length && !visibleMessages.length &&
            <p className="p-6 text-center text-sm text-muted">此条件下没有匹配的回答</p>}

          {/* 空状态 / 等待首个输出 */}
          {messages.length === 0 && !conclusion && (
            <div className="rounded-[22px] border border-dashed border-line px-6 py-10 text-center">
              <div className="mx-auto grid h-10 w-10 place-items-center rounded-2xl" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                {isActive ? <RefreshCw size={18} className="animate-spin" /> : <History size={18} />}
              </div>
              <div className="mt-3 text-[13px] text-ink">
                {isActive ? (session.status === 'paused' ? '讨论已暂停，点击右上角「继续」恢复' : '讨论已启动，等待各模型返回独立分析…') : '本次讨论没有产生任何公开输出'}
              </div>
              <div className="mt-1 text-[11.5px] text-faint">可以先切换到其他页面，返回后将同步最新进度。</div>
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
            <div className="db-compare flex gap-3 overflow-x-auto pb-2">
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
                          {!hasRawEnvelope(planMsg) && <CopyAnswer text={planMsg.content} label="复制"/>} 第 {planMsg.round} 轮 · {planMsg.kind === 'revision' ? '修改后方案' : '独立方案'}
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
                      <span>{cost.pricing_configured ? fmtCost(p.cost, cost.currency) : '未知'}</span>
                      <span>提出意见 {opinions.filter((o) => o.from_participant_id === p.id).length}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {viewMode==='replay'&&messages[frame]&&<>
            <div className="db-scrub">
              <button className="ghost-btn" onClick={()=>{if(frame===messages.length-1)seek(0);animate(!play)}}>{play?<Pause size={14}/>:<Play size={14}/>}{play?'暂停回放':'播放'}</button>
              <input type="range" aria-label="回放进度" min={0} max={messages.length-1} value={frame} onChange={e=>{animate(false);seek(+e.target.value)}}/>
              {frame+1} / {messages.length}
            </div>
            <MessageCard key={messages[frame].id} m={messages[frame]} participants={participants} revisions={revisions}/>
          </>}
          {/* 意见关系 */}
          {viewMode === 'graph' && (
            <div className="rounded-2xl border border-line bg-panel p-4">
              {opinions.length>0&&<OpinionMap people={participants} current={focusPerson} select={focusOn} opinions={opinions}/>}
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
                  {opinions.filter(o=>!focusPerson||[o.from_participant_id,o.target_participant_id].includes(focusPerson)).map((o) => {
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
                        {!isActive&&<button className="ghost-btn" onClick={()=>reuse(session,participants,false,o.claim+'\n'+o.rationale)}>仅重议此点<ArrowRight size={12}/></button>}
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
          {conclusion && viewMode === 'result' && (
            <div className="mt-4 scroll-mt-4" id="debate-conclusion">
              <div className="db-transfer">
                <select className="field" value={followWho} onChange={e=>followWith(e.target.value)} aria-label="追问对象">
                  <option value="">原参与模型</option>
                  {participants.map(p=><option key={p.id} value={p.id}>{p.model} · {p.provider_name}</option>)}
                </select>
                <button className="ghost-btn" onClick={()=>reuse(session,participants.filter(p=>!followWho||followWho===p.id),true)}><MessagesSquare size={14}/>定向追问</button>
                {session.status==='completed' && <RelayButton visit={visit} source={{kind:'debate',id:session.id,seat:0,
                  excerpt:[conclusion.summary,...conclusion.tasks.map((t,i)=>(i+1)+'. '+t.title+' '+t.detail)].join('\n')}}/>}
                <button className="primary-btn" onClick={()=>handoff(['请根据以下公开讨论结果拟订可审批的执行方案，先核对约束与风险。',...conclusion.tasks.map((t,i)=>(i+1)+'. '+t.title+' '+t.detail),'结论',conclusion.summary,'原议题',session.goal].join('\n'))}>转为任务草稿<ArrowRight size={14}/></button>
              </div>
              <ConclusionCard session={session} goal={session.goal} follow={() => reuse(session, participants, true)} conclusion={conclusion} onExport={(f) => void exportDebate(f)} />
            </div>
          )}

          {/* 事件日志 */}
          <div className="mt-4 rounded-2xl border border-line bg-panel">
            <button type="button" className="flex w-full items-center gap-2 px-4 py-3 text-left" onClick={() => setLogOpen((v) => !v)}>
              {logOpen ? <ChevronDown size={13} className="text-faint" /> : <ChevronRight size={13} className="text-faint" />}
              <span className="text-[12.5px] font-medium text-ink">实时事件日志</span>
              <span className="mono text-[10px] text-faint">{logs.length} 条</span>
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

          {formError && <p className="mt-3 text-xs" role="alert" style={{color: 'var(--danger)'}}>{formError}</p>}
          <div className="composer mt-4 rounded-[22px] border p-3.5">
            <div className="flex items-center gap-2 text-[11px] text-faint">
              <Plus size={12} />
              另开讨论 · {direction.label} · {effectiveRounds} 轮（{selectedModels.length} 个模型：{selectedModels.map((p) => p.model).join(' · ') || '未选择'}）
              <button type="button" className="ml-auto text-[11px]" style={{ color: 'var(--accent)' }} onClick={leaveActive}>
                修改配置
              </button>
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
              发送至 {providerNames.join('、') || '所选供应商'} · 预算 {fmtTokens(tokenBudget)} Token · 不会附带上次讨论的内容。
            </div>
          </div>
        </div>

        {/* 右侧：参与模型实时状态卡片 */}
        <aside className="flex flex-col gap-2.5 xl:sticky xl:top-2">
          <div className="flex items-center justify-between px-1">
            <span className="mono text-[9.5px] tracking-[0.2em] text-faint">参与模型</span>
            <span className="mono text-[9.5px] text-faint">{isActive ? participants.filter(p => isWorkingStatus(p.status)).length + ' 工作中 / ' : '共 '}{participants.length} 个模型</span>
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
                className="db-participant rounded-[20px] border px-3.5 py-3 transition-colors"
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
                    <span className="mono">{cost.pricing_configured ? fmtCost(p.cost, cost.currency) : '未知'}</span>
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
