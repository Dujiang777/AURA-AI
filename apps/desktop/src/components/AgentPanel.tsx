import { useLayoutEffect, useRef } from 'react';
import {
  ChevronRight,
  ListChecks,
  ShieldCheck,
  X,
  UsersRound,
  Clock3,
  Coins,
  MessagesSquare,
  Repeat2,
} from 'lucide-react';
import { PRESET_AGENTS, agentShortName } from '../lib/nav';
import { TASK_STATUS_LABELS, type DiscussionConfig, type TaskViewState } from '../lib/types';
import { CircleDashed } from 'lucide-react';
import AgentIcon from './AgentIcon';
import TaskPanel, { statusTone } from './TaskPanel';

interface Props {
  open: boolean;
  compact: boolean;
  onClose: () => void;
  onTeam: (agent?: string) => void;
  taskView?: TaskViewState | null;
  discussion?: DiscussionConfig | null;
}

function WaitingTask() {
  return (
    <div className="waiting-task">
      <CircleDashed size={19} aria-hidden="true" />
      <strong>暂无进行中的任务</strong>
      <p>启动多智能体任务后，在此查看进度并审批方案。</p>
    </div>
  );
}

export default function AgentPanel({ open, compact, onClose, onTeam, taskView, discussion }: Props) {
  const drawer = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = drawer.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open, compact]);
  if (!open) return null;
  const tone = taskView ? statusTone(taskView.task.status) : null;
  const panel = (
    <aside
      className={`task-rail fade-up relative z-10 flex h-full shrink-0 flex-col border-l border-line ${taskView ? 'has-task' : ''}`}
    >
      <div className="rail-heading">
        <ListChecks size={18} />
        <strong>{taskView ? '讨论室' : '任务面板'}</strong>
        {taskView && tone && (
          <span
            className="rounded-full px-2 py-0.5 text-[10px] font-medium"
            style={{ background: tone.bg, color: tone.fg }}
          >
            {TASK_STATUS_LABELS[taskView.task.status] ?? taskView.task.status}
          </span>
        )}
        <button type="button" className="icon-btn ml-auto" onClick={onClose} aria-label="收起任务面板">
          <X size={16} />
        </button>
      </div>
      <div className="rail-body min-h-0 flex-1 overflow-y-auto">
        {taskView ? (
          <TaskPanel view={taskView} />
        ) : (
          <>
            <WaitingTask />
            <section className="rail-team">
              <div className="rail-subhead">
                <UsersRound size={18} />
                <strong>智能体团队</strong>
                <span className="recent-count">{PRESET_AGENTS.length}</span>
                <button
                  type="button"
                  className="icon-btn ml-auto"
                  aria-label="查看智能体团队"
                  title="查看智能体团队"
                  onClick={() => onTeam()}
                >
                  <ChevronRight size={17} />
                </button>
              </div>
              <ul>
                {PRESET_AGENTS.map((a) => (
                  <li key={a.key}>
                    <button
                      type="button"
                      className="crew-link"
                      onClick={() => onTeam(a.key)}
                      aria-label={'查看' + agentShortName(a.key) + '配置'}
                    >
                      <AgentIcon name={a.key} />
                      <span>
                        <span className="agent-name">
                          {agentShortName(a.key)}
                          <small>{a.name.split(' · ')[0]}</small>
                        </span>
                        <span className="agent-role">{a.role}</span>
                      </span>
                      <ChevronRight size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            {discussion && (
              <section className="rail-limits">
                <h3>
                  <ShieldCheck size={15} />
                  讨论与审批
                </h3>
                <dl>
                  <div>
                    <dt>
                      <Repeat2 size={14} />
                      默认轮数
                    </dt>
                    <dd>{discussion.default_rounds} 轮</dd>
                  </div>
                  <div>
                    <dt>
                      <MessagesSquare size={14} />
                      讨论上限
                    </dt>
                    <dd>
                      {discussion.max_rounds} 轮 · {discussion.max_seats} 席
                    </dd>
                  </div>
                  <div>
                    <dt>
                      <Coins size={14} />
                      预算
                    </dt>
                    <dd>{discussion.token_budget.toLocaleString()} tokens</dd>
                  </div>
                  <div>
                    <dt>
                      <Clock3 size={14} />
                      超时
                    </dt>
                    <dd>{discussion.timeout_seconds} 秒</dd>
                  </div>
                </dl>
                <p>方案经你批准后，智能体才会执行。</p>
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
  if (!compact) return panel;
  return (
    <dialog
      ref={drawer}
      className="task-drawer"
      aria-label="任务面板"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {panel}
    </dialog>
  );
}
