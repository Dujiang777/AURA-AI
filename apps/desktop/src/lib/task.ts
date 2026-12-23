/** 任务事件 → 面板日志文案（与后端 orchestration/events.py 的 payload 字段对应）。 */
import type { TaskEvent, TaskProgress } from './types';

export function emptyProgress(): TaskProgress {
  return { round: 0, roundLabel: '', activeAgent: null, spoken: {}, seats: [] };
}

function fmtDuration(ms: unknown): string {
  const n = Number(ms) || 0;
  return `${(n / 1000).toFixed(1)}s`;
}

export function describeTaskEvent(ev: TaskEvent): string | null {
  const p = (ev.payload || {}) as Record<string, any>;
  switch (ev.type) {
    case 'task.created':
      return `任务已创建 · 预算 ${p.options?.token_budget ?? '—'} tokens · 最多 ${p.options?.max_rounds ?? '—'} 轮`;
    case 'analysis.started':
      return '总指挥开始分析需求';
    case 'supervisor.decision': {
      const seats = Array.isArray(p.seats) ? p.seats.map((s: any) => s?.name).filter(Boolean).join('、') : '';
      if (p.complexity === 'simple') return '判定为简单任务，跳过讨论直接起草方案';
      return `判定为复杂任务 · 组建 ${seats || '—'} · 讨论 ${p.rounds ?? '—'} 轮`;
    }
    case 'usage.updated':
      return `用量更新 · ↑${p.prompt_tokens ?? 0} ↓${p.completion_tokens ?? 0} · 累计 ${p.tokens_used ?? 0}/${p.token_budget ?? 0}`;
    case 'round.started':
      return `第 ${p.round} 轮 · ${p.label ?? ''} 开始`;
    case 'agent.thinking':
      return `${p.agent_name ?? p.agent_key ?? '席位'} 正在思考（第 ${p.round} 轮 · ${p.round_label ?? ''}）`;
    case 'agent.spoke':
      return `${p.agent_name ?? p.agent_key ?? '席位'} 发言完成 · ↑${p.token_in ?? 0} ↓${p.token_out ?? 0}`;
    case 'round.completed':
      return `第 ${p.round} 轮 · ${p.label ?? ''} 结束（${fmtDuration(p.duration_ms)}）`;
    case 'budget.exceeded':
      return `预算护栏触发：${p.message || p.reason || '已超出 Token 预算'}`;
    case 'timeout.reached':
      return `超时护栏触发：${p.message || '讨论超时'}`;
    case 'verdict.started':
      return '总指挥开始裁决并起草方案';
    case 'plan.ready':
      return p.task?.plan?.degraded ? '已生成降级方案，等待人工审批' : '方案已生成，等待用户审批';
    case 'task.paused':
      return '任务已暂停';
    case 'task.resumed':
      return `任务已继续（${p.status ?? ''}）`;
    case 'task.cancelled':
      return '任务已取消';
    case 'task.failed':
      return `任务失败：${p.message || p.code || '未知错误'}`;
    case 'task.approved':
      return '方案已批准';
    case 'execution.started':
      return `开始执行 · ${p.steps ?? 0} 步`;
    case 'step.started':
    case 'step.completed':
    case 'step.skipped':
    case 'step.failed':
      return ({'step.started':'开始','step.completed':'完成','step.skipped':'跳过','step.failed':'失败'})[ev.type] + ' · ' + (p.title || p.step_id);
    case 'tool.result':
      return `${p.tool} · ${p.ok ? '成功' : '失败'} · ${fmtDuration(p.duration_ms)}`;
    case 'approval.needed':
      return `等待工具审批 · ${p.tool}`;
    case 'approval.decided':
      return p.status === 'approved' ? '工具已批准' : '工具已拒绝';
    case 'execution.completed':
      return '任务执行完成';
    case 'execution.failed':
      return p.status === 'cancelled' ? '执行已取消' : '执行失败';
    case 'task.renamed':
      return '任务目标已更新';
    case 'task.rejected':
      return '方案已拒绝';
    case 'task.rework':
      return `用户要求重新讨论（进入第 ${p.revision ?? '?'} 版）${p.note ? `：${p.note}` : ''}`;
    default:
      return null;
  }
}
