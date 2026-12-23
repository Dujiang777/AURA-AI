import { ProjectSkills } from './SkillsView';
/**
 * 项目管理（阶段五）：项目 CRUD、知识库文档导入 / 切片查看 / 关键词检索、项目记忆。
 * 文档内容按不可信数据处理；检索纯本地评分，向量索引可插拔（未启用）。
 */
import {FilterBox} from '../components/SectionTabs';
import ModuleHeader, { EmptyModule } from '../components/ModuleHeader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  FolderKanban,
  Hash,
  Pin,
  Plus,
  RefreshCw,
  Search,
  StickyNote,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  createMemory,
  createProject,
  deleteDocument,
  deleteMemory,
  deleteProject,
  fetchDocumentDetail,
  fetchDocuments,
  fetchMemories,
  fetchProjects,
  importDocument,
  patchMemory,
  patchProject,
  searchProject,
  confirmMemory,
} from '../lib/api';
import type { ChunkInfo, DocumentInfo, MemoryInfo, ProjectInfo, SearchHit } from '../lib/types';
import { MEMORY_KIND_LABELS } from '../lib/types';

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** 本地文件导入：纯文本直接读取；PDF / DOCX 走后端提取（阶段七）。单篇 ≤ 40 万字符 */
async function readTextFile(file: File): Promise<string> {
  if (file.size > 2_000_000) throw new Error(`文件过大（${fmtBytes(file.size)}），请拆分到 2MB 以内再导入`);
  const text = await file.text();
  if (text.trim().length === 0) throw new Error('文件内容为空，或不是可读取的纯文本');
  if (text.length > 400_000) throw new Error('文本超过 40 万字符上限，请拆分后再导入');
  return text;
}

/** 统一读取导入文件：文本直接取内容；PDF / DOCX 以 Base64 交给后端提取 */
async function readFilePayload(file: File): Promise<{ title: string; content?: string; filename?: string; content_b64?: string }> {
  const title = file.name.replace(/\.[^.]+$/, '') || file.name;
  const dot = file.name.lastIndexOf('.');
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
  if (ext === '.pdf' || ext === '.docx') {
    if (file.size > 8 * 1024 * 1024) throw new Error(`文件过大（${fmtBytes(file.size)}），PDF / DOCX 不超过 8MB`);
    const b64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
      reader.onerror = () => reject(new Error('读取文件失败'));
      reader.readAsDataURL(file);
    });
    return { title, filename: file.name, content_b64: b64 };
  }
  return { title, content: await readTextFile(file) };
}

const TEXT_FILE_ACCEPT =
  '.txt,.md,.markdown,.json,.csv,.log,.yaml,.yml,.xml,.html,.css,.js,.ts,.tsx,.py,.java,.go,.rs,.sql,.pdf,.docx,text/*';

export default function ProjectsView({ onBack, initialId = '' }: { onBack: () => void; initialId?: string }) {
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [listFilter,setListFilter]=useState('');
  const filteredList=projects.filter(item=>item.name.toLowerCase().includes(listFilter.trim().toLowerCase()));
  const [activeId, setActiveId] = useState(initialId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [createFile, setCreateFile] = useState<File | null>(null);
  const createFileRef = useRef<HTMLInputElement>(null);
  const importFileRef = useRef<HTMLInputElement>(null);
  const [newGoal, setNewGoal] = useState('');
  const [busy, setBusy] = useState(false);

  const [docs, setDocs] = useState<DocumentInfo[]>([]);
  const [docBusy, setDocBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [docTitle, setDocTitle] = useState('');
  const [docContent, setDocContent] = useState('');
  /** 已选的 PDF / DOCX 二进制文件：提交时走后端提取，不填充文本域 */
  const [docFile, setDocFile] = useState<File | null>(null);
  const [openChunks, setOpenChunks] = useState<string | null>(null);
  const [chunks, setChunks] = useState<ChunkInfo[]>([]);

  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);

  const [memories, setMemories] = useState<MemoryInfo[]>([]);
  const [memContent, setMemContent] = useState('');
  const [memKind, setMemKind] = useState<'fact' | 'preference' | 'decision' | 'context'>('fact');

  const active = useMemo(() => projects.find((p) => p.id === activeId) ?? null, [projects, activeId]);

  const loadProjects = useCallback(async () => {
    setError('');
    try {
      const res = await fetchProjects();
      setProjects(res.projects);
      setActiveId((prev) => (res.projects.some((p) => p.id === prev) ? prev : (res.projects[0]?.id ?? '')));
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载项目失败');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (pid: string) => {
    if (!pid) {
      setDocs([]);
      setMemories([]);
      return;
    }
    try {
      const [dRes, mRes] = await Promise.all([
        fetchDocuments(pid),
        fetchMemories({ scope: 'project', scope_id: pid }),
      ]);
      setDocs(dRes.documents);
      setMemories(mRes.memories);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载项目详情失败');
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    setOpenChunks(null);
    setHits([]);
    setQuery('');
    void loadDetail(activeId);
  }, [activeId, loadDetail]);

  async function onCreate() {
    if (!newName.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await createProject({ name: newName.trim(), goal: newGoal.trim() });
      let msg = `项目「${res.project.name}」已创建`;
      if (createFile) {
        const payload = await readFilePayload(createFile);
        const dRes = await importDocument(res.project.id, payload);
        msg += `，文档已导入并切为 ${dRes.document.chunk_count ?? 0} 片`;
      }
      setNotice(msg);
      setNewName('');
      setNewGoal('');
      setCreateFile(null);
      setCreating(false);
      await loadProjects();
      setActiveId(res.project.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建项目失败');
    } finally {
      setBusy(false);
    }
  }

  async function onArchive() {
    if (!active) return;
    setBusy(true);
    try {
      const next = active.status === 'active' ? 'archived' : 'active';
      await patchProject(active.id, { status: next });
      setNotice(next === 'archived' ? '项目已归档' : '项目已恢复');
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  async function onDeleteProject() {
    if (!active) return;
    if (!window.confirm(`删除项目「${active.name}」？其文档与切片将一并删除，不可恢复。`)) return;
    setBusy(true);
    try {
      await deleteProject(active.id);
      setNotice('项目已删除');
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    } finally {
      setBusy(false);
    }
  }

  async function onImportDoc() {
    if (!active || !docTitle.trim() || (!docContent.trim() && !docFile)) return;
    setDocBusy(true);
    setError('');
    try {
      const payload = docFile
        ? await readFilePayload(docFile)
        : { title: docTitle.trim(), content: docContent };
      const res = await importDocument(active.id, payload);
      setNotice(`文档已导入并切为 ${res.document.chunk_count ?? 0} 片`);
      setDocTitle('');
      setDocContent('');
      setDocFile(null);
      setImportOpen(false);
      await loadDetail(active.id);
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入失败');
    } finally {
      setDocBusy(false);
    }
  }

  async function onDeleteDoc(docId: string) {
    if (!active) return;
    if (!window.confirm('删除该文档及其全部切片？')) return;
    try {
      await deleteDocument(active.id, docId);
      setNotice('文档已删除');
      await loadDetail(active.id);
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    }
  }

  async function onToggleChunks(docId: string) {
    if (openChunks === docId) {
      setOpenChunks(null);
      return;
    }
    if (!active) return;
    try {
      const res = await fetchDocumentDetail(active.id, docId);
      setChunks(res.chunks);
      setOpenChunks(docId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载切片失败');
    }
  }

  async function onSearch() {
    if (!active || !query.trim()) return;
    setSearching(true);
    setError('');
    try {
      const res = await searchProject(active.id, query.trim(), 10);
      setHits(res.hits);
    } catch (err) {
      setError(err instanceof Error ? err.message : '检索失败');
    } finally {
      setSearching(false);
    }
  }

  async function onSaveMemory() {
    if (!active || !memContent.trim()) return;
    try {
      await createMemory({ scope: 'project', scope_id: active.id, content: memContent.trim(), kind: memKind });
      setMemContent('');
      setNotice('项目记忆已保存');
      await loadDetail(active.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存记忆失败');
    }
  }

  async function onTogglePin(m: MemoryInfo) {
    try {
      await patchMemory(m.id, { pinned: !m.pinned });
      await loadDetail(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    }
  }

  async function onConfirmMemory(m: MemoryInfo) {
    try {
      await confirmMemory(m.id);
      setNotice('已确认该 Agent 提议');
      await loadDetail(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '确认失败');
    }
  }

  async function onDeleteMemory(id: string) {
    try {
      await deleteMemory(id);
      await loadDetail(activeId);
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除失败');
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1120px] px-7 pb-14 pt-3">
      <div className="fade-up glass rounded-[28px] p-7">
        <ModuleHeader icon={FolderKanban} title="项目管理" badge={<>{projects.length} 个项目</>}
          description="集中管理项目目标、知识库文档与项目记忆。">
          <button type="button" className="ghost-btn" onClick={() => void loadProjects()}>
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

        <div className={'module-split'+(!loading&&!projects.length ? (creating ? ' first-project' : ' only-empty') : '')}>
          {/* 项目列表 */}
          <aside>
            <div className="mono mb-2 flex items-center gap-2 text-[9.5px] tracking-[0.2em] text-faint">
              {creating ? '新建项目' : '项目'}
              {!creating && <button type="button" className="accent-btn ml-auto" onClick={() => setCreating(true)}>
                <Plus size={12} /> 新建
              </button>}
            </div>
            {creating && (
              <div className="project-create mb-3 rounded-2xl border border-line bg-panel p-3">
                <input
                  className="mb-2 w-full rounded-xl border border-line bg-transparent px-2.5 py-1.5 text-[12px] text-ink"
                  autoFocus
                  aria-label="项目名称"
                  placeholder="项目名称"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
                <textarea
                  className="mb-2 h-16 w-full resize-none rounded-xl border border-line bg-transparent px-2.5 py-1.5 text-[12px] text-ink"
                  aria-label="项目目标"
                  placeholder="目标（可选）"
                  value={newGoal}
                  onChange={(e) => setNewGoal(e.target.value)}
                />
                {!projects.length && !newName && !newGoal && (
                  <div className="project-ideas">
                    {[
                      ['产品调研', '整理用户访谈和竞品资料，梳理需求优先级。'],
                      ['开发计划', '拆分开发里程碑，记录方案、依赖关系和验收标准。'],
                      ['阅读笔记', '汇总阅读材料，整理核心观点和待查证的问题。'],
                    ].map(([title, goal]) => (
                      <button key={title} type="button" title={goal} onClick={()=>{
                        setNewName(title);
                        setNewGoal(goal);
                      }}><Plus size={12}/>{title}</button>
                    ))}
                  </div>
                )}
                <input
                  ref={createFileRef}
                  type="file"
                  accept={TEXT_FILE_ACCEPT}
                  className="hidden"
                  onChange={(e) => {
                    setCreateFile(e.target.files?.[0] ?? null);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="project-attachment"
                  title={createFile?.name}
                  onClick={() => createFileRef.current?.click()}
                >
                  <FilePlus2 size={17} />
                  <span>{createFile ? createFile.name : '附带导入一个本地文档（可选）'}</span>
                  <small>{createFile ? fmtBytes(createFile.size) : '支持文本、PDF 和 DOCX'}</small>
                </button>
                {createFile && <button className="ghost-btn" type="button" onClick={() => setCreateFile(null)}>
                  <X size={13} />移除附件
                </button>}
                <div className="flex gap-2">
                  <button type="button" className="accent-btn" disabled={busy || !newName.trim()} onClick={() => void onCreate()}>
                    创建{createFile ? '并导入' : ''}
                  </button>
                  <button type="button" className="ghost-btn" onClick={() => { setCreating(false); setCreateFile(null); }}>取消</button>
                </div>
              </div>
            )}
            <div className="flex flex-col gap-2">
              {loading && <div className="text-[12px] text-muted">加载中…</div>}

              {projects.length>0&&<FilterBox label="搜索项目" value={listFilter} onChange={setListFilter}/>}
              {projects.length>0&&filteredList.length===0&&<p className="no-results">没有匹配的项目</p>}
              {filteredList.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setActiveId(p.id)}
                  className="record-link" aria-pressed={p.id===activeId}
                >
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[12.5px] font-medium text-ink">{p.name}</span>
                    {p.status === 'archived' && (
                      <span className="mono rounded-full px-1.5 py-0.5 text-[8.5px]" style={{ background: 'var(--panel-strong)', color: 'var(--muted)' }}>已归档</span>
                    )}
                  </div>
                  <div className="mono mt-1 text-[9.5px] text-faint">
                    {p.counts.documents} 文档 · {p.counts.chunks} 切片
                  </div>
                </button>
              ))}
            </div>
          </aside>

          {/* 详情 */}
          <section className="min-w-0">
            {!active ? (
              <EmptyModule illustration="project" title={projects.length?'选择一个项目':'建立第一个项目'}
                description="把目标、参考资料和项目记忆放在一起，随时检索和更新。">
                {!creating&&<button className="primary-btn" type="button" onClick={()=>setCreating(true)}><Plus size={14}/>创建项目</button>}
              </EmptyModule>
            ) : (
              <div className="flex flex-col gap-5">
                <div className="rounded-2xl border border-line bg-panel px-4 py-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="project-glyph"><FolderKanban size={18}/></span>
                    <h2 className="text-[15px] font-semibold text-ink">{active.name}</h2>
                    <span className="project-identifier" title={active.id}>ID {active.id}</span>
                    <div className="ml-auto flex gap-2">
                      <ProjectSkills project={active} />
                      <button type="button" className="ghost-btn" disabled={busy} onClick={() => void onArchive()}>
                        {active.status === 'active' ? '归档' : '恢复'}
                      </button>
                      <button type="button" className="ghost-btn" disabled={busy} onClick={() => void onDeleteProject()}>
                        <Trash2 size={13} /> 删除
                      </button>
                    </div>
                  </div>
                  {active.goal && <p className="mt-2 text-[12px] leading-relaxed text-muted">目标：{active.goal}</p>}
                </div>

                {/* 知识库 */}
                <div className="rounded-2xl border border-line bg-panel px-4 py-3.5">
                  <div className="flex items-center gap-2">
                    <BookOpen size={15} style={{ color: 'var(--accent)' }} />
                    <span className="mono text-[9.5px] tracking-[0.2em] text-faint">知识库 · 文档 / 切片 / 检索</span>
                    <button
                      type="button"
                      className="ghost-btn ml-auto"
                      onClick={() => {
                        if (importOpen) {
                          setDocTitle('');
                          setDocContent('');
                          setDocFile(null);
                        }
                        setImportOpen(!importOpen);
                      }}
                    >
                      <FilePlus2 size={13} /> 导入文档
                    </button>
                  </div>

                  {importOpen && (
                    <div className="mt-3 rounded-xl border border-line p-3">
                      <input
                        ref={importFileRef}
                        type="file"
                        accept={TEXT_FILE_ACCEPT}
                        className="hidden"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (!f) return;
                          const dot = f.name.lastIndexOf('.');
                          const ext = dot >= 0 ? f.name.slice(dot).toLowerCase() : '';
                          const title = f.name.replace(/\.[^.]+$/, '') || f.name;
                          try {
                            if (ext === '.pdf' || ext === '.docx') {
                              if (f.size > 8 * 1024 * 1024) throw new Error(`文件过大（${fmtBytes(f.size)}），PDF / DOCX 不超过 8MB`);
                              setDocFile(f);
                              setDocTitle(title);
                              setDocContent('');
                            } else {
                              const text = await readTextFile(f);
                              setDocFile(null);
                              setDocTitle(title);
                              setDocContent(text);
                            }
                            setError('');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : '读取文件失败');
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="ghost-btn mb-2 h-8 w-full justify-center text-[11px]"
                        onClick={() => importFileRef.current?.click()}
                      >
                        <Upload size={12} /> 从本地文件选择（TXT / Markdown / 代码 / PDF / DOCX）
                      </button>
                      <input
                        className="mb-2 w-full rounded-xl border border-line bg-transparent px-2.5 py-1.5 text-[12px] text-ink"
                        placeholder="文档标题（选择文件后自动填入，可改）"
                        value={docTitle}
                        onChange={(e) => setDocTitle(e.target.value)}
                      />
                      {docFile ? (
                        <div className="mb-2 flex items-center gap-2 rounded-xl border border-line bg-panel px-3 py-2.5 text-[11.5px] text-muted">
                          <FileText size={13} style={{ color: 'var(--accent)' }} />
                          <span className="min-w-0 flex-1 truncate">
                            已选 {docFile.name}（{fmtBytes(docFile.size)}）· 导入时由后端提取正文并切片
                          </span>
                          <button
                            type="button"
                            className="text-[11px] underline"
                            onClick={() => {
                              setDocFile(null);
                              setDocTitle('');
                            }}
                          >
                            清除
                          </button>
                        </div>
                      ) : (
                        <textarea
                          className="mb-2 h-32 w-full resize-y rounded-xl border border-line bg-transparent px-2.5 py-1.5 text-[11.5px] leading-relaxed text-ink"
                          placeholder="粘贴文本内容，或点上方按钮选择本地文件（纯文本单篇 ≤ 40 万字符；PDF / DOCX ≤ 8MB）"
                          value={docContent}
                          onChange={(e) => setDocContent(e.target.value)}
                        />
                      )}
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="accent-btn"
                          disabled={docBusy || !docTitle.trim() || (!docContent.trim() && !docFile)}
                          onClick={() => void onImportDoc()}
                        >
                          {docBusy ? (docFile ? '提取并切片中…' : '导入中…') : docFile ? '提取并导入切片' : '导入并切片'}
                        </button>
                        <span className="text-[10.5px] text-faint">按段落切片（约 700 字 / 片，重叠 120 字），BM25 本地检索。</span>
                      </div>
                    </div>
                  )}

                  {/* 检索 */}
                  <div className="mt-3 flex gap-2">
                    <input
                      className="flex-1 rounded-xl border border-line bg-transparent px-2.5 py-1.5 text-[12px] text-ink"
                      placeholder="在本项目知识库中检索…"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void onSearch();
                      }}
                    />
                    <button type="button" className="ghost-btn" disabled={searching || !query.trim()} onClick={() => void onSearch()}>
                      <Search size={13} /> {searching ? '检索中…' : '检索'}
                    </button>
                  </div>
                  {hits.length > 0 && (
                    <div className="mt-3 flex flex-col gap-2">
                      <div className="mono text-[9px] tracking-[0.18em] text-faint">检索结果 · {hits.length}</div>
                      {hits.map((h) => (
                        <div key={h.chunk_id} className="rounded-xl border border-line px-3 py-2">
                          <div className="flex items-center gap-2">
                            <Hash size={11} style={{ color: 'var(--accent)' }} />
                            <span className="truncate text-[11.5px] text-ink">{h.title}</span>
                            <span className="mono ml-auto text-[9px] text-faint">片 {h.ordinal} · 分 {h.score}</span>
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-muted">{h.snippet}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* 文档列表 */}
                  <div className="mt-3 flex flex-col gap-2">
                    {docs.length === 0 && <div className="text-[11.5px] text-muted">暂无文档。导入后自动切片，供检索与 Agent 引用。</div>}
                    {docs.map((d) => (
                      <div key={d.id} className="rounded-xl border border-line">
                        <div className="flex items-center gap-2 px-3 py-2">
                          <FileText size={13} style={{ color: 'var(--accent)' }} />
                          <span className="truncate text-[12px] text-ink">{d.title}</span>
                          <span className="mono text-[9px] text-faint">{d.chunk_count} 片 · {fmtBytes(d.size_bytes)}</span>
                          <button type="button" className="ghost-btn ml-auto" onClick={() => void onToggleChunks(d.id)}>
                            {openChunks === d.id ? <ChevronDown size={12} /> : <ChevronRight size={12} />} 切片
                          </button>
                          <button type="button" className="ghost-btn" onClick={() => void onDeleteDoc(d.id)}>
                            <Trash2 size={12} />
                          </button>
                        </div>
                        {openChunks === d.id && (
                          <div className="flex flex-col gap-1.5 border-t border-line px-3 py-2.5">
                            {chunks.map((c) => (
                              <div key={c.id} className="rounded-lg bg-panel px-2.5 py-1.5">
                                <div className="mono text-[8.5px] text-faint">片 {c.ordinal} · {c.chars} 字</div>
                                <p className="mt-0.5 whitespace-pre-wrap text-[10.5px] leading-relaxed text-muted">{c.text}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* 项目记忆 */}
                <div className="rounded-2xl border border-line bg-panel px-4 py-3.5">
                  <div className="flex items-center gap-2">
                    <StickyNote size={15} style={{ color: 'var(--accent)' }} />
                    <span className="mono text-[9.5px] tracking-[0.2em] text-faint">项目记忆 · 显式保存</span>
                    <span className="text-[10px] text-faint">只保存你确认的内容，不自动吸收聊天记录</span>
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
                      className="min-w-[200px] flex-1 rounded-xl border border-line bg-transparent px-2.5 py-1.5 text-[12px] text-ink"
                      placeholder="保存一条项目记忆（约定 / 决策 / 事实）…"
                      value={memContent}
                      onChange={(e) => setMemContent(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void onSaveMemory();
                      }}
                    />
                    <button type="button" className="accent-btn" disabled={!memContent.trim()} onClick={() => void onSaveMemory()}>
                      保存
                    </button>
                  </div>
                  <div className="mt-3 flex flex-col gap-2">
                    {memories.length === 0 && <div className="text-[11.5px] text-muted">暂无项目记忆。</div>}
                    {memories.map((m) => (
                      <div key={m.id} className="flex items-start gap-2 rounded-xl border border-line px-3 py-2">
                        <span
                          className="mono mt-0.5 rounded-full px-1.5 py-0.5 text-[8.5px]"
                          style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                        >
                          {MEMORY_KIND_LABELS[m.kind] ?? m.kind}
                        </span>
                        {m.source === 'agent' && (
                          <span className="mono mt-0.5 rounded-full px-1.5 py-0.5 text-[8.5px]" style={{ background: 'color-mix(in srgb, var(--warn) 16%, transparent)', color: 'var(--warn)' }}>
                            Agent 提议
                          </span>
                        )}
                        <p className="min-w-0 flex-1 text-[11.5px] leading-relaxed text-ink">{m.content}</p>
                        {m.source === 'agent' && (
                          <button type="button" className="ghost-btn" title="确认采纳" onClick={() => void onConfirmMemory(m)}>
                            <Check size={12} />
                          </button>
                        )}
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
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
