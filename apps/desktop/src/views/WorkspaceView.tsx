/**
 * 工作空间（阶段六补交付）：授权目录树、写入前备份、文件工具审计。
 * 全部只读展示；写操作仍走 Tool Gateway（工具中心 / 方案执行），本页不直接改文件。
 */
import { ModuleArt, CopyPath } from '../components/ModuleArt';
import { FilterBox, SectionTabs } from '../components/SectionTabs';
import ModuleHeader, { EmptyModule } from '../components/ModuleHeader';
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  FileText,
  FolderOpen,
  HardDrive,
  Layers,
  LayoutGrid,
  Rows3,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { fetchWorkspace } from '../lib/api';
import type { WorkspaceOverview } from '../lib/types';

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function fmtClock(ts: number) {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const STATUS_TONE: Record<string, string> = {
  done: 'var(--ok)',
  failed: 'var(--danger, #f87171)',
  denied: 'var(--danger, #f87171)',
  pending: 'var(--faint)',
  running: 'var(--accent)',
  cancelled: 'var(--faint)',
};

export default function WorkspaceView({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<WorkspaceOverview | null>(null);
  const [section, setSection] = useState<'files' | 'backups' | 'audit'>('files');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [grid, setGrid] = useState(() => localStorage.getItem('aura.workspace.layout') === 'grid');
  const [ordering, setOrdering] = useState('tree');
  const [kind, setKind] = useState('');
  function displayGrid(next: boolean) {
    setGrid(next);
    localStorage.setItem('aura.workspace.layout', next ? 'grid' : 'list');
  }
  const [query, setQuery] = useState('');
  const filter = query.trim().toLowerCase();
  const entries = data?.entries.filter((e) =>
    (!kind || e.type === kind) && e.path.toLowerCase().includes(filter)) ?? [];
  const flat = grid || filter || kind || ordering !== 'tree';
  if (ordering !== 'tree') {
    const collator = new Intl.Collator('zh-CN', {numeric: true});
    entries.sort((a, b) => (ordering === 'size' ? b.size_bytes - a.size_bytes : 0)
      || collator.compare(a.name, b.name));
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await fetchWorkspace());
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取工作空间失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto w-full max-w-[1040px] px-7 pb-14 pt-3">
      <div className="fade-up glass rounded-[28px] p-7">
        <ModuleHeader
          icon={Layers}
          title="工作空间"
          badge={<>只读</>}
          description="查看授权目录、写入前的文件备份与每次文件操作记录。"
        >
          <button
            type="button"
            className="ghost-btn ml-auto h-8"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> 刷新
          </button>
          <button type="button" className="ghost-btn h-8" onClick={onBack}>
            <ArrowLeft size={13} /> 返回启动台
          </button>
        </ModuleHeader>

        {error && (
          <div className="mt-5 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-3 text-[12.5px] text-red-300">
            <TriangleAlert size={14} /> {error}
          </div>
        )}

        {data && (
          <>
            <section className="module-scene storage-map">
              <div className="scene-label">
                <HardDrive size={16} /> 授权根目录
                <span className="scene-chip">{data.writable ? '可写' : '只读'}</span>
              </div>
              <CopyPath path={data.root} />
              <div className="scene-foot">
                <span>
                  <FolderOpen size={14} />
                  {data.entry_count} 项{data.truncated ? '（仅显示前 200）' : ''}
                </span>
                <span>
                  <ShieldCheck size={14} />
                  跳过符号链接 · 深度 ≤ 2 · 网关强制校验
                </span>
              </div>
              <ModuleArt scene="files" />
            </section>

            <SectionTabs
              label="文件视图"
              value={section}
              onChange={setSection}
              options={
                [
                  ['files', '目录树', data.entries.length],
                  ['backups', '写入前备份', data.backups.length],
                  ['audit', '操作记录', data.file_tool_calls.length],
                ] as const
              }
            />
            <div className="file-list" hidden={section !== 'files'}>
              {data.entries.length === 0 ? (
                <EmptyModule
                  illustration="folder"
                  title="目录为空"
                  description="方案执行器写入的文件将显示在这里。"
                />
              ) : (
                <>
                  <div className="directory-toolbar">
                    <FilterBox label="搜索文件名或路径" value={query} onChange={setQuery} />
                    <select className="field" aria-label="目录类型" value={kind} onChange={(e) => setKind(e.target.value)}>
                      <option value="">全部类型</option><option value="file">文件</option><option value="dir">文件夹</option>
                    </select>
                    <select className="field" aria-label="文件排序" value={ordering} onChange={(e) => setOrdering(e.target.value)}>
                      <option value="tree">目录顺序</option><option value="name">按名称</option><option value="size">大文件优先</option>
                    </select>
                    <span>{entries.length} 项</span>
                    <div role="group" aria-label="显示方式">
                      <button
                        type="button"
                        aria-label="列表视图"
                        title="列表视图"
                        aria-pressed={!grid}
                        onClick={() => displayGrid(false)}
                      >
                        <Rows3 size={15} />
                      </button>
                      <button
                        type="button"
                        aria-label="网格视图"
                        title="网格视图"
                        aria-pressed={grid}
                        onClick={() => displayGrid(true)}
                      >
                        <LayoutGrid size={15} />
                      </button>
                    </div>
                  </div>
                  {entries.length ? (
                    <ul className={grid ? 'directory-grid' : 'directory-list'}>
                      {entries.map((e) => {
                        const Icon = e.type === 'dir' ? FolderOpen : FileText;
                        return (
                          <li
                            key={e.path}
                            title={e.path}
                            style={
                              flat ? undefined : { paddingLeft: 14 + Math.max(0, e.depth - 1) * 20 }
                            }
                          >
                            <Icon size={grid ? 28 : 16} data-kind={e.type} />
                            <div>
                              <b>{e.name}</b>
                              {flat && e.name !== e.path && <small>{e.path}</small>}
                            </div>
                            <span>{e.type === 'file' ? fmtBytes(e.size_bytes) : '目录'}</span>
                            <CopyPath path={e.path} />
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="py-8 text-center text-[13px] text-muted">未找到匹配的文件</p>
                  )}
                </>
              )}
            </div>

            {/* 备份 */}
            <div className="file-list" hidden={section !== 'backups'}>
              <div className="mono mb-3 text-[9.5px] tracking-[0.22em] text-faint">
                写入前备份（backups/）
              </div>
              {data.backups.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line px-4 py-5 text-center text-[12px] text-muted">
                  暂无备份。文件工具覆盖已有文件前会自动留一份 .bak。
                </div>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {data.backups.map((b) => (
                    <div
                      key={b.name}
                      className="flex items-center gap-2 rounded-xl border border-line bg-panel px-3.5 py-2.5"
                    >
                      <Clock size={12} className="shrink-0 text-faint" />
                      <span className="mono truncate text-[11px] text-ink">{b.name}</span>
                      <span className="ml-auto shrink-0 text-[10px] text-faint">
                        {fmtBytes(b.size_bytes)} · {fmtClock(b.mtime)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 文件工具审计 */}
            <div className="file-list" hidden={section !== 'audit'}>
              <div className="mono mb-3 text-[9.5px] tracking-[0.22em] text-faint">
                文件工具审计（最近 50 条）
              </div>
              {data.file_tool_calls.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line px-4 py-5 text-center text-[12px] text-muted">
                  暂无文件工具调用记录。执行方案或在工具中心手动执行后会出现在这里。
                </div>
              ) : (
                <div className="rounded-xl border border-line bg-panel">
                  {data.file_tool_calls.map((t) => (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3.5 py-2.5 text-[12px] last:border-b-0"
                    >
                      <span className="mono text-[11px] text-ink">{t.tool_name}</span>
                      <span
                        className="mono text-[10px]"
                        style={{ color: STATUS_TONE[t.status] ?? 'var(--faint)' }}
                      >
                        {t.status}
                      </span>
                      <span className="mono text-[10px] text-faint">{t.risk_level}</span>
                      <span className="mono text-[10px] text-faint">{t.duration_ms}ms</span>
                      {t.error && <span className="truncate text-[10.5px] text-red-400">{t.error}</span>}
                      <span className="mono ml-auto text-[10px] text-faint">{fmtClock(t.created_at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {loading && !data && <div className="mt-6 text-[12.5px] text-muted">读取中…</div>}
      </div>
    </div>
  );
}
