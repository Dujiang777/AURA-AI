import { apiGet } from '../lib/api';
/**
 * 工作流（阶段七）：自定义步骤 DAG（模型步骤）→ 拓扑执行 → 运行状态与输出可视化。
 * 说明：工作流步骤只调用模型（各席位系统提示词 + 渲染后的模板），不直接执行工具；
 * 需要文件 / 终端操作请走「最近对话」里的任务方案执行器（Tool Gateway）。
 */
import WorkflowMap from '../components/WorkflowMap';
import { FilterBox } from '../components/SectionTabs';
import ModuleHeader, { EmptyModule } from '../components/ModuleHeader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  GitBranch,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import {
  cancelWorkflowRun,
  createWorkflow,
  deleteWorkflow,
  fetchWorkflowRun,
  fetchWorkflowRuns,
  fetchWorkflows,
  patchWorkflow,
  startWorkflowRun,
} from '../lib/api';
import { PRESET_AGENTS, agentShortName } from '../lib/nav';
import type { WorkflowInfo, WorkflowRunInfo, WorkflowRunStepInfo, WorkflowStepSpec } from '../lib/types';

const ACTIVE_RUN = new Set(['queued', 'running', 'cancelling']);

const RUN_TONE: Record<string, string> = {
  queued: 'var(--muted)',
  running: 'var(--accent)',
  cancelling: 'var(--warn)',
  completed: 'var(--ok)',
  failed: 'var(--danger)',
  cancelled: 'var(--muted)',
};

const STEP_TONE: Record<string, string> = {
  pending: 'var(--muted)',
  running: 'var(--accent)',
  completed: 'var(--ok)',
  failed: 'var(--danger)',
  skipped: 'var(--muted)',
};

const RUN_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '运行中',
  cancelling: '取消中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

const STEP_LABELS: Record<string, string> = {
  pending: '待执行',
  running: '执行中',
  completed: '完成',
  failed: '失败',
  skipped: '跳过',
};

function fmtClock(ts: number | null | undefined) {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

interface EditableStep {
  skill?: string;
  key: string;
  name: string;
  agent_key: string;
  prompt: string;
  depends_on: string;
}

interface WorkflowForm {
  name: string;
  description: string;
  steps: EditableStep[];
}

function formFromWorkflow(w: WorkflowInfo): WorkflowForm {
  return {
    name: `${w.name}（副本）`,
    description: w.description,
    steps: w.steps.map((s) => ({ ...s, depends_on: s.depends_on.join(', ') })),
  };
}

const EMPTY_FORM: WorkflowForm = {
  name: '',
  description: '',
  steps: [{ key: 'step1', name: '第一步', agent_key: 'planner', prompt: '围绕目标完成本步骤。\n\n目标：{goal}', depends_on: '' }],
};

function stepFromForm(s: EditableStep): WorkflowStepSpec {
  return {
    key: s.key.trim(),
    name: s.name.trim(),
    agent_key: s.agent_key,
    skill: s.skill || '',
    prompt: s.prompt,
    depends_on: s.depends_on
      .split(/[,，\s]+/)
      .map((x) => x.trim())
      .filter(Boolean),
  };
}

function RunStepRow({ step }: { step: WorkflowRunStepInfo }) {
  const [open, setOpen] = useState(false);
  const hasBody = Boolean(step.output || step.error);
  return (
    <div className="rounded-xl border border-line bg-panel px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: STEP_TONE[step.status] ?? 'var(--muted)' }} />
        <span className="mono text-[9px] text-faint">{String(step.ordinal + 1).padStart(2, '0')}</span>
        <span className="text-[11.5px] font-medium text-ink">{step.name}</span>
        <span className="mono rounded-full px-1.5 py-0.5 text-[8.5px]" style={{ background: 'var(--panel-strong)', color: 'var(--muted)' }}>
          {agentShortName(step.agent_key)}
        </span>
        <span className="mono ml-auto text-[9px]" style={{ color: STEP_TONE[step.status] ?? 'var(--muted)' }}>
          {STEP_LABELS[step.status] ?? step.status}
        </span>
        {hasBody && (
          <button type="button" className="ghost-btn h-6 px-2 text-[10px]" onClick={() => setOpen((v) => !v)}>
            {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />} {step.error ? '错误' : '输出'}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2 border-t border-line pt-2">
          {step.error && (
            <p className="mono mb-1.5 text-[10px] leading-relaxed" style={{ color: 'var(--danger)' }}>
              {step.error}
            </p>
          )}
          {step.output && (
            <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-muted">
              {step.output}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

export default function WorkflowsView({ onBack, initialId = '', initialRun = '' }: { onBack: () => void; initialId?: string; initialRun?:string }) {
  const [workflows, setWorkflows] = useState<WorkflowInfo[]>([]);
  const [runs, setRuns] = useState<WorkflowRunInfo[]>([]);
  const [listFilter,setListFilter]=useState('');
  const filteredList=workflows.filter(item=>item.name.toLowerCase().includes(listFilter.trim().toLowerCase()));
  const [activeId, setActiveId] = useState(initialId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [goal, setGoal] = useState('');
  const [activeRun, setActiveRun] = useState<WorkflowRunInfo | null>(null);

  // 新建 / 编辑表单
  const [editing, setEditing] = useState<{ mode: 'create' } | { mode: 'edit'; id: string } | null>(null);
  const [skills, setSkills] = useState<{name:string;title:string}[]>([]);
  useEffect(() => {
    let live=true;
    apiGet<{ installed: { enabled:boolean; bundle: { name:string;title:string;tools:string[] } }[] }>('/api/v1/skills')
      .then(d => { if (live) setSkills(d.installed.filter(i=>i.enabled && !i.bundle.tools.length).map(i=>i.bundle)) })
      .catch(()=>{ if(live) setSkills([]) });
    return () => {live=false};
  }, []);
  const [form, setForm] = useState<WorkflowForm>(EMPTY_FORM);
  const [promptOpen, setPromptOpen] = useState<number | null>(null);

  const active = useMemo(() => workflows.find((w) => w.id === activeId) ?? null, [workflows, activeId]);
  const activeRunId = activeRun?.id;
  const activeRunStatus = activeRun?.status;
  const runPollRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const [wfRes, runRes] = await Promise.all([fetchWorkflows(), fetchWorkflowRuns(15)]);
      setWorkflows(wfRes.workflows);
      setRuns(runRes.runs);
      setActiveId((prev) => (wfRes.workflows.some((w) => w.id === prev) ? prev : (wfRes.workflows[0]?.id ?? '')));
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载工作流失败');
    } finally {
      setLoading(false);
    }
  }, []);

  // The first read initializes built-in workflows. StrictMode replays the mount effect.
  const initialRequest = useRef(false);
  useEffect(() => {
    if (initialRequest.current) return;
    initialRequest.current = true;
    void load();
    if (initialRun) void openRun(initialRun);
  }, [load]);

  // 运行中轮询：运行未到终态时每 1.2s 拉一次步骤明细
  useEffect(() => {
    if (!activeRunId || !activeRunStatus || !ACTIVE_RUN.has(activeRunStatus)) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetchWorkflowRun(activeRunId);
        setActiveRun(res.run);
        if (!ACTIVE_RUN.has(res.run.status)) {
          const list = await fetchWorkflowRuns(15);
          setRuns(list.runs);
        }
      } catch {
        /* 轮询失败下次再试 */
      }
    }, 1200);
    runPollRef.current = timer;
    return () => {
      window.clearInterval(timer);
      runPollRef.current = null;
    };
  }, [activeRunId, activeRunStatus]);

  async function openRun(runId: string) {
    setError('');
    try {
      const res = await fetchWorkflowRun(runId);
      setActiveRun(res.run);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载运行详情失败');
    }
  }

  async function onStartRun() {
    if (!active || !goal.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await startWorkflowRun(active.id, goal.trim());
      setActiveRun(res.run);
      setGoal('');
      setNotice(`已发起运行：${active.name}`);
      const list = await fetchWorkflowRuns(15);
      setRuns(list.runs);
    } catch (err) {
      setError(err instanceof Error ? err.message : '发起运行失败');
    } finally {
      setBusy(false);
    }
  }

  async function onCancelRun() {
    if (!activeRun) return;
    setBusy(true);
    setError('');
    try {
      const res = await cancelWorkflowRun(activeRun.id);
      setActiveRun(res.run);
      setNotice('已请求取消，等待当前步骤边界停止');
    } catch (err) {
      setError(err instanceof Error ? err.message : '取消失败');
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(w: WorkflowInfo) {
    if (!window.confirm(`删除工作流「${w.name}」及其运行记录？不可恢复。`)) return;
    setBusy(true);
    setError('');
    try {
      await deleteWorkflow(w.id);
      setNotice('工作流已删除');
      if (activeRun && activeRun.workflow_id === w.id) setActiveRun(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    } finally {
      setBusy(false);
    }
  }

  function startCreate() {
    setForm({
      ...EMPTY_FORM,
      steps: EMPTY_FORM.steps.map((s) => ({ ...s })),
    });
    setEditing({ mode: 'create' });
    setPromptOpen(0);
    setNotice('');
  }

  function startCopy(w: WorkflowInfo) {
    setForm(formFromWorkflow(w));
    setEditing({ mode: 'create' });
    setPromptOpen(null);
    setNotice('');
  }

  function startEdit(w: WorkflowInfo) {
    setForm({
      name: w.name,
      description: w.description,
      steps: w.steps.map((s) => ({ ...s, depends_on: s.depends_on.join(', ') })),
    });
    setEditing({ mode: 'edit', id: w.id });
    setPromptOpen(null);
    setNotice('');
  }

  function updateStep(idx: number, patch: Partial<EditableStep>) {
    setForm((prev) => {
      const steps = prev.steps.map((s, i) => (i === idx ? { ...s, ...patch } : s));
      return { ...prev, steps };
    });
  }

  function addStep() {
    setForm((prev) => ({
      ...prev,
      steps: [
        ...prev.steps,
        {
          key: `step${prev.steps.length + 1}`,
          name: `步骤 ${prev.steps.length + 1}`,
          agent_key: 'executor',
          prompt: '完成本步骤。\n\n目标：{goal}',
          depends_on: prev.steps.length > 0 ? prev.steps[prev.steps.length - 1].key : '',
        },
      ],
    }));
  }

  function removeStep(idx: number) {
    setForm((prev) => ({ ...prev, steps: prev.steps.filter((_, i) => i !== idx) }));
    setPromptOpen(null);
  }

  async function onSaveForm() {
    if (!editing) return;
    if (!form.name.trim()) {
      setError('请填写工作流名称');
      return;
    }
    if (form.steps.length === 0) {
      setError('至少需要一个步骤');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = {
        name: form.name.trim(),
        description: form.description.trim(),
        steps: form.steps.map(stepFromForm),
      };
      if (editing.mode === 'create') {
        const res = await createWorkflow(body);
        setNotice(`工作流「${res.workflow.name}」已创建`);
        setEditing(null);
        await load();
        setActiveId(res.workflow.id);
      } else {
        const res = await patchWorkflow(editing.id, body);
        setNotice(`工作流「${res.workflow.name}」已更新`);
        setEditing(null);
        await load();
        setActiveId(res.workflow.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1180px] px-7 pb-14 pt-3">
      <div className="fade-up glass rounded-[28px] p-7">
        <ModuleHeader icon={Workflow} title="工作流"
          description="按依赖顺序运行模型步骤。需要调用工具时，请使用多智能体任务。">
          <button type="button" className="accent-btn" disabled={busy} onClick={startCreate}>
            <Plus size={13} /> 新建工作流
          </button>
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

        {editing ? (
          <div className="mt-6 rounded-2xl border border-line bg-panel px-4 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="mono text-[9.5px] tracking-[0.2em] text-faint">
                {editing.mode === 'create' ? '新建工作流' : '编辑工作流'}
              </div>
              <div className="ml-auto flex gap-2">
                <button type="button" className="accent-btn h-8 px-3 text-[11.5px]" disabled={busy} onClick={() => void onSaveForm()}>
                  {busy ? '保存中…' : '保存'}
                </button>
                <button type="button" className="ghost-btn h-8 px-3 text-[11.5px]" disabled={busy} onClick={() => setEditing(null)}>
                  取消
                </button>
              </div>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <input
                className="rounded-xl border border-line bg-transparent px-2.5 py-1.5 text-[12px] text-ink"
                placeholder="工作流名称"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
              <input
                className="rounded-xl border border-line bg-transparent px-2.5 py-1.5 text-[12px] text-ink"
                placeholder="描述（可选）"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>
            <div className="mono mt-3 text-[9px] tracking-[0.16em] text-faint">
              步骤（按拓扑顺序执行）· 提示词占位符：{'goal'} = 运行目标，{'output.<步骤key>'} = 上游步骤输出
            </div>
            <div className="mt-2 flex flex-col gap-2">
              {form.steps.map((s, idx) => (
                <div key={idx} className="rounded-xl border border-line px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      className="w-24 rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                      placeholder="key"
                      value={s.key}
                      onChange={(e) => updateStep(idx, { key: e.target.value })}
                    />
                    <input
                      className="min-w-[130px] flex-1 rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                      placeholder="步骤名称"
                      value={s.name}
                      onChange={(e) => updateStep(idx, { name: e.target.value })}
                    />
                    <select
                      className="rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                      value={s.agent_key}
                      onChange={(e) => updateStep(idx, { agent_key: e.target.value })}
                    >
                      {PRESET_AGENTS.map((a) => (
                        <option key={a.key} value={a.key}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                    <select aria-label="步骤技能" className="max-w-[155px] rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                      value={s.skill || ''} onChange={e=>updateStep(idx,{skill:e.target.value})}>
                      <option value="">不指定技能</option>
                      {s.skill && !skills.some(v=>v.name===s.skill) && <option value={s.skill}>{s.skill} · 不可用</option>}
                      {skills.map(v=><option value={v.name} key={v.name}>{v.title}</option>)}
                    </select>
                    <input
                      className="min-w-[120px] flex-1 rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] text-ink"
                      placeholder="依赖步骤 key，逗号分隔"
                      value={s.depends_on}
                      onChange={(e) => updateStep(idx, { depends_on: e.target.value })}
                    />
                    <button type="button" className="icon-btn h-6 w-6" title="删除步骤" disabled={form.steps.length <= 1} onClick={() => removeStep(idx)}>
                      <Trash2 size={11} />
                    </button>
                  </div>
                  <div className="mt-1.5">
                    <button
                      type="button"
                      className="ghost-btn h-6 px-2 text-[10px]"
                      onClick={() => setPromptOpen((v) => (v === idx ? null : idx))}
                    >
                      {promptOpen === idx ? <ChevronDown size={11} /> : <ChevronRight size={11} />} 步骤提示词
                    </button>
                    {promptOpen === idx && (
                      <textarea
                        className="mt-1.5 h-24 w-full resize-y rounded-lg border border-line bg-transparent px-2 py-1 text-[11px] leading-relaxed text-ink"
                        value={s.prompt}
                        onChange={(e) => updateStep(idx, { prompt: e.target.value })}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
            <button type="button" className="ghost-btn mt-2" onClick={addStep}>
              <Plus size={12} /> 添加步骤
            </button>
          </div>
        ) : (
          <div className="module-split">
            {/* 工作流列表 */}
            <aside>
              <div className="mono mb-2 text-[9.5px] tracking-[0.2em] text-faint">工作流 · {workflows.length}</div>
              <div className="flex flex-col gap-2">
                {loading && <div className="text-[12px] text-muted">加载中…</div>}
                {workflows.length>0&&<FilterBox label="搜索工作流" value={listFilter} onChange={setListFilter}/>}
              {workflows.length>0&&filteredList.length===0&&<p className="no-results">没有匹配的工作流</p>}
              {filteredList.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => {
                      setActiveId(w.id);
                      setActiveRun(null);
                    }}
                    className="record-link" aria-pressed={w.id===activeId}
                  >
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[12.5px] font-medium text-ink">{w.name}</span>
                      {w.builtin && (
                        <span className="ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] text-muted" style={{ background: 'var(--panel-strong)' }}>
                          预置
                        </span>
                      )}
                    </div>
                    <div className="mono mt-1 text-[9.5px] text-faint">{w.steps.length} 步 · {w.steps.reduce((n,s)=>n+s.depends_on.length,0)} 条依赖</div>
                  </button>
                ))}
              </div>
            </aside>

            {/* 工作流详情 + 运行 */}
            <section className="min-w-0">
              {!active ? (
                <EmptyModule illustration="plan" title="选择或新建一个工作流" description="把重复的工作拆成步骤，设置依赖关系后就能按顺序运行。"/>
              ) : (
                <div className="flex flex-col gap-4">
                  <div className="rounded-2xl border border-line bg-panel px-4 py-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[15px] font-semibold text-ink">{active.name}</h2>
                      {active.builtin && (
                        <span className="mono rounded-full px-2 py-0.5 text-[8.5px]" style={{ background: 'var(--panel-strong)', color: 'var(--muted)' }}>
                          预置
                        </span>
                      )}
                      <div className="ml-auto flex flex-wrap gap-2">
                        <button type="button" className="ghost-btn" disabled={busy} onClick={() => startCopy(active)}>
                          <Copy size={12} /> 复制为自定义
                        </button>
                        {!active.builtin && (
                          <button type="button" className="ghost-btn" disabled={busy} onClick={() => startEdit(active)}>
                            <Pencil size={12} /> 编辑
                          </button>
                        )}
                        {!active.builtin && (
                          <button type="button" className="ghost-btn" disabled={busy} onClick={() => void onDelete(active)}>
                            <Trash2 size={12} /> 删除
                          </button>
                        )}
                      </div>
                    </div>
                    {active.description && <p className="mt-2 text-[12px] leading-relaxed text-muted">{active.description}</p>}
                    <WorkflowMap key={active.id} steps={active.steps}>
                    <div className="step-sequence">
                      {active.steps.map((s, i) => (
                        <div key={s.key} className="rounded-xl border border-line px-3 py-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="mono text-[9px] text-faint">{String(i + 1).padStart(2, '0')}</span>
                            <span className="text-[11.5px] font-medium text-ink">{s.name}</span>
                            <span className="mono rounded-full px-1.5 py-0.5 text-[8.5px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                              {agentShortName(s.agent_key)}{s.skill && ' · '+(skills.find(v=>v.name===s.skill)?.title || s.skill)}
                            </span>
                            <span className="mono text-[9px] text-faint">{s.key}</span>
                            {s.depends_on.length > 0 && (
                              <span className="mono rounded-full border border-line px-1.5 py-0.5 text-[8.5px] text-faint">
                                <GitBranch size={8} className="mr-0.5 inline" />
                                依赖 {s.depends_on.join(', ')}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-[10.5px] leading-relaxed text-muted">{s.prompt}</p>
                        </div>
                      ))}
                    </div>
                    </WorkflowMap>
                  </div>

                  <div className="rounded-2xl border border-line bg-panel px-4 py-3.5">
                    <div className="mono text-[9.5px] tracking-[0.2em] text-faint">发起运行</div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <input
                        className="min-w-[220px] flex-1 rounded-xl border border-line bg-transparent px-2.5 py-1.5 text-[12px] text-ink"
                        placeholder="这次运行的目标（会渲染进各步骤提示词）…"
                        value={goal}
                        onChange={(e) => setGoal(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void onStartRun();
                        }}
                      />
                      <button type="button" className="accent-btn" disabled={busy || !goal.trim()} onClick={() => void onStartRun()}>
                        <Play size={13} /> {busy ? '提交中…' : '运行'}
                      </button>
                    </div>
                  </div>

                  {/* 运行记录 */}
                  <div className="rounded-2xl border border-line bg-panel px-4 py-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="mono text-[9.5px] tracking-[0.2em] text-faint">运行记录</div>
                      <span className="text-[10px] text-faint">最近 {runs.length} 次 · 点击查看步骤输出</span>
                    </div>
                    {runs.length === 0 ? (
                      <div className="mt-2 text-[11.5px] text-muted">还没有运行记录。在上方填目标发起第一次运行。</div>
                    ) : (
                      <div className="mt-2 flex flex-col gap-1.5">
                        {runs.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => void openRun(r.id)}
                            className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-left transition"
                            style={{
                              borderColor: activeRun?.id === r.id ? 'color-mix(in srgb, var(--accent) 50%, var(--line))' : 'var(--line)',
                              background: activeRun?.id === r.id ? 'var(--accent-soft)' : 'transparent',
                            }}
                          >
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: RUN_TONE[r.status] ?? 'var(--muted)' }} />
                            <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink">{r.goal}</span>
                            <span className="mono text-[9px]" style={{ color: RUN_TONE[r.status] ?? 'var(--muted)' }}>
                              {RUN_LABELS[r.status] ?? r.status}
                            </span>
                            <span className="mono text-[9px] text-faint">{fmtClock(r.created_at)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {activeRun && (
                    <div className="rounded-2xl border border-line bg-panel px-4 py-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="mono text-[9.5px] tracking-[0.2em] text-faint">运行详情</div>
                        <span className="mono rounded-full px-2 py-0.5 text-[9px]" style={{ color: RUN_TONE[activeRun.status] ?? 'var(--muted)', background: 'var(--panel-strong)' }}>
                          {RUN_LABELS[activeRun.status] ?? activeRun.status}
                        </span>
                        <span className="mono text-[9px] text-faint">{activeRun.id}</span>
                        {ACTIVE_RUN.has(activeRun.status) && (
                          <button type="button" className="ghost-btn ml-auto" disabled={busy} onClick={() => void onCancelRun()}>
                            <Square size={11} /> 取消运行
                          </button>
                        )}
                      </div>
                      <div className="mt-1 text-[12px] text-ink">目标：{activeRun.goal}</div>
                      {activeRun.error && (
                        <div className="mt-2 rounded-lg px-3 py-2 text-[11px]" style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}>
                          {activeRun.error}
                        </div>
                      )}
                      <div className="mono mt-2 flex flex-wrap gap-2 text-[9px] text-faint">
                        <span>开始 {fmtClock(activeRun.started_at)}</span>
                        <span>结束 {fmtClock(activeRun.finished_at)}</span>
                        {activeRun.result?.tokens && (
                          <span>
                            令牌 {activeRun.result.tokens.prompt} + {activeRun.result.tokens.completion} / 调用 {activeRun.result.tokens.calls}
                          </span>
                        )}
                      </div>
                      <div className="mt-3 flex flex-col gap-1.5">
                        {(activeRun.steps ?? []).map((s) => (
                          <RunStepRow key={s.id} step={s} />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
