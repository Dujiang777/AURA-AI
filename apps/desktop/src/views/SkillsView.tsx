import WorkspaceIcon from '../components/WorkspaceIcon';
import { useEffect, useState, useRef, type CSSProperties, type ReactNode } from 'react';
import {
  Blocks,
  LayoutGrid,
  Rows3,
  Star,
  ArrowUpRight,
  FileCode2,
  PanelsTopLeft,
  ChartNoAxesCombined,
  Sheet,
  FileText,
  Presentation,
  Compass,
  ShieldCheck,
  AudioLines,
  ListChecks,
  ClipboardList,
  Megaphone,
  SearchCheck,
  MessagesSquare,
  Camera,
  Clapperboard,
  MousePointerClick,
  Activity,
  Headset,
  CalendarRange,
  ArrowRight,
  Store as Shop,
  PackageCheck,
  BookOpen,
  PenLine,
  FlaskConical,
  Search,
  Download,
  Plus,
  Check,
  Play,
  SlidersHorizontal,
  Trash2,
  Upload,
  FolderOpen,
  ChevronRight,
  ChevronLeft,
  FileArchive,
  X,
  CircleAlert,
  type LucideIcon,
} from 'lucide-react';
import type { Provider } from '../lib/types';
import type { ViewKey } from '../lib/nav';
import { apiGet, apiPost, ApiError } from '../lib/api';
import WorkspaceAccess from '../components/WorkspaceAccess';
import { Dialog } from '../components/TowerParts';
import {
  api,
  review,
  backup,
  loadPackages,
  toggle,
  when,
  newer,
  permit,
  json,
  blank,
  type Store,
  type Skill,
  type Entry,
  type Config,
  type Review,
} from '../lib/skills';
import { Creator, Lab, SheetPreview } from './SkillStudio';
import './tower.css';
import './skills.css';

const tabs: [string, LucideIcon][] = [
  ['技能市场', Shop],
  ['已安装技能', PackageCheck],
  ['技能详情', BookOpen],
  ['技能创建器', PenLine],
  ['测试实验室', FlaskConical],
];
const marks: Record<string, [LucideIcon, string]> = {
  编程开发: [FileCode2, '#4a72bb'],
  网站开发: [PanelsTopLeft, '#7659c1'],
  数据分析: [ChartNoAxesCombined, '#247bae'],
  'Excel 自动化': [Sheet, '#148264'],
  市场研究: [Compass, '#386ebc'],
  'PPT 制作': [Presentation, '#cc6238'],
  文档处理: [FileText, '#4873b7'],
};
const specialty: Record<string, [LucideIcon, string]> = {
  'quality-check': [ShieldCheck, '#238679'],
  'meeting-minutes': [AudioLines, '#268777'],
  'product-brief': [ClipboardList, '#5563d7'],
  'acceptance-tests': [ListChecks, '#3577bb'],
  'release-notes': [Megaphone, '#ce6540'],
  'seo-page-review': [SearchCheck, '#148372'],
  'social-copy': [MessagesSquare, '#aa517e'],
  'product-shot-list': [Camera, '#8c52c2'],
  'video-storyboard': [Clapperboard, '#b95173'],
  'browser-workflow': [MousePointerClick, '#217daa'],
  'incident-review': [Activity, '#c45c35'],
  'customer-reply': [Headset, '#2877aa'],
  'weekly-briefing': [CalendarRange, '#8155c5'],
};
function skillMark(p: Skill): [LucideIcon, string] {
  return specialty[p.name] || marks[p.category] || [Blocks, '#635bcb'];
}
function Mark({ p }: { p: Skill }) {
  const [Icon, color] = skillMark(p);
  return (
    <span className="sk-mark" style={{ color }}>
      <Icon size={22} strokeWidth={1.7} />
    </span>
  );
}
export function ProjectSkills({ project }: { project: { id: string; name: string } }) {
  const [open, setOpen] = useState(false),
    [data, set] = useState<Store>(),
    [name, choose] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const item = data?.installed.find((i) => i.name === name);
  async function load() {
    setOpen(true);
    fail('');
    set(undefined);
    try {
      const res = await apiGet<Store>(api);
      set(res);
      choose(res.installed[0]?.name ?? '');
    } catch (e) {
      fail(String(e));
    }
  }
  async function save(settings: Config) {
    wait(true);
    try {
      await apiPost(api + '/manage', { name, action: 'configure', settings, confirm: true });
      setOpen(false);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    const close = () => {
      setOpen(false);
      set(undefined);
    };
    window.addEventListener('aura-session-change', close);
    return () => window.removeEventListener('aura-session-change', close);
  }, []);
  return (
    <>
      <button className="ghost-btn" onClick={() => void load()}>
        <Blocks size={14} />
        项目技能
      </button>
      {open && (
        <Dialog
          title={project.name + ' · 技能配置'}
          close={() => {
            if (!busy) setOpen(false);
          }}
        >
          <div className="sk-dialog-body">
            {error && <div className="sk-error">{error}</div>}
            {data?.installed.length ? (
              <>
                <select
                  className="field"
                  aria-label="选择项目技能"
                  value={name}
                  onChange={(e) => choose(e.target.value)}
                >
                  {data.installed.map((i) => (
                    <option key={i.name} value={i.name}>
                      {i.bundle.title}
                    </option>
                  ))}
                </select>
                <small>
                  配置会影响该技能的所有项目。
                  {item?.settings.projects.length
                    ? item.settings.projects.includes(project.id)
                      ? '当前项目在授权范围内。'
                      : '当前项目未获授权。'
                    : '当前对所有项目开放。'}
                </small>
              </>
            ) : (
              <small>{data ? '请先在 AI 技能中心安装技能。' : error ? '' : '正在读取…'}</small>
            )}
          </div>
          {data && item && <Configure key={name} data={data} item={item} busy={busy} submit={save} />}
        </Dialog>
      )}
    </>
  );
}
const highlights = [
  { id: 'meeting-minutes', title: '把会议记录整理成行动清单', format: 'DOCX', icon: FileText },
  { id: 'acceptance-tests', title: '把产品需求拆成验收用例', format: 'XLSX', icon: Sheet },
  { id: 'weekly-briefing', title: '用一组幻灯片讲清项目进展', format: 'PPTX', icon: Presentation },
];

function Showcase({ catalog, installed, details, lab }: {
  catalog: Skill[];
  installed: Entry[];
  details: (p: Skill) => void;
  lab: (p: Skill, draft: boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const items = highlights.filter(h => catalog.some(p => p.name === h.id));
  if (!items.length) return null;
  const current = items[index] ?? items[0];
  const skill = catalog.find(p => p.name === current.id)!;
  const entry = installed.find(p => p.name === current.id);
  const canTest = entry ? entry.enabled : !skill.tools.length && skill.tests.length > 0;
  return (
    <section className="sk-showcase" aria-label="精选技能示例" data-format={current.format}>
      <div className="sk-intro" aria-live="polite">
        <div className="sk-eyebrow"><current.icon size={15} /> 技能精选 · {current.format}</div>
        <h2>{current.title}</h2>
        <p>{skill.description}</p>
        <div className="sk-wrap">
          <button className="sk-open" onClick={() => details(skill)}>
            查看示例 <ArrowRight size={15} />
          </button>
          {canTest && (
            <button className="sk-demo" onClick={() => lab(entry?.bundle ?? skill, !entry)}>
              <FlaskConical size={15} /> {entry ? '测试技能' : '试用技能'}
            </button>
          )}
        </div>
      </div>
      <div className="sk-deck" role="group" aria-label="按交付格式切换示例">
        {items.map(({ id, icon: Icon, format, title }, i) => (
          <button key={id} title={title} aria-label={title} aria-pressed={current.id === id}
            data-format={format} data-position={(i - index + items.length) % items.length}
            onClick={() => setIndex(i)}>
            <span className="sk-paper" aria-hidden="true">
              <Icon size={23} />
              <span className="sk-ink"><i /><i /><i /><i /></span>
              <span className="sk-stamp">{format}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function Summary({ p }: { p: Skill }) {
  return (
    <dl className="sk-meta">
      {[
        ['作者', p.author],
        ['作者声明的来源', p.source || '未声明'],
        ['支持模型', p.models.join('、') || '已配置的对话模型'],
        ['权限', p.permissions.map(permit).join('、') || '无额外权限'],
        ['工具 / MCP', p.tools.join('、') || '无'],
        ['依赖', p.dependencies.join('、') || '无'],
        ['输出文件', p.artifact?.toUpperCase() || '无'],
        ['受限转换', p.transform.join(' → ') || '无'],
      ].map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
function ReviewPane({
  data,
  onApprove,
  busy,
}: {
  data: Review;
  onApprove: (grants: string[]) => void;
  busy: boolean;
}) {
  const [grants, set] = useState<string[]>([]);
  const p = data.bundle;
  return (
    <div className="sk-dialog-body">
      <div className="sk-id">
        <Mark p={p} />
        <div>
          <strong>{p.title}</strong>
          <small>
            {data.origin}　{data.previous && data.previous + ' → '}
            {p.version}
          </small>
        </div>
      </div>
      <p>{p.description}</p>
      <Summary p={p} />
      <div className="sk-note">
        <ShieldCheck size={16} />
        已检查包结构、资源路径、权限和依赖。请核对以下内容。作者信息由技能包提供。
      </div>
      {data.previous && <p>更新将重置自动匹配范围及工具授权，请重新配置。</p>}
      {data.issues.map((i) => (
        <div className="sk-error" key={i}>
          {i}
        </div>
      ))}
      <details open>
        <summary>{data.previous ? '查看版本差异' : '查看专业指令'}</summary>
        {data.previous ? (
          data.changes.map((x) => (
            <details key={x.file}>
              <summary>{x.file}</summary>
              <pre>{x.diff}</pre>
            </details>
          ))
        ) : (
          <pre>{data.markdown}</pre>
        )}
      </details>
      <details>
        <summary>完整清单和资源 · {Object.keys(p.resources).length} 项资源</summary>
        <pre>{json(p)}</pre>
      </details>
      {p.permissions.map((a) => (
        <label key={a}>
          <input type="checkbox" checked={grants.includes(a)} onChange={() => set(toggle(grants, a))} /> 授予
          {permit(a)}
        </label>
      ))}
      <button
        className="primary-btn"
        disabled={!!data.issues.length || busy}
        onClick={() => onApprove(grants)}
      >
        <Check size={15} />
        {data.previous ? '确认更新' : '批准并安装'}
      </button>
    </div>
  );
}
function Configure({
  item,
  data,
  submit,
  busy,
}: {
  item: Entry;
  data: Store;
  submit: (config: Config) => void;
  busy: boolean;
}) {
  const [form, set] = useState(item.settings);
  function group(k: 'modes' | 'projects' | 'grants' | 'agents', title: string, items: string[][]) {
    if (!items.length) return null;
    return (
      <fieldset>
        <legend>{title}</legend>
        <div className="sk-wrap">
          {items.map(([id, label]) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={form[k].includes(id)}
                onChange={() => set({ ...form, [k]: toggle(form[k], id) })}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  return (
    <div className="sk-dialog-body">
      <p>按任务目标匹配已启用技能。未选择自动匹配场景时，仅可手动调用。项目或 Agent 留空代表不限。</p>
      {item.bundle.tools.length ? (
        <div className="sk-note">带工具的技能只允许在实验室手动调用。</div>
      ) : (
        group('modes', '自动匹配场景', [
          ['chat', '对话'],
          ['task', '协作任务'],
          ['debate', '模型讨论'],
          ['workflow', '工作流'],
        ])
      )}
      {group(
        'agents',
        '仅允许以下 Agent',
        data.agents.map((a) => [a.key, a.name]),
      )}
      {group(
        'projects',
        '仅允许以下项目',
        data.projects.map((p) => [p.id, p.name]),
      )}
      {group(
        'grants',
        '授予工具权限',
        item.bundle.permissions.map((a) => [a, permit(a)]),
      )}
      <label>
        补充指令
        <textarea
          rows={3}
          value={form.note}
          maxLength={500}
          onChange={(e) => set({ ...form, note: e.target.value })}
          placeholder="偏好、措辞或交付要求，请勿填写凭据"
        />
      </label>
      <button className="primary-btn" disabled={busy} onClick={() => submit(form)}>
        保存配置
      </button>
    </div>
  );
}
type Props = { providers: Provider[]; navigate: (k: ViewKey) => void };
type Modal = 'import' | 'review' | 'remove' | 'settings' | 'choose';
export default function SkillsView(props: Props) {
  const [key, reload] = useState(0);
  useEffect(() => {
    const clear = () => reload((n) => n + 1);
    window.addEventListener('aura-session-change', clear);
    return () => window.removeEventListener('aura-session-change', clear);
  }, []);
  return <Center key={key} {...props} />;
}
function Center({ providers, navigate }: Props) {
  const [listMode, setListMode] = useState(() => localStorage.getItem('aura.skills.layout') === 'list');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const names = JSON.parse(localStorage.getItem('aura.skills.favorites') || '[]');
      return Array.isArray(names) ? names : [];
    } catch { return []; }
  });
  function favorite(name: string) {
    const next = favorites.includes(name) ? favorites.filter((x) => x !== name) : [...favorites, name];
    setFavorites(next);
    localStorage.setItem('aura.skills.favorites', JSON.stringify(next));
  }
  const [tab, select] = useState(0),
    [state, set] = useState<Store>(),
    [q, search] = useState(''),
    [cat, category] = useState('');
  const [item, focus] = useState<Skill>(),
    [busy, setBusy] = useState(false),
    [error, fail] = useState(''),
    [info, notice] = useState('');
  const [dialog, modal] = useState<Modal>(),
    [checked, show] = useState<Review>(),
    [pending, choose] = useState<Skill[]>([]);
  const [draft, edit] = useState(json(blank)),
    [trial, test] = useState<Skill>(),
    [version, chooseVersion] = useState(''),
    [labKey, reset] = useState(0);
  const picker = useRef<HTMLInputElement>(null),
    directory = useRef<HTMLInputElement>(null),
    root = useRef<HTMLDivElement>(null);
  const [denied, setDenied] = useState(false);
  async function refresh() {
    try {
      const d = await apiGet<Store>(api, 20000);
      setDenied(false);
      set(d);
    } catch (e) {
      setDenied(e instanceof ApiError && e.status === 403);
      throw e;
    }
  }
  useEffect(() => {
    void refresh().catch((e) => fail(e.message));
  }, []);
  async function work(fn: () => Promise<void>) {
    if (busy) return;
    fail('');
    notice('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      fail(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }
  const lastLibrary = useRef(0);
  const lastScroll = useRef(0);
  function go(n: number, restore = false) {
    fail('');
    notice('');
    if (tab < 2 && n === 2) {
      lastLibrary.current = tab;
      lastScroll.current = root.current?.closest('main')?.scrollTop || 0;
    }
    select(n);
    if (n < 2 && !restore) {
      search('');
      category('');
      setOnlyFavorites(false);
    }
    if (restore) {
      requestAnimationFrame(() => root.current?.closest('main')?.scrollTo(0, lastScroll.current));
    } else root.current?.scrollIntoView({ block: 'start' });
  }
  function details(p: Skill, example = false) {
    focus(p);
    go(2);
    if (example) requestAnimationFrame(() =>
      root.current?.querySelector('.sk-example')?.scrollIntoView({ block: 'nearest' }),
    );
  }
  function lab(p?: Skill, isDraft = false) {
    test(isDraft ? p : undefined);
    chooseVersion(p?.name || '');
    reset((n) => n + 1);
    go(4);
  }
  function close() {
    if (!busy) {
      modal(undefined);
      fail('');
    }
  }
  async function preview(p: Skill) {
    const r = await review(p);
    show(r);
    modal('review');
  }
  function approve(grants: string[]) {
    if (!checked) return;
    void work(async () => {
      const p = checked.bundle;
      await apiPost(api + '/install', { bundle: p, digest: checked.digest, grants, confirm: true });
      await refresh();
      focus(p);
      modal(undefined);
      notice(p.title + (checked.previous ? ' 已更新' : ' 已安装'));
      if (pending.length > 1) {
        choose(pending.filter((x) => x.name !== p.name));
        modal('choose');
      } else choose([]);
    });
  }
  function ingest(files: File[]) {
    if (files.length)
      void work(async () => {
        const list = await loadPackages(files);
        choose(list);
        if (list.length === 1) await preview(list[0]);
        else modal('choose');
      });
  }
  function change(e: Entry, action: string, settings?: Config) {
    void work(async () => {
      await apiPost(api + '/manage', { name: e.name, action, settings, confirm: true });
      await refresh();
      modal(undefined);
      notice(
        e.bundle.title +
          ({ enable: ' 已启用', disable: ' 已停用', configure: ' 已保存配置', uninstall: ' 已卸载' }[
            action
          ] || ''),
      );
    });
  }
  if (denied) return <div className="sk-root fade-up"><h1>AI 技能中心</h1>
    <WorkspaceAccess retry={() => void work(refresh)} /></div>;
  if (!state)
    return (
      <div className="sk-root fade-up">
        <h1>AI 技能中心</h1>
        {error ? (
          <div className="sk-error">
            {error}
            <button className="ghost-btn" onClick={() => void work(refresh)}>
              重新加载
            </button>
          </div>
        ) : (
          '正在读取本地技能…'
        )}
      </div>
    );
  const data = state,
    find = (n: string) => data.installed.find((x) => x.name === n);
  const all = [
    ...data.catalog,
    ...data.installed.filter((x) => !data.catalog.some((p) => p.name === x.name)).map((x) => x.bundle),
  ];
  const selected = item ?? all[0],
    entry = find(selected.name);
  const pool = tab === 0 ? data.catalog : data.installed.map((x) => x.bundle);
  const featured = new Set(tab === 0 ? data.featured : []);
  const available = new Map<string, number>();
  for (const p of pool) available.set(p.category, (available.get(p.category) || 0) + 1);
  const filtered = pool.filter(
    (p) =>
      (!onlyFavorites || favorites.includes(p.name)) &&
      (!cat || (cat === '@team' ? featured.has(p.name) : p.category === cat)) &&
      [p.name, p.title, p.author, p.category, p.description, p.artifact, ...p.keywords]
        .join(' ')
        .toLowerCase()
        .includes(q.toLowerCase().trim()),
  );
  const update = (it: Entry) => data.catalog.find((x) => x.name === it.name && newer(x.version, it.version));
  const issue = error ? (
    <div className="sk-error" role="alert">
      <CircleAlert size={15} />
      {error}
    </div>
  ) : null;
  function act(p: Skill) {
    const it = find(p.name);
    if (it) {
      const next = update(it);
      if (next)
        return (
          <button className="ghost-btn sk-action" onClick={() => void work(() => preview(next))}>
            更新至 {next.version}
          </button>
        );
      return (
        <button disabled={!it.enabled} className="ghost-btn sk-action" onClick={() => lab(p)}>
          <Play size={13} />
          {it.enabled ? '测试' : '已停用'}
        </button>
      );
    }
    return (
      <button className="ghost-btn sk-action" onClick={() => void work(() => preview(p))}>
        <Plus size={14} />
        安装
      </button>
    );
  }
  function installedActions(it: Entry) {
    return (
      <div className="sk-wrap">
        <button
          className="ghost-btn"
          onClick={() => {
            focus(it.bundle);
            modal('settings');
          }}
        >
          <SlidersHorizontal size={14} />
          配置
        </button>
        <button
          className="icon-btn"
          aria-label="导出 ZIP"
          title="导出 ZIP"
          onClick={() => void work(() => backup(it.name))}
        >
          <Download size={15} />
        </button>
        <button
          className="icon-btn"
          aria-label="卸载"
          title="卸载"
          onClick={() => {
            focus(it.bundle);
            modal('remove');
          }}
        >
          <Trash2 size={14} />
        </button>
      </div>
    );
  }
  let overlay: ReactNode = null;
  if (dialog === 'review' && checked)
    overlay = <ReviewPane key={checked.digest} data={checked} onApprove={approve} busy={busy} />;
  if (dialog === 'settings' && entry)
    overlay = (
      <Configure item={entry} data={data} busy={busy} submit={(s) => change(entry, 'configure', s)} />
    );
  if (dialog === 'remove' && entry)
    overlay = (
      <div className="sk-dialog-body">
        <p>将移除「{entry.bundle.title}」的本地版本和配置，调用审计将保留。请先备份需要保留的版本。</p>
        <div className="sk-wrap">
          <button className="ghost-btn" onClick={() => void work(() => backup(entry.name))}>
            导出当前版本
          </button>
          <button className="primary-btn" disabled={busy} onClick={() => change(entry, 'uninstall')}>
            确认卸载
          </button>
        </div>
      </div>
    );
  if (dialog === 'import')
    overlay = (
      <div className="sk-dialog-body">
        <p>选择本地 ZIP、JSON 技能清单或包含 SKILL.md 的文件夹。导入后先预览和审核。</p>
        <button className="ghost-btn" onClick={() => picker.current?.click()}>
          <FileArchive size={16} />
          选择 ZIP 或 JSON
        </button>
        <button className="ghost-btn" onClick={() => directory.current?.click()}>
          <FolderOpen size={16} />
          选择技能目录
        </button>
        <small>仅支持文本资源和受限转换脚本。文件将在本机解析。</small>
      </div>
    );
  if (dialog === 'choose')
    overlay = (
      <div className="sk-dialog-body">
        {pending.map((p) => (
          <button className="ghost-btn" key={p.name} onClick={() => void work(() => preview(p))}>
            {p.title} · {p.version}
            <ChevronRight size={14} />
          </button>
        ))}
      </div>
    );
  return (
    <div className="sk-root fade-up" ref={root}>
      <input
        hidden
        type="file"
        ref={picker}
        accept=".zip,.json"
        onChange={(e) => {
          ingest(Array.from(e.target.files || []));
          e.target.value = '';
        }}
      />
      <input
        hidden
        type="file"
        multiple
        ref={directory}
        {...{ webkitdirectory: '' }}
        onChange={(e) => {
          ingest(Array.from(e.target.files || []));
          e.target.value = '';
        }}
      />
      <header className="sk-header">
        <div className="sk-id">
          <span className="sk-identity-icon"><WorkspaceIcon name="skills" size={26} /></span>
          <h1>AI 技能中心</h1>
          <small>已安装 {data.installed.length} 项</small>
        </div>
        <div className="sk-wrap">
          <button
            className="ghost-btn"
            onClick={() => {
              choose([]);
              modal('import');
            }}
          >
            <Upload size={14} />
            导入技能
          </button>
          <button
            className="primary-btn"
            onClick={() => {
              edit(json(blank));
              go(3);
            }}
          >
            <Plus size={15} />
            创建技能
          </button>
        </div>
      </header>
      <nav aria-label="技能中心分区">
        {tabs.map(([name, Icon], i) => (
          <button key={name} aria-pressed={tab === i} onClick={() => go(i)}>
            <Icon size={15} />
            {name}
          </button>
        ))}
      </nav>
      {!dialog && issue}
      {info && !dialog && (
        <div className="sk-note" role="status">
          <Check size={15} />
          {info}
          <button className="icon-btn" aria-label="关闭消息" onClick={() => notice('')}>
            <X size={14} />
          </button>
        </div>
      )}
      {busy && !dialog && <small className="sk-loading">正在处理…</small>}
      {tab === 0 && (
        <Showcase catalog={data.catalog} installed={data.installed} details={(p) => details(p, true)} lab={lab} />
      )}
      {tab < 2 && (
        <>
          <div className="sk-tools sk-browser">
            <strong>
              {tab === 0 ? '探索技能' : '本地安装'} <small>{filtered.length}</small>
            </strong>
            <div className="sk-search">
              <Search size={15} />
              <input
                type="search"
                aria-label="搜索技能"
                placeholder="搜索技能、作者或关键词"
                value={q}
                onChange={(e) => search(e.target.value)}
              />
            </div>
            <select aria-label="技能分类" value={cat} onChange={(e) => category(e.target.value)}>
              <option value="">全部分类</option>
              {!!featured.size && <option value="@team">团队精选 · {featured.size}</option>}
              {data.categories.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <button type="button" className="sk-fav-filter" aria-pressed={onlyFavorites}
              onClick={() => setOnlyFavorites(!onlyFavorites)} title="仅查看收藏的技能">
              <Star size={14} fill={onlyFavorites ? 'currentColor' : 'none'} /> 收藏
            </button>
            <div className="sk-layout">
              {[LayoutGrid, Rows3].map((Icon, i) => (
                <button key={i} type="button" aria-pressed={listMode === !!i}
                  aria-label={i ? '列表视图' : '网格视图'} title={i ? '列表视图' : '网格视图'}
                  onClick={() => { setListMode(!!i); localStorage.setItem('aura.skills.layout', i ? 'list' : 'grid'); }}>
                  <Icon size={15} />
                </button>
              ))}
            </div>
            {tab === 1 && (
              <button className="ghost-btn" onClick={() => void work(() => backup())}>
                <Download size={14} />
                备份自定义技能
              </button>
            )}
          </div>
          {available.size > 1 && (
            <div className="sk-categories" role="group" aria-label="常用技能分类">
              <button type="button" aria-pressed={!cat} onClick={() => category('')}>全部 <span>{pool.length}</span></button>
              {!!featured.size && (
                <button type="button" className="sk-featured" aria-pressed={cat === '@team'}
                  onClick={() => category(cat === '@team' ? '' : '@team')}>
                  团队精选 <span>{featured.size}</span>
                </button>
              )}
              {Array.from(available).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, count]) => (
                <button type="button" key={name} aria-pressed={cat === name}
                  onClick={() => category(cat === name ? '' : name)}>
                  {name} <span>{count}</span>
                </button>
              ))}
            </div>
          )}
          {!filtered.length && (
            <div className="sk-empty">
              <Blocks size={26} />
              <b>{pool.length ? '没有匹配的技能' : '尚未安装技能'}</b>
              <button className="ghost-btn" onClick={() => go(0)}>
                浏览全部技能
              </button>
            </div>
          )}
          <div className="sk-grid" data-list={listMode || undefined}>
            {filtered.map((p) => {
              const it = find(p.name);
              return (
                <article key={p.name} className="sk-card" style={{ '--skill-color': skillMark(p)[1] } as CSSProperties}>
                  <div className="sk-between">
                    <Mark p={p} />
                    <div className="sk-identity">
                      <button className="sk-name" onClick={() => details(tab === 1 ? p : it?.bundle || p)}>
                        {p.title}
                        <ArrowUpRight size={13} />
                      </button>
                      <small>{p.category} <span>·</span> v{p.version}</small>
                    </div>
                    <button type="button" className="sk-fav" aria-label={'收藏 ' + p.title}
                      title={favorites.includes(p.name) ? '取消收藏' : '收藏技能'}
                      onClick={() => favorite(p.name)} aria-pressed={favorites.includes(p.name)}>
                      <Star size={15} fill={favorites.includes(p.name) ? 'currentColor' : 'none'} />
                    </button>
                    {tab === 1 && it ? (
                      <button
                        role="switch"
                        aria-label={'启用 ' + p.title}
                        aria-checked={!!it.enabled}
                        onClick={() => change(it, it.enabled ? 'disable' : 'enable')}
                        className="sk-switch"
                      >
                        <i />
                      </button>
                    ) : it ? (
                      <span className="sk-installed">
                        <Check size={12} />
                        已安装
                      </span>
                    ) : null}
                  </div>
                  <p>{p.description}</p>
                  {tab === 1 && it && (
                    <small>
                      使用 {it.uses} 次 · {when(it.last)}
                      <br />
                      {it.settings.grants.map(permit).join('、') || '无额外权限'}
                    </small>
                  )}
                  <footer>
                    {tab === 1 && it ? installedActions(it) : (
                      <button className="sk-open-detail" onClick={() => details(it?.bundle || p, !!p.artifact)}>
                        <BookOpen size={14} /> {p.artifact ? p.artifact.toUpperCase() + ' 示例' : '查看详情'}
                      </button>
                    )}
                    {act(p)}
                  </footer>
                </article>
              );
            })}
          </div>
        </>
      )}

      {tab === 2 && (
        <>
          <div className="sk-tools">
            <button className="sk-link" onClick={() => go(lastLibrary.current, true)}>
              <ChevronLeft size={14} />
              返回{tabs[lastLibrary.current][0]}
            </button>
            <select
              value={selected.name}
              aria-label="查看技能"
              onChange={(e) =>
                focus(find(e.target.value)?.bundle || all.find((x) => x.name === e.target.value))
              }
            >
              {all.map((p) => (
                <option value={p.name} key={p.name}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>
          <div className="sk-columns">
            <section className="sk-pane">
              <div className="sk-between">
                <div className="sk-id">
                  <Mark p={selected} />
                  <div>
                    <h2>{selected.title}</h2>
                    <small>
                      {selected.name} · v{selected.version}
                    </small>
                  </div>
                </div>
                {act(selected)}
              </div>
              <p>{selected.description}</p>
              <h3>使用方法</h3>
              <div className="sk-text">{selected.instructions}</div>
              <div className="sk-process">
                {selected.workflow.map((v, i) => (
                  <div className="sk-line" key={i}>
                    <span>{i + 1}</span>
                    {v}
                  </div>
                ))}
              </div>
              {selected.examples.map((v, i) => (
                <div key={i} className="sk-example">
                  <h3>输入示例</h3>
                  <pre>{String(v.input.text || json(v.input))}</pre>
                  <h3>预期输出</h3>
                  {selected.artifact === 'xlsx' ? <SheetPreview text={v.expected} /> : <p>{v.expected}</p>}
                </div>
              ))}
              <details>
                <summary>输入与输出 Schema</summary>
                <pre>{json({ input: selected.input_schema, output: selected.output_schema })}</pre>
              </details>
              <details>
                <summary>测试与资源</summary>
                <pre>{json({ tests: selected.tests, resources: selected.resources })}</pre>
              </details>
            </section>
            <aside>
              <section className="sk-pane">
                <h3>安装信息</h3>
                <small>{entry?.origin || '内置目录'}</small>
                <Summary p={selected} />
                {entry && installedActions(entry)}
                {!entry && !selected.tools.length && !!selected.tests.length && (
                  <button className="primary-btn" onClick={() => lab(selected, true)}>
                    <FlaskConical size={14} />安装前试用
                  </button>
                )}
                <button
                  className="ghost-btn"
                  onClick={() => {
                    edit(json(selected));
                    go(3);
                  }}
                >
                  <PenLine size={13} />
                  在创建器中编辑
                </button>
              </section>
              <section className="sk-pane">
                <h3>版本历史</h3>
                {(entry?.versions || [selected]).map((v) => (
                  <div key={v.version}>
                    <b>v{v.version}</b>
                    <p>{v.changelog || '未提供更新说明'}</p>
                  </div>
                ))}
              </section>
            </aside>
          </div>
        </>
      )}
      <div hidden={tab !== 3}>
        <Creator {...{ providers, draft, edit, busy, work }} preview={preview} test={(p) => lab(p, true)} />
      </div>
      <div hidden={tab !== 4}>
        <Lab
          key={labKey}
          {...{ providers, data, refresh, busy, work, navigate }}
          trial={trial}
          initial={version}
        />
      </div>
      {dialog && (
        <Dialog
          title={
            {
              import: '导入技能',
              review: checked?.previous ? '审核技能更新' : '安装前审核',
              settings: '技能配置',
              remove: '卸载技能',
              choose: '选择要安装的技能',
            }[dialog]
          }
          close={close}
        >
          {issue}
          {overlay}
        </Dialog>
      )}
    </div>
  );
}
