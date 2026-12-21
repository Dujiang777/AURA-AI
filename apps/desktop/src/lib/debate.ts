import {
  DEBATE_STAGE_LABELS,
  DEBATE_STATUS_LABELS,
  OPINION_KIND_LABELS,
  PARTICIPANT_STATUS_LABELS,
  type DebateEvent,
  type DebateLogEntry,
  type DebateParticipant,
  type ParticipantStatus,
} from './types';

export const VENDOR_LABELS: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  deepseek: 'DeepSeek',
  zhipu: '智谱 AI',
  qwen: '通义千问',
  moonshot: '月之暗面',
  xiaomi: '小米 MiMo',
  ollama: 'Ollama 本地',
  openai_compatible: 'OpenAI 兼容',
  custom: '自定义',
};

export function vendorLabel(vendor: string | undefined | null): string {
  if (!vendor) return '自定义';
  return VENDOR_LABELS[vendor] ?? vendor;
}

export interface Tone {
  fg: string;
  bg: string;
  border: string;
  label: string;
  active?: boolean;
}

/** 参与者状态 → 颜色与标签（所有状态都来自后端真实事件，不在前端伪造「思考中」） */
export function participantTone(status: ParticipantStatus): Tone {
  const label = PARTICIPANT_STATUS_LABELS[status] ?? status;
  switch (status) {
    case 'thinking':
      return { fg: 'var(--accent2)', bg: 'color-mix(in srgb, var(--accent2) 14%, transparent)', border: 'color-mix(in srgb, var(--accent2) 42%, transparent)', label, active: true };
    case 'streaming':
      return { fg: 'var(--accent)', bg: 'var(--accent-soft)', border: 'color-mix(in srgb, var(--accent) 45%, transparent)', label, active: true };
    case 'reviewing':
    case 'challenging':
      return { fg: 'var(--amber)', bg: 'color-mix(in srgb, var(--amber) 14%, transparent)', border: 'color-mix(in srgb, var(--amber) 42%, transparent)', label, active: true };
    case 'revising':
      return { fg: 'var(--accent)', bg: 'var(--accent-soft)', border: 'color-mix(in srgb, var(--accent) 45%, transparent)', label, active: true };
    case 'queued':
      return { fg: 'var(--muted)', bg: 'var(--panel-strong)', border: 'var(--line)', label };
    case 'completed':
      return { fg: 'var(--ok)', bg: 'var(--ok-soft)', border: 'color-mix(in srgb, var(--ok) 40%, transparent)', label };
    case 'failed':
      return { fg: 'var(--danger)', bg: 'var(--danger-soft)', border: 'color-mix(in srgb, var(--danger) 42%, transparent)', label };
    case 'cancelled':
      return { fg: 'var(--danger)', bg: 'var(--danger-soft)', border: 'color-mix(in srgb, var(--danger) 32%, transparent)', label };
    case 'removed':
      return { fg: 'var(--faint)', bg: 'var(--panel)', border: 'var(--line)', label };
    case 'waiting_approval':
      return { fg: 'var(--amber)', bg: 'color-mix(in srgb, var(--amber) 14%, transparent)', border: 'color-mix(in srgb, var(--amber) 42%, transparent)', label };
    default:
      return { fg: 'var(--muted)', bg: 'var(--panel)', border: 'var(--line)', label };
  }
}

export function debateStatusTone(status: string): Tone {
  const label = DEBATE_STATUS_LABELS[status] ?? status;
  switch (status) {
    case 'running':
      return { fg: 'var(--accent)', bg: 'var(--accent-soft)', border: 'color-mix(in srgb, var(--accent) 42%, transparent)', label, active: true };
    case 'paused':
      return { fg: 'var(--amber)', bg: 'color-mix(in srgb, var(--amber) 14%, transparent)', border: 'color-mix(in srgb, var(--amber) 42%, transparent)', label };
    case 'completed':
      return { fg: 'var(--ok)', bg: 'var(--ok-soft)', border: 'color-mix(in srgb, var(--ok) 40%, transparent)', label };
    case 'failed':
      return { fg: 'var(--danger)', bg: 'var(--danger-soft)', border: 'color-mix(in srgb, var(--danger) 42%, transparent)', label };
    case 'cancelled':
      return { fg: 'var(--muted)', bg: 'var(--panel-strong)', border: 'var(--line)', label };
    default:
      return { fg: 'var(--muted)', bg: 'var(--panel-strong)', border: 'var(--line)', label };
  }
}

export function opinionKindTone(kind: string): { fg: string; bg: string; label: string } {
  const label = OPINION_KIND_LABELS[kind] ?? kind;
  switch (kind) {
    case 'factual_error':
      return { fg: 'var(--danger)', bg: 'var(--danger-soft)', label };
    case 'logical_error':
      return { fg: 'var(--amber)', bg: 'color-mix(in srgb, var(--amber) 14%, transparent)', label };
    case 'technical_disagreement':
      return { fg: 'var(--accent2)', bg: 'color-mix(in srgb, var(--accent2) 12%, transparent)', label };
    case 'preference':
      return { fg: 'var(--muted)', bg: 'var(--panel-strong)', label };
    default:
      return { fg: 'var(--ok)', bg: 'var(--ok-soft)', label };
  }
}

export function isWorkingStatus(status: ParticipantStatus): boolean {
  return ['thinking', 'streaming', 'reviewing', 'challenging', 'revising'].includes(status);
}

export function fmtTokens(n: number | undefined | null): string {
  const v = Number(n || 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return String(v);
}

export function fmtCost(cost: number | undefined | null, currency: string | undefined): string {
  const v = Number(cost || 0);
  const cur = currency || '';
  if (!cur) return v > 0 ? v.toFixed(4) : '—';
  const symbol = cur === 'CNY' ? '¥' : cur === 'USD' ? '$' : cur === 'MIXED' ? '' : `${cur} `;
  return `${symbol}${v.toFixed(v > 0 && v < 0.01 ? 5 : 4)}${cur === 'MIXED' ? ' (多币种)' : ''}`;
}

export function fmtDuration(ms: number | undefined | null): string {
  const v = Number(ms || 0);
  if (v <= 0) return '—';
  if (v < 1000) return `${v} ms`;
  return `${(v / 1000).toFixed(1)} s`;
}

export function fmtClock(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

export function fmtDateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return '';
  }
}

export function actorRef(participants: DebateParticipant[], participantId: string | null | undefined): string {
  if (!participantId) return '系统';
  const p = participants.find((x) => x.id === participantId);
  if (!p) return '未知模型';
  return `P${p.position + 1} · ${p.display_name}`;
}

export interface EventLogResult {
  entry: DebateLogEntry;
  /** 事件携带的会话终态（用于停止 SSE 重连） */
  terminal?: 'completed' | 'failed' | 'cancelled';
}

/** 把后端 SSE 事件转成可读的中文事件日志（所有条目都来自真实事件） */
export function describeDebateEvent(ev: DebateEvent, participants: DebateParticipant[]): EventLogResult {
  const p = ev.payload || {};
  const base = { seq: ev.seq, type: ev.type, created_at: ev.created_at };
  const who = (pid?: string) => actorRef(participants, pid);
  switch (ev.type) {
    case 'debate.created':
      return { entry: { ...base, tone: 'info', text: `讨论已创建 · ${participants.length || (p.participants as unknown[] | undefined)?.length || 1} 个模型参与` } };
    case 'debate.started':
      return { entry: { ...base, tone: 'accent', text: `讨论开始 · ${p.rounds ?? '?'} 轮` } };
    case 'round.started':
      return { entry: { ...base, tone: 'info', text: `第 ${p.round} / ${p.rounds} 轮开始` } };
    case 'stage.started':
      return { entry: { ...base, tone: 'accent', text: `第 ${p.round} 轮进入「${p.label || DEBATE_STAGE_LABELS[p.stage] || p.stage}」` } };
    case 'stage.completed': {
      if (p.stage === 'review') {
        return { entry: { ...base, tone: p.degraded ? 'warn' : 'ok', text: `最终评审${p.degraded ? '降级完成（未形成完整模型评审）' : '完成'}` } };
      }
      const count = Array.isArray(p.succeeded) ? p.succeeded.length : 0;
      return { entry: { ...base, tone: count > 0 ? 'ok' : 'warn', text: `第 ${p.round} 轮「${p.label || DEBATE_STAGE_LABELS[p.stage] || p.stage}」完成 · ${count} 个模型产出` } };
    }
    case 'participant.status': {
      const label = PARTICIPANT_STATUS_LABELS[p.status] ?? p.status;
      const tone = participantTone(p.status).fg === 'var(--danger)' ? 'danger' : isWorkingStatus(p.status) ? 'info' : 'info';
      return { entry: { ...base, tone, text: `${who(p.participant_id)} → ${label}${p.stage ? `（${DEBATE_STAGE_LABELS[p.stage] || p.stage}）` : ''}` } };
    }
    case 'participant.failed':
      return { entry: { ...base, tone: 'danger', text: `${who(p.participant_id)} 调用失败：${p.message || p.code || '未知错误'}` } };
    case 'participant.retried':
      return { entry: { ...base, tone: 'warn', text: `${who(p.participant_id)} 已重新排队，等待重试` } };
    case 'participant.removed':
      return { entry: { ...base, tone: 'warn', text: `${who(p.participant_id)} 已被移出讨论` } };
    case 'participant.delta':
      return { entry: { ...base, tone: 'info', text: `${who(p.participant_id)} 正在流式输出（已 ${p.chars} 字）` } };
    case 'message.created': {
      const m = p.message || {};
      const kindLabel: Record<string, string> = { analysis: '独立分析', review: '交叉评审', revision: '方案修改', final: '评审结论' };
      return { entry: { ...base, tone: 'ok', text: `${who(m.participant_id)} 提交${kindLabel[m.kind] || m.kind || '内容'}（${m.token_in + m.token_out} tokens · ${fmtDuration(m.duration_ms)}）` } };
    }
    case 'opinion.created': {
      const o = p.opinion || {};
      return { entry: { ...base, tone: 'warn', text: `${o.from_label} 对 ${o.target_label || '全体'} 提出异议：${OPINION_KIND_LABELS[o.kind] || o.kind}「${String(o.claim || '').slice(0, 40)}」` } };
    }
    case 'opinion.updated': {
      const o = p.opinion || {};
      const state = o.accepted === true ? '已接受' : o.accepted === false ? '已拒绝' : '未回应';
      return { entry: { ...base, tone: o.accepted ? 'ok' : o.accepted === false ? 'danger' : 'info', text: `意见「${String(o.claim || '').slice(0, 36)}」→ ${state}` } };
    }
    case 'revision.created': {
      const r = p.revision || {};
      return { entry: { ...base, tone: 'accent', text: `${r.participant_label} 提交修改稿（接受 ${(r.accepted || []).length} 条 / 拒绝 ${(r.rejected || []).length} 条）` } };
    }
    case 'usage.updated': {
      const s = p.session || {};
      return { entry: { ...base, tone: 'info', text: `用量更新 · ${fmtTokens(s.tokens_used)} tokens · ${fmtCost(s.cost, s.currency)}` } };
    }
    case 'conclusion.ready': {
      const c = p.conclusion || {};
      return { entry: { ...base, tone: c.degraded ? 'warn' : 'ok', text: c.degraded ? `已生成降级结论（${c.stop_reason || '提前结束'}）` : `最终结论已生成 · 评审：${c.reviewer_label || '—'}` } };
    }
    case 'debate.paused':
      return { entry: { ...base, tone: 'warn', text: '讨论已暂停（当前模型调用完成后挂起）' } };
    case 'debate.resumed':
      return { entry: { ...base, tone: 'info', text: '讨论已继续' } };
    case 'debate.finish_requested':
      return { entry: { ...base, tone: 'warn', text: '已请求提前结束：不再发起新阶段，直接进入降级评审' } };
    case 'debate.completed':
      return { entry: { ...base, tone: 'ok', text: '讨论完成' }, terminal: 'completed' };
    case 'debate.failed':
      return { entry: { ...base, tone: 'danger', text: `讨论失败：${p.message || p.code || '未知错误'}` }, terminal: 'failed' };
    case 'debate.cancelled':
      return { entry: { ...base, tone: 'danger', text: '讨论已取消' }, terminal: 'cancelled' };
    default:
      return { entry: { ...base, tone: 'info', text: `事件 ${ev.type}` } };
  }
}
