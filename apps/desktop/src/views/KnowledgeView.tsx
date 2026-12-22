/**
 * 知识库与数据（阶段五）：全局知识检索、用户长期偏好（显式保存）、备份 / 导出 / 清除。
 * 用户偏好只能手动保存，不自动吸收聊天内容；清除操作先 dry-run 计数再确认。
 */
import { ModuleArt, CopyPath } from '../components/ModuleArt';
import { SectionTabs } from '../components/SectionTabs';
import ModuleHeader from '../components/ModuleHeader';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen, MessageSquare, ListChecks, Files, MessagesSquare,
  Languages, PenLine, Workflow, ArrowUpLeft,
  Check,
  Database,
  Download,
  FileUp,
  HardDriveDownload,
  Pin,
  RefreshCw,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearData,
  confirmMemory,
  createDataBackup,
  createMemory,
  deleteMemory,
  exportData,
  fetchDataOverview,
  fetchMemories,
  importData,
  patchMemory,
} from '../lib/api';
import type { DataOverview, MemoryInfo } from '../lib/types';
import { MEMORY_KIND_LABELS } from '../lib/types';

type ImportTableStat = { total: number; insert: number; skip_existing: number; invalid: number };

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function fmtClock(ts: number) {
  if (!ts) return '—';
  const d = new Date(ts * (ts < 1e12 ? 1000 : 1));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const CLEAR_GROUPS: { key: string; label: string; hint: string }[] = [
  { key: 'conversations', label: '对话', hint: '连同消息一并清除' },
  { key: 'tasks', label: '任务', hint: '连同事件 / 审批 / 工具审计一并清除' },
  { key: 'debates', label: '多模型讨论', hint: '含轮次 / 意见 / 结论 / 事件' },
  { key: 'documents', label: '知识库文档', hint: '含全部切片' },
  { key: 'memories', label: '记忆', hint: '项目记忆与用户偏好' },
];

export default function KnowledgeView({ onBack }: { onBack: () => void }) {
  const [overview, setOverview] = useState<DataOverview | null>(null);
  const [memories, setMemories] = useState<MemoryInfo[]>([]);
  const [tab,setTab]=useState<'memory'|'data'>('memory');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const memoryField = useRef<HTMLInputElement>(null);
  const [memContent, setMemContent] = useState('');
  const [memKind, setMemKind] = useState<'fact' | 'preference' | 'decision' | 'context'>('preference');

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dryRun, setDryRun] = useState<Record<string, number> | null>(null);
  const [confirming, setConfirming] = useState(false);

  // 导入恢复（阶段七）：选导出 JSON → dry-run 差异统计 → 确认写入
  const importFileRef = useRef<HTMLInputElement>(null);
  const [restoreName, setRestoreName] = useState('');
  const [restorePayload, setRestorePayload] = useState<Record<string, unknown> | null>(null);
  const [restoreStats, setRestoreStats] = useState<Record<string, ImportTableStat> | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const [ov, mem] = await Promise.all([
        fetchDataOverview(),
        fetchMemories({ scope: 'user' }),
      ]);
      setOverview(ov);
      setMemories(mem.memories);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function toggleDomain(key: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      setDryRun(null);
      return next;
    });
  }

  async function onBackup() {
    setBusy(true);
    setError('');
    try {
      const res = await createDataBackup();
      setNotice(`备份完成：${res.backup.name}（${fmtBytes(res.backup.size_bytes)}）`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '备份失败');
    } finally {
      setBusy(false);
    }
  }

  async function onExport() {
    setBusy(true);
    setError('');
    try {
      const res = await exportData();
      setNotice(`已导出 ${res.total_rows} 条记录到 ${res.path}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '导出失败');
    } finally {
      setBusy(false);
    }
  }

  async function onDryRun() {
    if (selected.size === 0) return;
    setBusy(true);
    setError('');
    try {
      const res = await clearData([...selected], false);
      setDryRun(res.dry_run ?? {});
      setConfirming(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '统计失败');
    } finally {
      setBusy(false);
    }
  }

  /** 选中导出 JSON 后先 dry-run：只统计新增 / 已存在跳过 / 非法行，不写库 */
  async function onPickRestoreFile(file: File) {
    setError('');
    setNotice('');
    setBusy(true);
    setRestorePayload(null);
    setRestoreStats(null);
    setRestoreName('');
    try {
      if (file.size > 30 * 1024 * 1024) throw new Error(`文件过大（${fmtBytes(file.size)}），导出 JSON 不超过 30MB`);
      const text = await file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error('不是合法的 JSON 文件，请选择由本应用导出的数据文件');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('导出文件格式不正确：顶层应为按表分组的对象');
      }
      const res = await importData({ payload: parsed as Record<string, unknown>, confirm: false });
      if (!res.dry_run || Object.keys(res.dry_run).length === 0) {
        throw new Error('文件里没有可导入的数据表');
      }
      setRestoreName(file.name);
      setRestorePayload(parsed as Record<string, unknown>);
      setRestoreStats(res.dry_run as Record<string, ImportTableStat>);
    } catch (err) {
      setError(err instanceof Error ? err.message : '解析导出文件失败');
    } finally {
      setBusy(false);
    }
  }

  async function onConfirmRestore() {
    if (!restorePayload) return;
    setBusy(true);
    setError('');
    try {
      const res = await importData({ payload: restorePayload, confirm: true });
      const total = Object.values(res.imported ?? {}).reduce((a, b) => a + b, 0);
      setNotice(`已从 ${restoreName} 恢复 ${total} 条记录（已存在的记录自动跳过）`);
      setRestoreName('');
      setRestorePayload(null);
      setRestoreStats(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入恢复失败');
    } finally {
      setBusy(false);
    }
  }

  async function onConfirmClear() {
    setBusy(true);
    setError('');
    try {
      const res = await clearData([...selected], true);
      const total = Object.values(res.cleared ?? {}).reduce((a, b) => a + b, 0);
      setNotice(`已清除 ${total} 条记录`);
      setDryRun(null);
      setConfirming(false);
      setSelected(new Set());
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '清除失败');
    } finally {
      setBusy(false);
    }
  }

  async function onSaveMemory() {
    if (!memContent.trim()) return;
    try {
      await createMemory({ scope: 'user', content: memContent.trim(), kind: memKind, source: 'user' });
      setMemContent('');
      setNotice('偏好已保存');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    }
  }

  async function onTogglePin(m: MemoryInfo) {
    try {
      await patchMemory(m.id, { pinned: !m.pinned });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    }
  }

  async function onConfirmMemory(m: MemoryInfo) {
    try {
      await confirmMemory(m.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '确认失败');
    }
  }

  async function onDeleteMemory(id: string) {
    try {
      await deleteMemory(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    }
  }

  return (
    <div className="mx-auto w-full max-w-[960px] px-7 pb-14 pt-3">
      <div className="fade-up glass rounded-[28px] p-7">
        <ModuleHeader icon={BookOpen} title="知识库与数据"
          description="管理个人偏好、备份与数据恢复。文档检索在各项目内进行。">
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

        {/* 数据总览 */}
        <div className="data-overview">
          {loading ? (
            <div className="text-[12px] text-muted">加载中…</div>
          ) : overview ? (
            <div className="knowledge-summary">
              <section className="module-scene library-map">
                <div className="scene-label"><Database size={15}/>本地数据库</div>
                <strong>{fmtBytes(overview.db_bytes)}</strong>
                <div className="scene-foot">已有 {overview.backups.length} 份备份</div>
                <ModuleArt scene="library"/>
              </section>
              <dl className="library-totals">
                {([
                  [MessageSquare,'对话',overview.counts.conversations,'消息',overview.counts.messages],
                  [ListChecks,'任务',overview.counts.tasks,'事件',overview.counts.task_events],
                  [Files,'文档',overview.counts.documents,'切片',overview.counts.document_chunks],
                  [MessagesSquare,'讨论',overview.counts.debate_sessions,'记忆',overview.counts.memories],
                ] as const).map(([Icon,label,value,detail,count])=>(
                  <div key={label}>
                    <dt><Icon size={15}/>{label}</dt>
                    <dd><strong>{value??0}</strong><span>{count??0} {detail}</span></dd>
                  </div>
                ))}
              </dl>
              <div className="library-location">
                <CopyPath path={overview.data_dir}/>
                {overview.backups.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {overview.backups.slice(0, 6).map((b) => (
                      <span key={b.name} className="mono rounded-full border border-line px-2.5 py-1 text-[9px] text-muted">
                        {b.name} · {fmtBytes(b.size_bytes)} · {fmtClock(b.mtime ?? 0)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>

        <SectionTabs label="知识库分区" options={[['memory','长期偏好'],['data','备份与恢复']] as const} value={tab} onChange={setTab}/>
        <div className="knowledge-block" hidden={tab!=='memory'}>
          <div className="flex items-center gap-2">
            <StickyNote size={15} style={{ color: 'var(--accent)' }} />
            <div className="mono text-[9.5px] tracking-[0.2em] text-faint">用户长期偏好</div>
            <span className="text-[10px] text-faint">仅保存手动添加的内容</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <select
              className="rounded-xl border border-line bg-transparent px-2 py-1.5 text-[11.5px] text-ink"
              value={memKind}
              onChange={(e) => setMemKind(e.target.value as typeof memKind)}
            >
              {Object.entries(MEMORY_KIND_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <input
              className="min-w-[220px] flex-1 rounded-xl border border-line bg-transparent px-2.5 py-1.5 text-[12px] text-ink"
              placeholder="保存一条长期偏好（语言 / 风格 / 工作习惯）…"
              ref={memoryField}
              value={memContent}
              onChange={(e) => setMemContent(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) void onSaveMemory();
              }}
            />
            <button type="button" className="accent-btn" disabled={!memContent.trim()} onClick={() => void onSaveMemory()}>
              保存
            </button>
          </div>
          <div className="mt-3 flex flex-col gap-2">
            {!memories.length && !memContent && (
              <div className="memory-ideas">
                {([
                  [Languages,'常用语言','默认使用简体中文回答。'],
                  [PenLine,'写作风格','先给出结论，再列出关键依据。'],
                  [Workflow,'工作习惯','修改文件前，先列出变更计划。'],
                ] as const).map(([Icon,title,example])=>(
                  <button key={title} type="button" title="填入示例" onClick={()=>{
                    setMemKind('preference');
                    setMemContent(example);
                    memoryField.current?.focus();
                  }}>
                    <strong><Icon size={15}/>{title}<ArrowUpLeft size={14}/></strong>
                    {example}
                  </button>
                ))}
              </div>
            )}
            {memories.map((m) => (
              <div key={m.id} className="flex items-start gap-2 rounded-xl border border-line bg-panel px-3 py-2">
                <span className="mono mt-0.5 rounded-full px-1.5 py-0.5 text-[8.5px]" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                  {MEMORY_KIND_LABELS[m.kind] ?? m.kind}
                </span>
                {m.source === 'agent' && (
                  <button type="button" className="mono mt-0.5 rounded-full px-1.5 py-0.5 text-[8.5px]" style={{ background: 'color-mix(in srgb, var(--warn) 16%, transparent)', color: 'var(--warn)' }} onClick={() => void onConfirmMemory(m)}>
                    Agent 提议 · 点击确认
                  </button>
                )}
                <p className="min-w-0 flex-1 text-[11.5px] leading-relaxed text-ink">{m.content}</p>
                <button type="button" className="ghost-btn" title={m.pinned ? '取消置顶' : '置顶'} onClick={() => void onTogglePin(m)}>
                  <Pin size={12} style={{ color: m.pinned ? 'var(--accent)' : undefined }} />
                </button>
                <button type="button" className="ghost-btn" title="删除" onClick={() => void onDeleteMemory(m.id)}>
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* 备份 / 导出 / 清除 */}
        <div className="knowledge-block" hidden={tab!=='data'}>
          <div className="flex items-center gap-2">
            <HardDriveDownload size={15} style={{ color: 'var(--accent)' }} />
            <div className="mono text-[9.5px] tracking-[0.2em] text-faint">数据管理</div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="accent-btn" disabled={busy} onClick={() => void onBackup()}>
              <HardDriveDownload size={13} /> 备份数据库
            </button>
            <button type="button" className="ghost-btn" disabled={busy} onClick={() => void onExport()}>
              <Download size={13} /> 导出全部数据（JSON）
            </button>
          </div>

          <div className="mt-4 rounded-2xl border border-line bg-panel px-4 py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="mono text-[9px] tracking-[0.18em] text-faint">从导出 JSON 恢复数据 · 先统计后确认</div>
              <span className="text-[10px] text-faint">已存在的记录跳过不覆盖；系统凭据与设置不在导出范围内</span>
            </div>
            <input
              ref={importFileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void onPickRestoreFile(f);
              }}
            />
            <div className="mt-2">
              <button type="button" className="ghost-btn" disabled={busy} onClick={() => importFileRef.current?.click()}>
                <FileUp size={13} /> 选择导出的 JSON 文件并预览差异
              </button>
            </div>
            {restoreStats && restorePayload && (
              <div className="mt-3 rounded-xl border border-line px-3.5 py-3">
                <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-ink">
                  <span className="font-medium">{restoreName}</span>
                  <span className="text-[10.5px] text-faint">dry-run 结果 · 尚未写入任何数据</span>
                </div>
                <div className="mt-2 flex flex-col gap-1">
                  {Object.entries(restoreStats).map(([table, st]) => (
                    <div key={table} className="mono flex flex-wrap items-center gap-2 text-[9.5px] text-muted">
                      <span className="w-36 shrink-0 truncate text-ink">{table}</span>
                      <span>共 {st.total}</span>
                      <span style={{ color: 'var(--ok)' }}>新增 {st.insert}</span>
                      <span>已存在跳过 {st.skip_existing}</span>
                      {st.invalid > 0 && <span style={{ color: 'var(--danger)' }}>非法 {st.invalid}</span>}
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className="accent-btn" disabled={busy} onClick={() => void onConfirmRestore()}>
                    {busy ? '写入中…' : '确认写入恢复'}
                  </button>
                  <button
                    type="button"
                    className="ghost-btn"
                    disabled={busy}
                    onClick={() => {
                      setRestoreName('');
                      setRestorePayload(null);
                      setRestoreStats(null);
                    }}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 rounded-2xl border border-line bg-panel px-4 py-3.5">
            <div className="mono text-[9px] tracking-[0.18em] text-faint">按域清除 · 先统计后确认</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {CLEAR_GROUPS.map((g) => (
                <button
                  key={g.key}
                  type="button"
                  className="rounded-xl border px-3 py-1.5 text-[11.5px] transition"
                  style={{
                    borderColor: selected.has(g.key) ? 'color-mix(in srgb, var(--danger) 45%, var(--line))' : 'var(--line)',
                    background: selected.has(g.key) ? 'var(--danger-soft)' : 'transparent',
                    color: selected.has(g.key) ? 'var(--danger)' : 'var(--ink)',
                  }}
                  onClick={() => toggleDomain(g.key)}
                >
                  {g.label}
                  <span className="ml-1.5 text-[9px] opacity-70">{g.hint}</span>
                </button>
              ))}
            </div>

            {dryRun && confirming ? (
              <div className="mt-3 rounded-xl border px-3.5 py-3" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, var(--line))', background: 'var(--danger-soft)' }}>
                <div className="text-[12px] font-medium" style={{ color: 'var(--danger)' }}>
                  确认清除以下数据？此操作不可恢复（建议先备份）。
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {Object.entries(dryRun).map(([k, v]) => (
                    <span key={k} className="mono rounded-full border border-line px-2.5 py-1 text-[9.5px] text-muted">
                      {k}：{v} 条
                    </span>
                  ))}
                </div>
                <div className="mt-3 flex gap-2">
                  <button type="button" className="accent-btn" disabled={busy} onClick={() => void onConfirmClear()} style={{ background: 'var(--danger)' }}>
                    {busy ? '清除中…' : '确认清除'}
                  </button>
                  <button type="button" className="ghost-btn" disabled={busy} onClick={() => { setDryRun(null); setConfirming(false); }}>
                    取消
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3">
                <button type="button" className="ghost-btn" disabled={busy || selected.size === 0} onClick={() => void onDryRun()}>
                  <Trash2 size={13} /> 统计将删除的记录
                </button>
                <span className="ml-2 text-[10.5px] text-faint">供应商 / 模型配置 / 系统设置不会被清除。</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
