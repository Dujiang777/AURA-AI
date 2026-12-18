/**
 * 任务历史（阶段五）：任务列表 + 任务树视图（方案步骤 / 依赖 / 工具调用 / 执行状态）。
 * 数据来自 GET /api/v1/tasks 与 /api/v1/tasks/{id}/tree，只读展示。
 */
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  GitBranch,
  ListTree,
  RefreshCw,
  Wrench,
} from 'lucide-react';
import { apiGet } from '../lib/api';
import { fetchTaskTree } from '../lib/api';
import type { TaskInfo, TaskTree, TaskTreeNode } from '../lib/types';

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

function statusTone(status: string): string {
  return STATUS_TONE[status] ?? 'var(--muted)';
}

function StepNode({ node, childrenOf, depth }: { node: TaskTreeNode; childrenOf: Map<string, TaskTreeNode[]>; depth: number }) {
  const [open, setOpen] = useState(true);
  const kids = childrenOf.get(node.id) ?? [];
  return (
    <li>
      <div
        className="rounded-xl border border-line px-2.5 py-2"
        style={{ marginLeft: depth * 18, background: node.status === 'completed' ? 'var(--ok-soft)' : node.status === 'failed' ? 'var(--danger-soft)' : 'var(--panel)' }}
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
              <span className="mono ml-auto text-[9px]" style={{ color: STEP_DOT[node.status] ?? 'var(--muted)' }}>{node.status}</span>
            </div>
            {node.detail && <p className="mt-0.5 text-[10.5px] leading-relaxed text-muted">{node.detail}</p>}
            <div className="mt-1 flex flex-wrap gap-1.5">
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
            </div>
            {node.tool_calls.length > 0 && (
              <div className="mt-1.5 flex flex-col gap-0.5">
                {node.tool_calls.map((c) => (
                  <div key={c.id} className="mono flex items-center gap-1.5 truncate text-[9px] text-faint">
                    <CornerDownRight size={9} />
                    <span style={{ color: c.status === 'done' || c.status === 'completed' ? 'var(--ok)' : c.status === 'pending' ? 'var(--warn)' : c.status === 'failed' ? 'var(--danger)' : 'var(--muted)' }}>
                      {c.tool_name}
                    </span>
                    <span>{c.status}</span>
                    {c.duration_ms != null && <span>{c.duration_ms}ms</span>}
                    {c.error && <span className="truncate" style={{ color: 'var(--danger)' }}>{c.error.slice(0, 60)}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      {open && kids.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-1.5">
          {kids.map((k) => (
            <StepNode key={k.id} node={k} childrenOf={childrenOf} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

export default function HistoryView({ onBack }: { onBack: () => void }) {
  const [tasks, setTasks] = useState<TaskInfo[]>([]);
  const [activeId, setActiveId] = useState('');
  const [tree, setTree] = useState<TaskTree | null>(null);
  const [loading, setLoading] = useState(true);
  const [treeLoading, setTreeLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await apiGet<{ tasks: TaskInfo[]; total: number }>('/api/v1/tasks?limit=50');
      setTasks(res.tasks);
      setActiveId((prev) => (res.tasks.some((t) => t.id === prev) ? prev : (res.tasks[0]?.id ?? '')));
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载任务失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!activeId) {
      setTree(null);
      return;
    }
    setTreeLoading(true);
    fetchTaskTree(activeId)
      .then((res) => setTree(res.tree))
      .catch((err) => setError(err instanceof Error ? err.message : '加载任务树失败'))
      .finally(() => setTreeLoading(false));
  }, [activeId]);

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
        <div className="flex flex-wrap items-center gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
            <ListTree size={20} strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[22px] font-semibold tracking-tight text-ink">任务历史</h1>
              <span className="mono rounded-full px-2.5 py-1 text-[10px] tracking-[0.06em]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                阶段五交付
              </span>
            </div>
            <div className="mt-1 text-[12px] text-muted">任务树视图 · 方案步骤 / 依赖关系 / 工具调用 / 执行状态</div>
          </div>
          <button type="button" className="ghost-btn" onClick={() => void load()}>
            <RefreshCw size={13} /> 刷新
          </button>
          <button type="button" className="ghost-btn" onClick={onBack}>
            <ArrowLeft size={13} /> 返回启动台
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border px-3.5 py-2.5 text-[12px]" style={{ borderColor: 'color-mix(in srgb, var(--danger) 35%, var(--line))', background: 'var(--danger-soft)', color: 'var(--danger)' }}>
            {error}
          </div>
        )}

        <div className="mt-6 grid gap-5 lg:grid-cols-[280px_1fr]">
          <aside>
            <div className="mono mb-2 text-[9.5px] tracking-[0.2em] text-faint">任务 · {tasks.length}</div>
            <div className="flex flex-col gap-2">
              {loading && <div className="text-[12px] text-muted">加载中…</div>}
              {!loading && tasks.length === 0 && (
                <div className="rounded-2xl border border-line bg-panel px-3.5 py-4 text-[12px] text-muted">
                  还没有任务记录。在「最近对话」里发起一个任务试试。
                </div>
              )}
              {tasks.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveId(t.id)}
                  className="rounded-2xl border px-3.5 py-2.5 text-left transition"
                  style={{
                    borderColor: t.id === activeId ? 'color-mix(in srgb, var(--accent) 52%, var(--line))' : 'var(--line)',
                    background: t.id === activeId ? 'var(--accent-soft)' : 'var(--panel)',
                  }}
                >
                  <div className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: statusTone(t.status) }} />
                    <span className="line-clamp-2 text-[12px] text-ink">{t.goal}</span>
                  </div>
                  <div className="mono mt-1 flex items-center gap-2 text-[9px] text-faint">
                    <span>{t.status}</span>
                    <span>{fmtClock(t.created_at)}</span>
                  </div>
                </button>
              ))}
            </div>
          </aside>

          <section className="min-w-0">
            {!tree ? (
              <div className="rounded-2xl border border-line bg-panel px-5 py-8 text-center text-[12.5px] text-muted">
                {treeLoading ? '加载任务树…' : '选择一个任务查看任务树。'}
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <div className="rounded-2xl border border-line bg-panel px-4 py-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[14px] font-semibold text-ink">{tree.goal}</h2>
                    <span className="mono rounded-full px-2 py-0.5 text-[9px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                      {tree.status}
                    </span>
                    {tree.execution_status && (
                      <span className="mono rounded-full px-2 py-0.5 text-[9px]" style={{ background: 'var(--panel-strong)', color: 'var(--muted)' }}>
                        执行 {tree.execution_status}
                      </span>
                    )}
                  </div>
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
                </div>

                <div className="rounded-2xl border border-line bg-panel px-4 py-3.5">
                  <div className="mono mb-2 text-[9.5px] tracking-[0.2em] text-faint">任务树 · 按依赖拓扑展开</div>
                  {roots.length === 0 && tree.nodes.length === 0 && (
                    <div className="text-[11.5px] text-muted">该任务没有方案步骤（可能未完成讨论或被取消）。</div>
                  )}
                  <ul className="flex flex-col gap-1.5">
                    {roots.map((n) => (
                      <StepNode key={n.id} node={n} childrenOf={childrenOf} depth={0} />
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
