import { Bot, X } from 'lucide-react';
import { PRESET_AGENTS } from '../lib/nav';
import { TASK_STATUS_LABELS, type DiscussionConfig, type TaskViewState } from '../lib/types';
import TaskPanel, { statusTone } from './TaskPanel';

interface Props {
  open: boolean;
  onClose: () => void;
  taskView?: TaskViewState | null;
  discussion?: DiscussionConfig | null;
}

export default function AgentPanel({ open, onClose, taskView, discussion }: Props) {
  if (!open) return null;
  const tone = taskView ? statusTone(taskView.task.status) : null;
  return (
    <aside
      className={`fade-up relative z-10 flex h-full shrink-0 flex-col border-l border-line ${taskView ? 'w-[352px]' : 'w-[300px]'}`}
      style={{ background: 'linear-gradient(180deg, color-mix(in srgb, var(--bg-elev) 62%, transparent), transparent 52%)' }}
    >
      <div className="flex items-center gap-2 px-5 pb-3 pt-5">
        <span className="text-[13px] font-medium text-ink">{taskView ? '讨论室' : '任务面板'}</span>
        {taskView && tone ? (
          <span className="rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ background: tone.bg, color: tone.fg }}>
            {TASK_STATUS_LABELS[taskView.task.status] ?? taskView.task.status}
          </span>
        ) : (
          <span
            className="mono rounded-full px-2 py-0.5 text-[9px] tracking-[0.08em]"
            style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
          >
            阶段三已生效
          </span>
        )}
        <button type="button" className="icon-btn ml-auto h-7 w-7" onClick={onClose} aria-label="收起任务面板">
          <X size={14} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
        {taskView ? (
          <TaskPanel view={taskView} />
        ) : (
          <>
            <section>
              <div className="mono mb-2 text-[9.5px] tracking-[0.2em] text-faint">当前任务</div>
              <div className="rounded-2xl border border-dashed border-line px-4 py-5 text-center">
                <div className="mx-auto grid h-9 w-9 place-items-center rounded-xl bg-panel text-muted">
                  <Bot size={17} />
                </div>
                <div className="mt-3 text-[12.5px] text-muted">暂无进行中的任务</div>
                <div className="mt-1 text-[11.5px] leading-relaxed text-faint">
                  在启动台选择「多智能体任务」发起目标后，这里会实时显示总指挥决策、席位发言进度、护栏用量、方案卡片与审批门。
                </div>
              </div>
            </section>

            <section className="mt-6">
              <div className="mb-2 flex items-center justify-between">
                <span className="mono text-[9.5px] tracking-[0.2em] text-faint">预置智能体阵容</span>
                <span className="mono text-[9.5px] text-faint">6 席 · 已就绪</span>
              </div>
              <ul className="flex flex-col gap-2">
                {PRESET_AGENTS.map((a) => (
                  <li key={a.key} className="rounded-2xl border border-line bg-panel px-3.5 py-3">
                    <div className="flex items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--ok)' }} aria-hidden="true" />
                      <span className="text-[12.5px] font-medium text-ink">{a.name}</span>
                      {a.key === 'supervisor' ? (
                        <span className="mono ml-auto text-[9px] text-faint">总指挥</span>
                      ) : a.key === 'executor' ? (
                        <span className="mono ml-auto text-[9px] text-faint">阶段四执行</span>
                      ) : (
                        <span className="mono ml-auto text-[9px] text-faint">可入席</span>
                      )}
                    </div>
                    <div className="mt-1.5 pl-3.5 text-[11.5px] leading-relaxed text-muted">{a.role}</div>
                  </li>
                ))}
              </ul>
            </section>

            {discussion && (
              <div className="mt-5 rounded-2xl border border-line bg-panel px-3.5 py-3">
                <div className="mono mb-2 text-[9.5px] tracking-[0.2em] text-faint">讨论室护栏（后端强制）</div>
                <div className="mono flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted">
                  <span>默认 {discussion.default_rounds} 轮</span>
                  <span>上限 {discussion.max_rounds} 轮</span>
                  <span>每轮最多 {discussion.max_seats} 席</span>
                  <span>预算 {discussion.token_budget} tokens</span>
                  <span>超时 {discussion.timeout_seconds}s</span>
                </div>
              </div>
            )}

            <p className="mt-4 px-1 text-[11px] leading-relaxed text-faint">
              Agent 的输出只是提案：方案必须经用户在本机批准，才会进入后续工具执行阶段。
            </p>
          </>
        )}
      </div>
    </aside>
  );
}
