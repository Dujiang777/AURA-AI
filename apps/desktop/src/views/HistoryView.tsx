/**
 * 任务历史（阶段五 + 阶段七）：任务列表 + 任务树视图（方案步骤 / 依赖 / 工具调用 / 执行状态）。
 * 阶段七起任务树可编辑：改目标名、步骤改名/详情/依赖/工具、增删步骤、手动跳过（仅非运行态，后端 409 兜底）。
 */
import {FilterBox} from '../components/SectionTabs';
import { itemStamp, type TaskFeed, type PanelItem } from '../lib/useTaskPanel';
import ModuleHeader, { EmptyModule } from '../components/ModuleHeader';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  GitBranch,
  ListTree,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  SkipForward,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { apiGet } from '../lib/api';
import { addTaskStep, deleteTaskStep, fetchTaskTree, patchTask, patchTaskStep } from '../lib/api';
import { TASK_STATUS_LABELS, type TaskInfo, type TaskTree, type TaskTreeNode } from '../lib/types';

function fmtClock(ts: number) {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const STATUS_TONE: Record<string, string> = {
  completed: 'var(--ok)',
  failed: 'var(--danger)',
  executing: 'var(--accent)',
  awaiting_tool_approval: 'var(--warn)',
  awaiting_approval: 'var(--warn)',
  approved: 'var(--accent)',
  planning: 'var(--muted)',
  thinking: 'var(--accent)',
  streaming: 'var(--accent)',
  paused: 'var(--warn)',
  cancelled: 'var(--muted)',
  rework: 'var(--warn)',
};

const STEP_DOT: Record<string, string> = {
  completed: 'var(--ok)',
  failed: 'var(--danger)',
  skipped: 'var(--muted)',
  running: 'var(--accent)',
  awaiting_approval: 'var(--warn)',
  pending: 'var(--accent)',
};

/** 与后端 EDITABLE_STATUSES 对齐：运行中 / 暂停 / 审批中不可编辑任务树 */
const EDITABLE_STATUSES = new Set(['awaiting_approval', 'completed', 'failed', 'cancelled', 'rejected']);

const RISK_LABELS: Record<string, string> = { low: '低', medium: '中', high: '高' };

function statusTone(status: string): string {
  return STATUS_TONE[status] ?? 'var(--muted)';
}

function parseList(raw: string): string[] {
  return raw
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

interface StepDraft {
  title: string;
  detail: string;
  risk: string;
  depends_on: string;
  tools: string;
}

function draftFromNode(n: TaskTreeNode): StepDraft {
  return {
    title: n.title,
    detail: n.detail,
    risk: n.risk || 'low',
    depends_on: n.depends_on.join(', '),
    tools: n.tools.join(', '),
  };
}

interface StepNodeProps {
  node: TaskTreeNode;
  childrenOf: Map<string, TaskTreeNode[]>;
  depth: number;
  editable: boolean;
  editingId: string | null;
  draft: StepDraft;
  busy: boolean;
  onDraftChange: (d: StepDraft) => void;
  onStartEdit: (n: TaskTreeNode) => void;
  onCancelEdit: () => void;
  onSaveEdit: (n: TaskTreeNode) => void;
  onToggleSkip: (n: TaskTreeNode) => void;
  onDelete: (n: TaskTreeNode) => void;
}

function StepNode({
  node,
  childrenOf,
  depth,
  editable,
  editingId,
  draft,
  busy,
  onDraftChange,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onToggleSkip,
  onDelete,
}: StepNodeProps) {
  const [open, setOpen] = useState(true);
  const editing = editingId === node.id;
  const kids = childrenOf.get(node.id) ?? [];
  const skipped = node.manual_status === 'skipped' || node.status === 'skipped';
  return (
    <li>
      <div
        className="rounded-xl border border-line px-2.5 py-2"
        style={{
          marginLeft: depth * 18,
          background:
            node.status === 'completed'
              ? 'var(--ok-soft)'
              : node.status === 'failed'
                ? 'var(--danger-soft)'
                : 'var(--panel)',
        }}
      >
        <div className="flex items-start gap-2">
          {kids.length > 0 ? (
            <button type="button" className="mt-0.5" onClick={() => setOpen((v) => !v)}>
              {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
          ) : (
            <span className="mt-1 w-3" />
          )}
          <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: STEP_DOT[node.status] ?? 'var(--muted)' }} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mono text-[9.5px] text-faint">{node.id}</span>
              <span className="truncate text-[11.5px] text-ink">{node.title}</span>
              <span className="mono ml-auto text-[9px]" style={{ color: STEP_DOT[node.status] ?? 'var(--muted)' }}>
                {TASK_STATUS_LABELS[node.status] ?? node.status}
              </span>
              {editable && !editing && (
                <span className="flex items-center gap-0.5">
                  <button type="button" className="icon-btn h-6 w-6" title="编辑步骤" disabled={busy} onClick={() => onStartEdit(node)}>
                    <Pencil size={11} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn h-6 w-6"
                    title={skipped ? '恢复为待执行' : '手动跳过此步骤'}
                    disabled={busy}
                    onClick={() => onToggleSkip(node)}
                  >
                    {skipped ? <RotateCcw size={11} /> : <SkipForward size={11} />}
                  </button>
                  <button type="button" className="icon-btn h-6 w-6" title="删除步骤（依赖它的步骤会自动移除该依赖）" disabled={busy} onClick={() => onDelete(node)}>
                    <Trash2 size={11} />
                  </button>
                </span>
              )}
            </div>

            {editing ? (
              <div className="mt-2 rounded-lg border border-line bg-panel px-2.5 py-2">
                <input
                  className="mb-1.5 w-full rounded-lg border border-line bg-transparent px-2 py-1 text-[11.5px] text-ink"
                  placeholder="步骤标题"
                  value={draft.title}
                  onChange={(e) => onDraftChange({ ...draft, title: e.target.value })}
                />
                <textarea
                  className="mb-1.5 h-16 w-full resize-y rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] leading-relaxed text-ink"
                  placeholder="步骤详情（可空）"
                  value={draft.detail}
                  onChange={(e) => onDraftChange({ ...draft, detail: e.target.value })}
                />
                <div className="mb-1.5 flex flex-wrap gap-1.5">
                  <select
                    className="rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                    value={draft.risk}
                    onChange={(e) => onDraftChange({ ...draft, risk: e.target.value })}
                  >
                    <option value="low">风险 低</option>
                    <option value="medium">风险 中</option>
                    <option value="high">风险 高</option>
                  </select>
                  <input
                    className="min-w-[110px] flex-1 rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                    placeholder="依赖步骤 id，逗号分隔"
                    value={draft.depends_on}
                    onChange={(e) => onDraftChange({ ...draft, depends_on: e.target.value })}
                  />
                  <input
                    className="min-w-[110px] flex-1 rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                    placeholder="工具名，逗号分隔（可空）"
                    value={draft.tools}
                    onChange={(e) => onDraftChange({ ...draft, tools: e.target.value })}
                  />
                </div>
                <div className="flex gap-1.5">
                  <button type="button" className="accent-btn h-7 px-2.5 text-[11px]" disabled={busy || !draft.title.trim()} onClick={() => onSaveEdit(node)}>
                    <Check size={11} /> 保存
                  </button>
                  <button type="button" className="ghost-btn h-7 px-2.5 text-[11px]" disabled={busy} onClick={onCancelEdit}>
                    取消
                  </button>
                </div>
              </div>
            ) : (
              <>
                {node.detail && <p className="mt-0.5 text-[10.5px] leading-relaxed text-muted">{node.detail}</p>}
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {skipped && (
                    <span className="mono rounded-full px-1.5 py-0.5 text-[8.5px]" style={{ background: 'var(--panel-strong)', color: 'var(--muted)' }}>
                      手动跳过
                    </span>
                  )}
                  {node.depends_on.length > 0 && (
                    <span className="mono rounded-full border border-line px-1.5 py-0.5 text-[8.5px] text-faint">
                      <GitBranch size={8} className="mr-0.5 inline" />
                      依赖 {node.depends_on.join(', ')}
                    </span>
                  )}
                  {node.tools.map((t) => (
                    <span key={t} className="mono rounded-full border border-line px-1.5 py-0.5 text-[8.5px] text-faint">
                      <Wrench size={8} className="mr-0.5 inline" />
                      {t}
                    </span>
                  ))}
                  {node.risk && node.risk !== 'low' && (
                    <span className="mono rounded-full px-1.5 py-0.5 text-[8.5px]" style={{ background: 'color-mix(in srgb, var(--warn) 15%, transparent)', color: 'var(--warn)' }}>
                      风险 {RISK_LABELS[node.risk] ?? node.risk}
                    </span>
                  )}
                </div>
                {node.tool_calls.length > 0 && (
                  <div className="mt-1.5 flex flex-col gap-0.5">
                    {node.tool_calls.map((c) => (
                      <div key={c.id} className="mono flex items-center gap-1.5 truncate text-[9px] text-faint">
                        <CornerDownRight size={9} />
                        <span
                          style={{
                            color:
                              c.status === 'done' || c.status === 'completed'
                                ? 'var(--ok)'
                                : c.status === 'pending'
                                  ? 'var(--warn)'
                                  : c.status === 'failed'
                                    ? 'var(--danger)'
                                    : 'var(--muted)',
                          }}
                        >
                          {c.tool_name}
                        </span>
                        <span>{TASK_STATUS_LABELS[c.status] ?? c.status}</span>
                        {c.duration_ms != null && <span>{c.duration_ms}ms</span>}
                        {c.error && <span className="truncate" style={{ color: 'var(--danger)' }}>{c.error.slice(0, 60)}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {open && kids.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-1.5">
          {kids.map((k) => (
            <StepNode
              key={k.id}
              node={k}
              childrenOf={childrenOf}
              depth={depth + 1}
              editable={editable}
              editingId={editingId}
              draft={draft}
              busy={busy}
              onDraftChange={onDraftChange}
              onStartEdit={onStartEdit}
              onCancelEdit={onCancelEdit}
              onSaveEdit={onSaveEdit}
              onToggleSkip={onToggleSkip}
              onDelete={onDelete}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

const EMPTY_NEW_STEP: StepDraft & { id: string } = {
  id: '',
  title: '',
  detail: '',
  risk: 'low',
  depends_on: '',
  tools: '',
};

export default function HistoryView({ onBack, onNewTask, initialId = '', feed, onViewTask }: {
  onBack: () => void; onNewTask: () => void; initialId?: string; feed: TaskFeed; onViewTask:(item: PanelItem) => void;
}) {
  const [tasks, setTasks] = useState<TaskInfo[]>([]);
  const [listFilter,setListFilter]=useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const taskStatuses = Array.from(new Set(tasks.map(item => item.status)));
  const filteredList = tasks.filter(item =>
    (!statusFilter || item.status === statusFilter) &&
    item.goal.toLowerCase().includes(listFilter.trim().toLowerCase())
  );
  const [activeId, setActiveId] = useState(initialId);
  const [tree, setTree] = useState<TaskTree | null>(null);
  const [loading, setLoading] = useState(true);
  const [treeLoading, setTreeLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // 编辑状态（阶段七）
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState('');
  const [editStepId, setEditStepId] = useState<string | null>(null);
  const [stepDraft, setStepDraft] = useState<StepDraft>({ title: '', detail: '', risk: 'low', depends_on: '', tools: '' });
  const [adding, setAdding] = useState(false);
  const [newStep, setNewStep] = useState(EMPTY_NEW_STEP);

  const editable = Boolean(tree && EDITABLE_STATUSES.has(tree.status));
  const current = tasks.find(t => t.id===activeId);
  const updates = feed.items.filter(t => t.kind==='task');
  const selectedStamp = itemStamp(updates.find(t => t.id===activeId));
  const listStamp = updates.map(t => [t.id,t.status,t.goal].join('/')).join('|');

  const fetchList = useCallback(async () => {
    const { tasks } = await apiGet<{ tasks: TaskInfo[] }>('/api/v1/tasks?limit=50');
    if (initialId && !tasks.some((task) => task.id === initialId)) {
      const result = await apiGet<{ task: TaskInfo }>('/api/v1/tasks/' + initialId);
      return [result.task, ...tasks];
    }
    return tasks;
  }, [initialId]);

  const query = useRef(0);
  const load = useCallback(async () => {
    const request = ++query.current;
    setError('');
    try {
      const items = await fetchList();
      if (request !== query.current) return;
      setTasks(items);
      setActiveId((prev) => (items.some((t) => t.id === prev) ? prev : (items[0]?.id ?? '')));
    } catch (err) {
      if (request === query.current) setError(err instanceof Error ? err.message : '加载任务失败');
    } finally {
      if (request === query.current) setLoading(false);
    }
  }, [fetchList]);

  const reloadTree = useCallback(async (taskId: string) => {
    if (!taskId) return;
    try {
      const res = await fetchTaskTree(taskId);
      setTree(res.tree);
      // 列表里的目标名 / 状态可能已变，顺手刷新列表
      setTasks(await fetchList());
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载任务树失败');
    }
  }, [fetchList]);

  useEffect(() => {
    void load();
  }, [load,listStamp,feed.generation]);

  useEffect(() => {
    setEditingGoal(false);
    setEditStepId(null);
    setAdding(false);
    setNotice('');
    setTree(null);
    setTreeLoading(Boolean(activeId));
  }, [activeId]);

  useEffect(() => {
    if (!activeId) return;
    let live = true;
    fetchTaskTree(activeId)
      .then((res) => {
        if (!live) return;
        setTree(res.tree);
      })
      .catch((err) => { if (live) { setTree(null);setError(err instanceof Error ? err.message : '加载任务树失败'); } })
      .finally(() => {if (live) setTreeLoading(false);});
    return () => {live=false;};
  }, [activeId, selectedStamp, feed.generation]);

  async function runAction(fn: () => Promise<void>, okMsg?: string) {
    setBusy(true);
    setError('');
    try {
      await fn();
      if (okMsg) setNotice(okMsg);
      await reloadTree(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  async function onSaveGoal() {
    const goal = goalDraft.trim();
    if (!goal) return;
    await runAction(async () => {
      await patchTask(activeId, { goal });
      setEditingGoal(false);
    }, '任务名称已更新');
  }

  async function onSaveStep(node: TaskTreeNode) {
    if (!stepDraft.title.trim()) return;
    await runAction(async () => {
      await patchTaskStep(activeId, node.id, {
        title: stepDraft.title.trim(),
        detail: stepDraft.detail.trim(),
        risk: stepDraft.risk,
        depends_on: parseList(stepDraft.depends_on),
        tools: parseList(stepDraft.tools),
      });
      setEditStepId(null);
    }, `步骤 ${node.id} 已更新`);
  }

  async function onToggleSkip(node: TaskTreeNode) {
    const skipped = node.manual_status === 'skipped' || node.status === 'skipped';
    await runAction(async () => {
      await patchTaskStep(activeId, node.id, { status: skipped ? 'pending' : 'skipped' });
    }, skipped ? `步骤 ${node.id} 已恢复` : `步骤 ${node.id} 已标记跳过`);
  }

  async function onDeleteStep(node: TaskTreeNode) {
    if (!window.confirm(`删除步骤 ${node.id}「${node.title}」？依赖它的步骤会自动移除该依赖。`)) return;
    await runAction(async () => {
      await deleteTaskStep(activeId, node.id);
    }, `步骤 ${node.id} 已删除`);
  }

  async function onAddStep() {
    if (!newStep.title.trim()) return;
    await runAction(async () => {
      await addTaskStep(activeId, {
        id: newStep.id.trim(),
        title: newStep.title.trim(),
        detail: newStep.detail.trim(),
        risk: newStep.risk,
        depends_on: parseList(newStep.depends_on),
        tools: parseList(newStep.tools),
      });
      setNewStep(EMPTY_NEW_STEP);
      setAdding(false);
    }, '步骤已添加');
  }

  const childrenOf = new Map<string, TaskTreeNode[]>();
  const roots: TaskTreeNode[] = [];
  if (tree) {
    const ids = new Set(tree.nodes.map((n) => n.id));
    for (const n of tree.nodes) {
      const parents = n.depends_on.filter((d) => ids.has(d));
      if (parents.length === 0) {
        roots.push(n);
      } else {
        for (const p of parents) {
          const arr = childrenOf.get(p) ?? [];
          arr.push(n);
          childrenOf.set(p, arr);
        }
      }
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1120px] px-7 pb-14 pt-3">
      <div className="fade-up glass rounded-[28px] p-7">
        <ModuleHeader icon={ListTree} title="任务历史" badge={<>{tasks.length} 个任务</>}
          description="追踪任务进度，查看步骤依赖、执行结果与工具调用。">
          {tasks.length>0 && <button type="button" className="primary-btn" onClick={onNewTask}>
            <Plus size={14} /> 新建任务
          </button>}
          <button type="button" className="ghost-btn" onClick={() => void load()}>
            <RefreshCw size={13} /> 刷新
          </button>
          <button type="button" className="ghost-btn" onClick={onBack}>
            <ArrowLeft size={13} /> 返回启动台
          </button>
        </ModuleHeader>

        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12px]" style={{ borderColor: 'color-mix(in srgb, var(--danger) 35%, var(--line))', background: 'var(--danger-soft)', color: 'var(--danger)' }}>
            <X size={14} /> {error}
            <button type="button" className="ml-auto text-[11px] underline" onClick={() => setError('')}>关闭</button>
          </div>
        )}
        {notice && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12px]" style={{ borderColor: 'color-mix(in srgb, var(--ok) 32%, var(--line))', background: 'var(--ok-soft)', color: 'var(--ok)' }}>
            <Check size={14} /> {notice}
            <button type="button" className="ml-auto text-[11px] underline" onClick={() => setNotice('')}>关闭</button>
          </div>
        )}

        <div className={'module-split'+(!loading&&!tasks.length?' only-empty':'')}>
          <aside>
            <div className="mono mb-2 text-[9.5px] tracking-[0.2em] text-faint">任务 · {tasks.length}</div>
            <div className="flex flex-col gap-2">
              {loading && <div className="text-[12px] text-muted">加载中…</div>}
              {!loading && tasks.length === 0 && (
                <div className="rounded-2xl border border-line bg-panel px-3.5 py-4 text-[12px] text-muted">
                  还没有任务记录。在「最近对话」里发起一个任务试试。
                </div>
              )}
              {tasks.length>0&&<FilterBox label="搜索任务" value={listFilter} onChange={setListFilter}/>}
              {tasks.length > 0 && (statusFilter || taskStatuses.length > 1) && (
                <select className="field task-filter" aria-label="按任务状态筛选"
                  value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                  <option value="">全部状态</option>
                  {Array.from(new Set([...taskStatuses, statusFilter])).filter(Boolean).map(value =>
                    <option key={value} value={value}>{TASK_STATUS_LABELS[value] ?? value}</option>
                  )}
                </select>
              )}
              {tasks.length>0&&filteredList.length===0&&<p className="no-results">没有匹配的任务</p>}
              {filteredList.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveId(t.id)}
                  className="record-link" aria-pressed={t.id===activeId}
                >
                  <div className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: statusTone(t.status) }} />
                    <span className="line-clamp-2 text-[12px] text-ink">{t.goal}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-faint">
                    <span style={{color:statusTone(t.status)}}>{TASK_STATUS_LABELS[t.status] ?? t.status}</span>
                    <span>{fmtClock(t.created_at)}</span>
                  </div>
                </button>
              ))}
            </div>
          </aside>

          <section className="min-w-0">
            {!tree ? (
              <EmptyModule illustration="history" title={loading || treeLoading ? '正在加载任务…' : tasks.length ? '选择一项任务' : '暂无任务记录'}
                description={tasks.length ? '选中任务后，可查看执行步骤和每一步的结果。' : '发起任务后，可以在这里查看执行进度、步骤和结果。'}>
                {!loading && !tasks.length && <button type="button" className="primary-btn" onClick={onNewTask}>
                  <Plus size={14} /> 新建任务
                </button>}
              </EmptyModule>
            ) : (
              <div className="flex flex-col gap-4">
                <div className="rounded-2xl border border-line bg-panel px-4 py-3.5">
                  {editingGoal ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        className="min-w-[220px] flex-1 rounded-xl border border-line bg-transparent px-2.5 py-1.5 text-[12.5px] text-ink"
                        value={goalDraft}
                        onChange={(e) => setGoalDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void onSaveGoal();
                          if (e.key === 'Escape') setEditingGoal(false);
                        }}
                      />
                      <button type="button" className="accent-btn h-8 px-3 text-[11px]" disabled={busy || !goalDraft.trim()} onClick={() => void onSaveGoal()}>
                        <Check size={12} /> 保存
                      </button>
                      <button type="button" className="ghost-btn h-8 px-3 text-[11px]" disabled={busy} onClick={() => { setEditingGoal(false); setGoalDraft(tree.goal); }}>
                        取消
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[14px] font-semibold text-ink">{tree.goal}</h2>
                      {current?.conversation_id && <button type="button" className="ghost-btn" onClick={() => onViewTask({
                        ...current,kind:'task',bucket:'recent',workflow_id:null,
                      })}>打开任务面板</button>}
                      {editable && (
                        <button
                          type="button"
                          className="icon-btn h-6 w-6"
                          title="重命名任务目标"
                          disabled={busy}
                          onClick={() => {
                            setGoalDraft(tree.goal);
                            setEditingGoal(true);
                          }}
                        >
                          <Pencil size={11} />
                        </button>
                      )}
                      <span className="mono rounded-full px-2 py-0.5 text-[9px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                        {TASK_STATUS_LABELS[tree.status] ?? tree.status}
                      </span>
                      {tree.execution_status && (
                        <span className="mono rounded-full px-2 py-0.5 text-[9px]" style={{ background: 'var(--panel-strong)', color: 'var(--muted)' }}>
                          执行 {TASK_STATUS_LABELS[tree.execution_status] ?? tree.execution_status}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {(
                      [
                        ['步骤', tree.counts.steps],
                        ['完成', tree.counts.completed],
                        ['失败', tree.counts.failed],
                        ['跳过', tree.counts.skipped],
                        ['工具调用', tree.counts.tool_calls],
                      ] as const
                    ).map(([label, v]) => (
                      <span key={label} className="mono rounded-full border border-line px-2.5 py-1 text-[9px] text-muted">
                        {label} {v}
                      </span>
                    ))}
                    {tree.started_at ? (
                      <span className="mono rounded-full border border-line px-2.5 py-1 text-[9px] text-muted">
                        开始 {fmtClock(tree.started_at)}
                      </span>
                    ) : null}
                    {tree.finished_at ? (
                      <span className="mono rounded-full border border-line px-2.5 py-1 text-[9px] text-muted">
                        结束 {fmtClock(tree.finished_at)}
                      </span>
                    ) : null}
                  </div>
                  {!editable && (
                    <div className="mt-2 text-[10.5px] text-faint">任务运行中（或排队 / 暂停 / 审批中）不可编辑任务树，等待结束或进入待审批后再改。</div>
                  )}
                </div>

                <div className="rounded-2xl border border-line bg-panel px-4 py-3.5">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <div className="mono text-[9.5px] tracking-[0.2em] text-faint">任务树 · 按依赖拓扑展开</div>
                    {editable && (
                      <button
                        type="button"
                        className="ghost-btn ml-auto"
                        disabled={busy}
                        onClick={() => {
                          setAdding((v) => !v);
                          setNewStep(EMPTY_NEW_STEP);
                        }}
                      >
                        <Plus size={12} /> 新增步骤
                      </button>
                    )}
                  </div>

                  {adding && editable && (
                    <div className="mb-3 rounded-xl border border-line px-3 py-2.5">
                      <div className="mono mb-1.5 text-[9px] tracking-[0.16em] text-faint">新增步骤 · 留空 id 自动编号，依赖须为已存在的步骤 id</div>
                      <div className="mb-1.5 flex flex-wrap gap-1.5">
                        <input
                          className="w-24 rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                          placeholder="id（可空）"
                          value={newStep.id}
                          onChange={(e) => setNewStep({ ...newStep, id: e.target.value })}
                        />
                        <input
                          className="min-w-[180px] flex-1 rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                          placeholder="步骤标题"
                          value={newStep.title}
                          onChange={(e) => setNewStep({ ...newStep, title: e.target.value })}
                        />
                      </div>
                      <textarea
                        className="mb-1.5 h-14 w-full resize-y rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] leading-relaxed text-ink"
                        placeholder="步骤详情（可空）"
                        value={newStep.detail}
                        onChange={(e) => setNewStep({ ...newStep, detail: e.target.value })}
                      />
                      <div className="mb-1.5 flex flex-wrap gap-1.5">
                        <select
                          className="rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                          value={newStep.risk}
                          onChange={(e) => setNewStep({ ...newStep, risk: e.target.value })}
                        >
                          <option value="low">风险 低</option>
                          <option value="medium">风险 中</option>
                          <option value="high">风险 高</option>
                        </select>
                        <input
                          className="min-w-[110px] flex-1 rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                          placeholder="依赖步骤 id，逗号分隔"
                          value={newStep.depends_on}
                          onChange={(e) => setNewStep({ ...newStep, depends_on: e.target.value })}
                        />
                        <input
                          className="min-w-[110px] flex-1 rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                          placeholder="工具名，逗号分隔（可空）"
                          value={newStep.tools}
                          onChange={(e) => setNewStep({ ...newStep, tools: e.target.value })}
                        />
                      </div>
                      <div className="flex gap-1.5">
                        <button type="button" className="accent-btn h-7 px-2.5 text-[11px]" disabled={busy || !newStep.title.trim()} onClick={() => void onAddStep()}>
                          <Plus size={11} /> 添加
                        </button>
                        <button type="button" className="ghost-btn h-7 px-2.5 text-[11px]" disabled={busy} onClick={() => setAdding(false)}>
                          取消
                        </button>
                      </div>
                    </div>
                  )}

                  {roots.length === 0 && tree.nodes.length === 0 && (
                    <div className="text-[11.5px] text-muted">该任务没有方案步骤（可能未完成讨论或被取消）。</div>
                  )}
                  <ul className="flex flex-col gap-1.5">
                    {roots.map((n) => (
                      <StepNode
                        key={n.id}
                        node={n}
                        childrenOf={childrenOf}
                        depth={0}
                        editable={editable}
                        editingId={editStepId}
                        draft={stepDraft}
                        busy={busy}
                        onDraftChange={setStepDraft}
                        onStartEdit={(node) => {
                          setEditStepId(node.id);
                          setStepDraft(draftFromNode(node));
                        }}
                        onCancelEdit={() => setEditStepId(null)}
                        onSaveEdit={(node) => void onSaveStep(node)}
                        onToggleSkip={(node) => void onToggleSkip(node)}
                        onDelete={(node) => void onDeleteStep(node)}
                      />
                    ))}
                  </ul>
                  {tree.loose_tool_calls.length > 0 && (
                    <div className="mt-3 border-t border-line pt-2">
                      <div className="mono text-[9px] tracking-[0.16em] text-faint">未归属步骤的工具调用</div>
                      {tree.loose_tool_calls.map((c) => (
                        <div key={c.id} className="mono mt-1 text-[9.5px] text-faint">
                          {c.tool_name} · {c.status}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
