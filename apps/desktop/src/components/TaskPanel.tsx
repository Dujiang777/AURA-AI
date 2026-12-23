import { useMemo, useState } from 'react';
import { Check, Gauge, Pause, Play, RotateCcw, ShieldAlert, Square, TriangleAlert, X } from 'lucide-react';
import {
  ACTIVE_TASK_STATUSES,
  PERMISSION_LABELS,
  RISK_LABELS,
  TASK_STATUS_LABELS,
  type TaskViewState,
} from '../lib/types';
import { agentShortName } from '../lib/nav';

export function statusTone(status: string): { bg: string; fg: string } {
  if (status === 'approved' || status === 'completed') return { bg: 'var(--ok-soft)', fg: 'var(--ok)' };
  if (status === 'rejected' || status === 'failed') return { bg: 'var(--danger-soft)', fg: 'var(--danger)' };
  if (status === 'awaiting_approval' || status === 'awaiting_tool_approval' || status === 'paused') {
    return { bg: 'color-mix(in srgb, var(--warn) 16%, transparent)', fg: 'var(--warn)' };
  }
  if (status === 'executing') return { bg: 'var(--accent-soft)', fg: 'var(--accent)' };
  if (status === 'cancelled') return { bg: 'var(--panel-strong)', fg: 'var(--muted)' };
  return { bg: 'var(--accent-soft)', fg: 'var(--accent)' };
}

function riskColor(risk: string): string {
  if (risk === 'high') return 'var(--danger)';
  if (risk === 'medium') return 'var(--warn)';
  return 'var(--ok)';
}

function formatClock(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function TaskPanel({ view, onTools }: { view: TaskViewState; onTools: () => void }) {
  const { task, approval, decision, progress, log, deciding, onDecide, onPause, onResume, onCancel } = view;
  const [note, setNote] = useState('');
  const [controlBusy, setControlBusy] = useState(false);

  const plan = task.plan;
  const isActive = ACTIVE_TASK_STATUSES.includes(task.status);
  const isPaused = task.status === 'paused';
  const waiting = task.status === 'awaiting_approval' && approval?.status === 'pending';
  const execution = task.result?.execution ?? null;
  const toolWaiting = task.status === 'awaiting_tool_approval';
  const seats = decision?.seats?.length ? decision.seats : progress.seats;
  const cost = task.cost || {};
  const used = Number(cost.tokens_used) || 0;
  const budget = Number(cost.budget) || 0;
  const pct = budget > 0 ? Math.min(100, Math.round((used / budget) * 100)) : 0;
  const revision = Number(task.result?.revision ?? plan?.revision ?? 1);

  const logView = useMemo(() => [...log].reverse().slice(0, 40), [log]);

  const act = async (fn: () => Promise<void>) => {
    if (controlBusy) return;
    setControlBusy(true);
    try {
      await fn();
    } finally {
      setControlBusy(false);
    }
  };

  const decide = async (kind: 'approve' | 'reject' | 'rework') => {
    if (deciding) return;
    if (kind === 'rework' && !note.trim()) return;
    await onDecide(kind, note.trim());
    setNote('');
  };

  return (
    <div className="flex flex-col gap-5">
      {/* 目标 + 状态 */}
      <section className="rounded-2xl border border-line bg-panel px-3.5 py-3">
        <div className="flex items-center gap-2">
          <span className="mono text-[9.5px] tracking-[0.18em] text-faint">任务目标</span>
          <span className="mono ml-auto text-[9.5px] text-faint">第 {revision} 版</span>
        </div>
        <p className="mt-2 text-[12.5px] leading-relaxed text-ink">{task.goal}</p>
        {task.error && (
          <div className="mt-2 flex items-start gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] leading-relaxed" style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}>
            <TriangleAlert size={12} className="mt-0.5 shrink-0" />
            <span className="break-all">{task.error}</span>
          </div>
        )}
      </section>

      {/* 总指挥决策 */}
      <section>
        <div className="mono mb-2 text-[9.5px] tracking-[0.2em] text-faint">总指挥决策</div>
        {decision ? (
          <div className="rounded-2xl border border-line bg-panel px-3.5 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                style={{
                  background: decision.complexity === 'complex' ? 'var(--accent-soft)' : 'var(--ok-soft)',
                  color: decision.complexity === 'complex' ? 'var(--accent)' : 'var(--ok)',
                }}
              >
                {decision.complexity === 'complex' ? '复杂任务 · 组队讨论' : '简单任务 · 直接起草'}
              </span>
              {decision.complexity === 'complex' && (
                <span className="mono text-[10px] text-faint">
                  {seats.length} 席 · {decision.rounds} 轮
                </span>
              )}
            </div>
            {decision.reason && <p className="mt-2 text-[12px] leading-relaxed text-muted">{decision.reason}</p>}
            {decision.focus && (
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-faint">
                <span className="text-muted">关注点：</span>
                {decision.focus}
              </p>
            )}
            {(decision.provider_name || decision.model) && (
              <div className="mono mt-2 text-[9.5px] text-faint">
                {decision.provider_name ? `${decision.provider_name} · ` : ''}
                {decision.model}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-line px-3.5 py-4 text-[12px] text-muted">
            {task.status === 'queued' ? '排队中，等待总指挥分析需求…' : task.status === 'analyzing' ? '总指挥正在分析需求…' : '暂无决策记录'}
          </div>
        )}
      </section>

      {/* 讨论室席位 */}
      {seats.length > 0 && (
        <section>
          <div className="mb-2 flex items-center justify-between">
            <span className="mono text-[9.5px] tracking-[0.2em] text-faint">讨论室席位</span>
            {progress.roundLabel && (
              <span className="chip mono-chip h-5 px-2 text-[9px]">
                {progress.round > 0 ? `R${progress.round} · ` : ''}
                {progress.roundLabel}
              </span>
            )}
          </div>
          <ul className="flex flex-col gap-1.5">
            {seats.map((s) => {
              const thinking = progress.activeAgent === s.key && task.status === 'discussing';
              const spokenRound = progress.spoken[s.key] ?? 0;
              return (
                <li
                  key={s.key}
                  className="flex items-center gap-2.5 rounded-xl border px-3 py-2"
                  style={{
                    borderColor: thinking ? 'color-mix(in srgb, var(--accent) 42%, var(--line))' : 'var(--line)',
                    background: thinking ? 'var(--accent-soft)' : 'var(--panel)',
                  }}
                >
                  <span
                    className="mono grid h-6 w-6 shrink-0 place-items-center rounded-lg text-[10px]"
                    style={{ background: 'var(--panel-strong)', color: thinking ? 'var(--accent)' : 'var(--muted)' }}
                  >
                    {agentShortName(s.key).slice(0, 1)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-ink">{s.name}</span>
                  {thinking ? (
                    <span className="mono flex items-center gap-1.5 text-[10px]" style={{ color: 'var(--accent)' }}>
                      <span className="typing-dots" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                      </span>
                      思考中
                    </span>
                  ) : spokenRound > 0 ? (
                    <span className="mono text-[10px]" style={{ color: 'var(--ok)' }}>
                      已发言 R{spokenRound}
                    </span>
                  ) : (
                    <span className="mono text-[10px] text-faint">{isPaused ? '已暂停' : '等待发言'}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* 使用量 */}
      <section>
        <div className="mb-2 flex items-center justify-between">
          <span className="mono text-[9.5px] tracking-[0.2em] text-faint">护栏与用量</span>
          <span className="mono flex items-center gap-1 text-[9.5px] text-faint">
            <Gauge size={11} />
            {used} / {budget || '—'} tokens
          </span>
        </div>
        <div className="rounded-2xl border border-line bg-panel px-3.5 py-3">
          <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'var(--panel-strong)' }}>
            <div
              className="h-full rounded-full transition-all"
              style={{ width: `${pct}%`, background: pct >= 90 ? 'var(--danger)' : 'linear-gradient(90deg, var(--accent), var(--accent2))' }}
            />
          </div>
          <div className="mono mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9.5px] text-faint">
            <span>模型调用 {cost.model_calls ?? 0} 次</span>
            <span>↑{cost.prompt_tokens ?? 0} ↓{cost.completion_tokens ?? 0}</span>
            {typeof cost.max_rounds === 'number' && <span>最多 {cost.max_rounds} 轮</span>}
          </div>
        </div>
      </section>

      {/* 控制按钮 */}
      {((isActive && !toolWaiting) || isPaused) && (
        <section className="flex flex-wrap items-center gap-2">
          {isActive && (
            <button type="button" className="ghost-btn h-8 flex-1 justify-center text-[12px]" disabled={controlBusy} onClick={() => void act(onPause)}>
              <Pause size={12} />
              暂停
            </button>
          )}
          {isPaused && (
            <button type="button" className="ghost-btn h-8 flex-1 justify-center text-[12px]" disabled={controlBusy} onClick={() => void act(onResume)}>
              <Play size={12} />
              继续
            </button>
          )}
          <button
            type="button"
            className="ghost-btn h-8 flex-1 justify-center text-[12px]"
            style={{ color: 'var(--danger)', borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)' }}
            disabled={controlBusy}
            onClick={() => void act(onCancel)}
          >
            <Square size={11} fill="currentColor" />
            取消任务
          </button>
        </section>
      )}

      {/* 方案卡片 */}
      {plan && (
        <section className="fade-up">
          <div className="mb-2 flex items-center justify-between">
            <span className="mono text-[9.5px] tracking-[0.2em] text-faint">方案 · {plan.steps.length} 步</span>
            {plan.degraded && (
              <span className="rounded-full px-2 py-0.5 text-[9.5px]" style={{ background: 'color-mix(in srgb, var(--warn) 16%, transparent)', color: 'var(--warn)' }}>
                降级方案
              </span>
            )}
          </div>
          {plan.degraded && (
            <div className="mb-2 rounded-xl px-3 py-2 text-[11.5px] leading-relaxed" style={{ background: 'color-mix(in srgb, var(--warn) 12%, transparent)', color: 'var(--warn)' }}>
              讨论未正常完成（{plan.stop_reason || 'guarded'}），以下是按现有纪要汇总的降级方案，请人工裁决。
            </div>
          )}
          <div className="rounded-2xl border border-line bg-panel px-3.5 py-3">
            <p className="text-[12px] leading-relaxed text-muted">{plan.summary}</p>

            <ol className="mt-3 flex flex-col gap-2.5">
              {plan.steps.map((s, i) => (
                <li key={s.id} className="rounded-xl border border-line px-3 py-2.5" style={{ background: 'color-mix(in srgb, var(--bg) 45%, transparent)' }}>
                  <div className="flex items-start gap-2">
                    <span className="mono mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md text-[9.5px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-medium leading-snug text-ink">{s.title}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="chip mono-chip h-5 px-1.5 text-[9px]">{agentShortName(s.owner)}</span>
                        <span className="rounded-full px-1.5 py-0.5 text-[9.5px]" style={{ background: 'var(--panel-strong)', color: riskColor(s.risk) }}>
                          {RISK_LABELS[s.risk] ?? s.risk}
                        </span>
                        {s.depends_on?.length > 0 && <span className="mono text-[9px] text-faint">依赖 {s.depends_on.join(', ')}</span>}
                        {s.estimated_tokens > 0 && <span className="mono text-[9px] text-faint">≈{s.estimated_tokens} tokens</span>}
                      </div>
                      {s.detail && <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">{s.detail}</p>}
                      {s.tools?.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {s.tools.map((t) => (
                            <span key={t} className="chip mono-chip h-5 px-1.5 text-[9px]">
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ol>

            {plan.deliverables?.length > 0 && <PlanList title="交付物" items={plan.deliverables} />}
            {plan.risks?.length > 0 && <PlanList title="风险" items={plan.risks} tone="warn" />}
            {plan.open_disagreements?.length > 0 && <PlanList title="未决分歧" items={plan.open_disagreements} tone="accent" />}

            {plan.required_permissions?.length > 0 && (
              <div className="mt-3 border-t border-line pt-3">
                <div className="mono mb-1.5 text-[9.5px] tracking-[0.16em] text-faint">所需权限</div>
                <div className="flex flex-wrap gap-1.5">
                  {plan.required_permissions.map((p) => (
                    <span key={p} className="chip h-6 px-2 text-[10.5px]">
                      <ShieldAlert size={11} style={{ color: 'var(--warn)' }} />
                      {PERMISSION_LABELS[p] ?? p}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* 阶段四：工具执行进度 */}
      {(execution || task.status === 'executing' || task.status === 'awaiting_tool_approval' || task.status === 'completed') && (
        <section>
          <div className="mono mb-2 flex items-center gap-2 text-[9.5px] tracking-[0.2em] text-faint">
            工具执行
            <span
              className="rounded-full px-1.5 py-0.5 text-[9px] tracking-normal"
              style={{
                background: toolWaiting ? 'color-mix(in srgb, var(--warn) 16%, transparent)' : 'var(--panel-strong)',
                color: toolWaiting ? 'var(--warn)' : 'var(--muted)',
              }}
            >
              {toolWaiting
                ? '等待工具审批'
                : task.status === 'executing'
                  ? '执行中'
                  : task.status === 'completed'
                    ? '已完成'
                    : (execution?.status ?? '')}
            </span>
          </div>
          <div className="rounded-2xl border border-line bg-panel px-3.5 py-3">
            {execution?.steps?.length ? (
              <ol className="flex flex-col gap-2">
                {execution.steps.map((s) => (
                  <li key={s.id} className="rounded-xl border border-line px-2.5 py-2">
                    <div className="flex items-start gap-2">
                      <span
                        className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{
                          background:
                            s.status === 'completed'
                              ? 'var(--ok)'
                              : s.status === 'failed'
                                ? 'var(--danger)'
                                : s.status === 'awaiting_approval'
                                  ? 'var(--warn)'
                                  : s.status === 'skipped'
                                    ? 'var(--muted)'
                                    : 'var(--accent)',
                        }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="mono text-[9.5px] text-faint">{s.id}</span>
                          <span className="truncate text-[11.5px] text-ink">{s.title}</span>
                          <span className="mono ml-auto text-[9px] text-faint">{TASK_STATUS_LABELS[s.status] ?? s.status}</span>
                        </div>
                        {s.note && <p className="mt-0.5 text-[10.5px] leading-relaxed text-muted">{s.note}</p>}
                        {s.tool_calls?.length > 0 && (
                          <div className="mt-1 flex flex-col gap-0.5">
                            {s.tool_calls.map((t, i) => (
                              <div key={`${s.id}-${i}`} className="mono truncate text-[9.5px] text-faint">
                                <span style={{ color: t.ok ? 'var(--ok)' : t.awaiting_approval ? 'var(--warn)' : 'var(--danger)' }}>
                                  {t.ok ? '✓' : t.awaiting_approval ? '⏱' : '✕'}
                                </span>{' '}
                                {t.tool}
                                {t.preview ? ` · ${t.preview.slice(0, 40)}` : ''}
                                {t.error ? ` · ${t.error.slice(0, 40)}` : ''}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="text-[11.5px] text-muted">
                {task.status === 'executing' ? '执行器正在把方案步骤翻译为工具调用…' : '方案批准后将经 Tool Gateway 执行。'}
              </div>
            )}
            {toolWaiting && (
              <div
                className="mt-2.5 rounded-xl px-2.5 py-2 text-[11px] leading-relaxed"
                style={{ background: 'color-mix(in srgb, var(--warn) 12%, transparent)', color: 'var(--warn)' }}
              >
                有高风险工具等待审批，批准后会从断点继续。
                <button className="ghost-btn mt-2 w-full" type="button" onClick={onTools}>查看此任务的工具审批</button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* 审批门 */}
      {awaitingOrDecided(task.status, approval) && (
        <section>
          <div className="mono mb-2 text-[9.5px] tracking-[0.2em] text-faint">审批门</div>
          {waiting && approval ? (
            <div className="rounded-2xl border px-3.5 py-3" style={{ borderColor: 'color-mix(in srgb, var(--warn) 36%, var(--line))', background: 'var(--panel)' }}>
              <div className="text-[12px] font-medium text-ink">方案需要你的批准才会进入执行</div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
                风险等级 <span className="text-ink">{RISK_LABELS[approval.risk_level] ?? approval.risk_level}</span>。批准后进入工具执行；高风险工具会再次请求你审批。
              </p>
              <textarea
                className="field mt-2.5 min-h-[64px] resize-none py-2 text-[12px] leading-relaxed"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="审批意见（驳回可选；「重新讨论」必填修改意见）"
                aria-label="审批意见"
              />
              <div className="mt-2.5 flex flex-col gap-1.5">
                <button
                  type="button"
                  className="primary-btn h-9 w-full text-[12.5px]"
                  disabled={deciding}
                  onClick={() => void decide('approve')}
                >
                  <Check size={14} />
                  {deciding ? '提交中…' : '批准方案'}
                </button>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    className="ghost-btn h-8 flex-1 justify-center text-[11.5px]"
                    disabled={deciding || !note.trim()}
                    title={note.trim() ? '带着修改意见让讨论室再讨论一轮' : '请先填写修改意见'}
                    onClick={() => void decide('rework')}
                  >
                    <RotateCcw size={12} />
                    重新讨论
                  </button>
                  <button
                    type="button"
                    className="ghost-btn h-8 flex-1 justify-center text-[11.5px]"
                    style={{ color: 'var(--danger)', borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)' }}
                    disabled={deciding}
                    onClick={() => void decide('reject')}
                  >
                    <X size={12} />
                    拒绝方案
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <DecisionResult status={task.status} approval={approval} note={String(task.result?.rework_note || task.result?.decision_note || approval?.decision_note || '')} />
          )}
        </section>
      )}

      {/* 事件日志 */}
      <section>
        <div className="mono mb-2 text-[9.5px] tracking-[0.2em] text-faint">事件日志 · {log.length}</div>
        {logView.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line px-3 py-3 text-[11.5px] text-faint">暂无事件</div>
        ) : (
          <ol className="flex max-h-[240px] flex-col gap-1.5 overflow-y-auto pr-1">
            {logView.map((e) => (
              <li key={e.seq} className="flex items-start gap-2 text-[11px] leading-relaxed">
                <span className="mono mt-0.5 shrink-0 text-[9px] text-faint">{formatClock(e.created_at)}</span>
                <span className="min-w-0 flex-1 break-words text-muted">{e.text}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function awaitingOrDecided(status: string, approval: TaskViewState['approval']): boolean {
  return status === 'awaiting_approval' || status === 'approved' || status === 'rejected' || Boolean(approval && approval.status !== 'pending');
}

function DecisionResult({ status, approval, note }: { status: string; approval: TaskViewState['approval']; note: string }) {
  const approved = approval?.status === 'approved' || status === 'approved' || status === 'executing' || status === 'awaiting_tool_approval' || status === 'completed';
  const tone = approved
    ? { bg: 'var(--ok-soft)', fg: 'var(--ok)', label: '方案已批准' }
    : approval?.status === 'rejected' || status === 'rejected'
      ? { bg: 'var(--danger-soft)', fg: 'var(--danger)', label: '已拒绝' }
      : { bg: 'var(--panel-strong)', fg: 'var(--muted)', label: '已失效 · 已被新版方案替代' };
  return (
    <div className="rounded-2xl border border-line bg-panel px-3.5 py-3">
      <span className="rounded-full px-2 py-0.5 text-[10.5px] font-medium" style={{ background: tone.bg, color: tone.fg }}>
        {tone.label}
      </span>
      {note && <p className="mt-2 break-words text-[11.5px] leading-relaxed text-muted">意见：{note}</p>}
      {approval?.decided_at && <div className="mono mt-1.5 text-[9.5px] text-faint">决定时间 {formatClock(approval.decided_at)}</div>}
      <div className="mono mt-1 text-[9.5px] text-faint">状态：{TASK_STATUS_LABELS[status] ?? status}</div>
    </div>
  );
}

function PlanList({ title, items, tone }: { title: string; items: string[]; tone?: 'warn' | 'accent' }) {
  const color = tone === 'warn' ? 'var(--warn)' : tone === 'accent' ? 'var(--accent2)' : 'var(--muted)';
  return (
    <div className="mt-3 border-t border-line pt-3">
      <div className="mono mb-1.5 text-[9.5px] tracking-[0.16em] text-faint">{title}</div>
      <ul className="flex flex-col gap-1">
        {items.map((it, i) => (
          <li key={i} className="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-muted">
            <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full" style={{ background: color }} aria-hidden="true" />
            <span className="min-w-0 flex-1 break-words">{it}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
