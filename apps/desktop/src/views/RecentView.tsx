import { ThemeMotion, type Scene } from '../components/Themes';
import PromptLibrary from '../components/PromptLibrary';
import { LaunchModel } from '../components/LaunchModel';
import SmartRoute from '../components/SmartRoute';
import { buildModelOptions, type ModelOption } from '../lib/types';
import { useDraft } from '../lib/useDraft';
import { useLocalSearch, type ActivityFilter } from '../lib/useLocalSearch';
import WorkspaceBrief, { type BriefProps } from '../components/WorkspaceBrief';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp, ChevronLeft, ChevronRight, CornerUpLeft, X,
  CalendarDays, ChartNoAxesCombined, WandSparkles,
  ChevronDown,
  Activity,
  PenLine,
  Code2,
  ListChecks,
  Check,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  Trash2,
  TriangleAlert,
  Users,
} from 'lucide-react';
import type { ConversationSummary, Provider, SystemStatus } from '../lib/types';
import { PHASES, type ViewKey } from '../lib/nav';

import LaunchLinks from '../components/LaunchLinks';
import WorkspaceIcon from '../components/WorkspaceIcon';
import { Horizon } from '../components/Horizon';

const covers = [
  { id: 'silk', label: '流光', src: '/aura-silk.png' },
  { id: 'prism', label: '棱镜', src: '/aura-prism.png' },
  { id: 'quiet', label: '素色', src: '' },
];
const coverKey = 'aura.classic.cover';

function readCover() {
  try {
    const value = localStorage.getItem(coverKey);
    return covers.find(item => item.id === value) ?? covers[0];
  } catch { return covers[0]; }
}


const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' });
const weekdayFormat = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' });
const formatDate = (d = new Date()) => dateFormat.format(d) + '  ' + weekdayFormat.format(d);

function Today() {
  const [today, setToday] = useState(formatDate);
  useEffect(() => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const now = new Date();
      setToday(formatDate(now));
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(refresh, midnight.getTime() - now.getTime());
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.clearTimeout(timer);
    };
  }, []);
  return <span className="launch-date"><CalendarDays size={15} aria-hidden="true" />{today}</span>;
}

const starters = [
  {
    title: '内容创作',
    subtitle: '从想法整理成大纲',
    icon: PenLine,
    mode: 'chat',
    text: '帮我拟一份文章大纲，列出核心观点和适合的案例。主题是',
  },
  {
    title: '代码助手',
    subtitle: '解释代码并给出改法',
    icon: Code2,
    mode: 'chat',
    text: '请帮我分析这段代码，解释它的作用，指出可以改进的地方，并给出示例。\n',
  },
  {
    title: '任务规划',
    subtitle: '拆解目标与验收标准',
    icon: ListChecks,
    mode: 'task',
    text: '请把以下目标拆成可执行的步骤，标注里程碑和验收标准。目标是',
  },
  {
    title: '数据分析',
    subtitle: '提取趋势与异常值',
    icon: ChartNoAxesCombined,
    mode: 'chat',
    text: '分析下面的数据，先核对字段、单位和缺失项，再总结趋势、异常值与可验证的结论。不要补造数据。\n',
  },
] as const;


interface Props extends Pick<BriefProps, 'feed' | 'onOpenTask' | 'onHistory'> {
  pins: ViewKey[];
  setPins: (keys: ViewKey[]) => void;
  navigate: (key: ViewKey) => void;
  conversationError: boolean;
  scene: Scene;
  taskEntry?: boolean;
  status: SystemStatus | null;
  loading: boolean;
  error: string | null;
  latencyMs: number | null;
  providers: Provider[];
  conversations: ConversationSummary[];
  total: number;
  resume: { id: string; title: string } | null;
  conversationsLoading: boolean;
  creating: boolean;
  creatingTask: boolean;
  onRetry: () => void;
  onNewChat: (prompt?: string, option?: ModelOption) => Promise<void> | void;
  onNewTask: (goal: string) => Promise<void> | void;
  onOpenConversation: (id: string, summary?: ConversationSummary, query?: string) => void;
  onDeleteConversation: (id: string) => Promise<void> | void;
  onTogglePin: (c: ConversationSummary) => Promise<void> | void;
  onOpenModels: () => void;
  onRefreshConversations: () => void;
}

function formatBytes(n?: number): string {
  if (!n && n !== 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  }
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export default function RecentView({
  feed, onOpenTask, onHistory, conversationError, pins, setPins, navigate,
  scene,
  taskEntry = false,
  status,
  loading,
  error,
  latencyMs,
  providers,
  conversations,
  total,
  resume,
  conversationsLoading,
  creating,
  creatingTask,
  onRetry,
  onNewChat,
  onNewTask,
  onOpenConversation,
  onDeleteConversation,
  onTogglePin,
  onOpenModels,
  onRefreshConversations,
}: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [prompt, setPrompt] = useDraft('home');
  const [storedMode, setMode] = useDraft('home-mode');
  const mode = storedMode || (taskEntry ? 'task' : 'chat');
  useEffect(() => {
    if (taskEntry) { setMode('task'); input.current?.focus(); }
  }, [taskEntry, setMode]);
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(0);
  const list = useRef<HTMLElement>(null);
  const [cover, setCover] = useState(readCover);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === coverKey) setCover(readCover());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const [onlyPinned, setOnlyPinned] = useState(false);
  const [query, setQuery] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const tableCount = status ? Object.keys(status.database.tables).length : 0;
  const readyCount = status ? status.features.filter((f) => f.status === 'ready').length : 0;
  const donePhases = PHASES.filter((p) => p.status === 'done').length;

  const [chosen, choose] = useDraft('home-model');
  const models = useMemo(() => buildModelOptions(providers.filter(p => p.enabled)), [providers]);
  const modelKey = (o: ModelOption) => JSON.stringify([o.providerId, o.model]);
  const selected = chosen ? models.find(o => modelKey(o) === chosen) : models[0];
  const enabledProviders = providers.filter(p => p.enabled);
  const hasProvider = enabledProviders.length > 0;
  const limit = mode === 'task' ? 4000 : 32000;
  const over = prompt.trim().length - limit;
  const online = Boolean(status) && !error;

  const [activity, setActivity] = useState<ActivityFilter>();
  const remote = !!(query.trim() || kind || onlyPinned || page || activity);
  const search = useLocalSearch(query, kind, onlyPinned, false, page, conversations, remote && online, activity);
  const clearFilters = () => {
    setActivity(undefined);
    setOnlyPinned(false);
    setKind('');
    setQuery('');
    setPage(0);
  };
  const filtered = remote ? search.conversations : conversations.slice(0, search.limit);
  const count = remote ? search.total : total;
  const pages = Math.ceil(count / search.limit);
  useEffect(() => {
    if (page > 0 && !search.loading && !search.error && page >= pages) setPage(Math.max(0, pages - 1));
  }, [page, pages, search.loading, search.error]);
  const turn = (next: number) => {
    setPage(next);
    list.current?.scrollIntoView({ block: 'start' });
  };

  const canSend = online && hasProvider && (mode === 'task' || !!selected) && over <= 0 && !creating && !creatingTask && prompt.trim().length > 0;

  const submit = () => {
    if (!canSend) return;
    const text = prompt.trim();
    if (mode === 'task') void onNewTask(text);
    else void onNewChat(text, selected);
  };

  return (
    <div className="launch" data-scene={scene}>
      {scene === 'range' && <Horizon />}
      {scene !== 'classic' && <ThemeMotion />}
      <section className="launch-hero fade-up">
        {scene === 'classic' && (
          <div className="launch-art" data-cover={cover.id} aria-hidden="true">
            {cover.src && <img key={cover.id} src={cover.src} draggable={false} alt="" />}
            {cover.src && <ThemeMotion task={mode === 'task'} />}
          </div>
        )}
        <div className="launch-intro">
          <div className="launch-title">
            <Today />
            <h1 key={mode} className="fade-up">
              {mode === 'task' ? '想让团队' : '今天想'}<span>完成什么？</span>
            </h1>
          </div>

        </div>
        {resume && (
          <button type="button" className="resume-chat" onClick={() => onOpenConversation(resume.id)}>
            <CornerUpLeft size={13} />继续对话 <span className="truncate">{resume.title || '上一条对话'}</span>
          </button>
        )}
        <div className="quick-composer" data-mode={mode}>
          <textarea
            autoFocus={taskEntry}
            ref={input}
            aria-label="输入你的问题或任务目标"
            className="quick-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={
              !online
                ? '本地服务离线，请先启动后端'
                : mode === 'task'
                  ? '描述任务目标、交付物和限制条件…'
                  : '提出问题，或描述一个想法…'
            }
            title="Enter 发送，Shift + Enter 换行"
            rows={3}
            readOnly={creating || creatingTask}
          />
          {prompt.length > 0 && (
            <div className="draft-hint">
              {over > 0 ? <span className="text-danger" role="alert">超出 {over} 字符</span> :
                <span>{prompt.length.toLocaleString()} 字符</span>}
              <span>{online && !hasProvider ? '配置模型后即可发送，草稿会在本次使用中保留' : 'Shift + Enter 换行'}</span>
            </div>
          )}
          <div className="quick-controls">
            <div className="segmented" role="group" aria-label="发起模式">
              <button
                type="button"
                className={`segmented-item ${mode === 'chat' ? 'active' : ''}`}
                aria-pressed={mode === 'chat'}
                onClick={() => setMode('chat')}
                disabled={creating || creatingTask}
                title="普通对话：直接由模型流式回复"
              >
                <MessageSquare size={14} />
                对话
              </button>
              <button
                type="button"
                className={`segmented-item ${mode === 'task' ? 'active' : ''}`}
                aria-pressed={mode === 'task'}
                onClick={() => setMode('task')}
                disabled={creating || creatingTask}
                title="多智能体任务：总指挥分析 → 讨论室 → 结构化方案 → 审批门"
              >
                <Users size={15} />
                任务 · 多智能体
              </button>
            </div>
            <PromptLibrary input={input} draft={prompt} surface={mode === 'task' ? 'task' : 'chat'}
              limit={limit} onInsert={setPrompt} disabled={creating || creatingTask} />
            {mode==='chat' && hasProvider && <SmartRoute text={prompt.trim()} send={onNewChat} providers={enabledProviders} busy={!online||creating||creatingTask}/>}
            <LaunchModel options={models} current={selected} task={mode === 'task'} disabled={creating || creatingTask}
              choose={option => { choose(modelKey(option)); input.current?.focus(); }} manage={onOpenModels}/>
            <button
              type="button"
              className="primary-btn quick-submit"
              disabled={!canSend}
              onClick={submit}
              aria-label={mode === 'task' ? '发起任务' : '开始对话'}
              title={hasProvider ? 'Enter 发送，Shift + Enter 换行' : '请先配置模型'}
            >
              {creating || creatingTask ? (
                <RefreshCw size={17} className="animate-spin" />
              ) : (
                <ArrowUp size={22} strokeWidth={2.4} />
              )}
            </button>
          </div>
        </div>
        <aside className="launch-shortcuts fade-up">
          <h2><WandSparkles size={18} />快速开始</h2>
          <div className="starter-grid">
            {starters.map(({ title, subtitle, icon: Icon, text, mode: next }) => (
              <button
                key={title}
                type="button"
                className="launch-starter"
                disabled={!online || creating || creatingTask}
                title={subtitle + ' · ' + text}
                onClick={() => {
                  setMode(next);
                  setPrompt((current) => {
                    const prefix = starters.find((s) => current.startsWith(s.text))?.text;
                    return text + (prefix ? current.slice(prefix.length) : current);
                  });
                  input.current?.focus();
                }}
              >
                <i>
                  <Icon size={18} strokeWidth={1.75} />
                </i>
                <strong>{title}</strong>
              </button>
            ))}
          </div>
        </aside>
        {scene === 'classic' && (
          <div role="group" className="cover-switch" aria-label="工作台封面">
            {covers.map(item => (
              <button key={item.id} type="button" data-cover={item.id} title={item.label}
                aria-label={item.label + '封面'} aria-pressed={item === cover}
                onClick={() => {
                  setCover(item);
                  try { localStorage.setItem(coverKey, item.id); } catch { /* Session only. */ }
                }}>
                <span />
              </button>
            ))}
          </div>
        )}
      </section>

      {error && (
        <div
          className="fade-up mt-4 flex items-center gap-3 rounded-2xl border px-4 py-3.5"
          style={{
            borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)',
            background: 'var(--danger-soft)',
          }}
        >
          <TriangleAlert size={16} style={{ color: 'var(--danger)' }} className="shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-ink">无法连接本地服务</div>
            <div className="mt-0.5 truncate text-[11.5px] text-muted">{error}</div>
          </div>
          <button type="button" className="ghost-btn shrink-0" onClick={onRetry} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            重新检测
          </button>
        </div>
      )}

      <LaunchLinks pins={pins} setPins={setPins} navigate={navigate} />
      <div className="launch-body">
      <section ref={list} className="launch-recent fade-up">
        <div className="recent-head">
          <h2>
            <button type="button" aria-pressed={!onlyPinned} onClick={() => { setOnlyPinned(false); setPage(0); }}>
              最近对话 {total > 0 && <span className="recent-count" aria-hidden="true">{total}</span>}
            </button>
          </h2>
          <button type="button" aria-pressed={onlyPinned} onClick={() => { setOnlyPinned(true); setPage(0); }}>
            <Star size={14} />
            已置顶
          </button>
          <div className="ml-auto flex items-center gap-2">
            <select aria-label="筛选对话类型" className="field recent-filter" value={kind}
              onChange={(event) => { setKind(event.target.value); setPage(0); }}>
              <option value="">全部类型</option>
              <option value="chat">普通对话</option>
              <option value="task">多智能体任务</option>
              <option value="debate">多模型讨论</option>
            </select>
            <div className="relative">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
              <input
                aria-label="搜索对话"
                className="field history-search"
                value={query}
                maxLength={200}
                onChange={(e) => { setQuery(e.target.value); setPage(0); }}
                placeholder="搜索标题和正文"
              />
              {query && <button type="button" aria-label="清除搜索" className="recent-clear" onClick={() => {setQuery(''); setPage(0);}}><X size={13}/></button>}
            </div>
            <button
              type="button"
              className="icon-btn"
              onClick={onRefreshConversations}
              title="刷新对话列表"
              aria-label="刷新对话列表"
            >
              <RefreshCw size={14} className={conversationsLoading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {activity && <div className="day-filter">
          <CalendarDays size={14} /> {activity.day} · {activity.metric === 'created' ? '新建对话' : '有消息的对话'}
          {online && !search.loading && !search.error && <span>{count} 条</span>}
          <button type="button" onClick={() => { setActivity(undefined); setPage(0); }} aria-label="清除日期筛选"><X size={15} /></button>
        </div>}
        {search.error || (!online && remote) || (conversationError && !remote) ? (
          <div role="alert" className="brief-error">
            {search.error || (online ? '读取对话失败' : '恢复连接后即可筛选对话')}
            <button type="button" onClick={online ? onRefreshConversations : onRetry}>重试</button>
          </div>
        ) :
          search.loading || (conversationsLoading && conversations.length === 0) ? (
          <div className="glass flex items-center gap-2 rounded-2xl px-5 py-6 text-[12.5px] text-muted">
            <RefreshCw size={14} className="animate-spin" />
            正在读取会话…
          </div>
        ) : !remote && conversations.length === 0 ? (
          <div className="recent-empty">
            <WorkspaceIcon name="recent" size={25} />
            <div>
              <strong>还没有对话</strong>
              <p>第一条消息发送后，对话会保存在这里。</p>
            </div>
            <button type="button" className="write-first" onClick={() => {
              input.current?.scrollIntoView({ block: 'center' });
              input.current?.focus({preventScroll: true});
            }}><PenLine size={14} />写下第一个问题</button>
          </div>
        ) : filtered.length === 0 ? (
          <div
            className="rounded-2xl border border-dashed px-5 py-8 text-center text-[12.5px] text-muted"
            style={{ borderColor: 'var(--line-strong)' }}
          >
            {query.trim() || kind || activity ? '没有符合当前条件的对话。' : '还没有置顶的对话。'}
            <button className="ml-2 text-accent" onClick={clearFilters}>清除筛选</button>
          </div>
        ) : (
          <ul className="conversation-list">
            {filtered.map((c) => (
              <li key={c.id} data-kind={c.mode}
                className="conv-card group flex items-stretch gap-2"
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                  onClick={() => onOpenConversation(c.id, c, query)}
                >
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl"
                    data-conversation-icon
                  >
                    {c.mode === 'task' ? (
                      <Users size={17} strokeWidth={1.9} />
                    ) : c.mode === 'debate' ? (
                      <WorkspaceIcon name="debate" size={18} />
                    ) : (
                      <MessageSquare size={17} strokeWidth={1.9} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      {c.pinned && <Star size={11} fill="currentColor" style={{ color: 'var(--accent)' }} />}
                      <span className="truncate text-[14px] font-semibold text-ink">{c.title}</span>
                      {(c.mode === 'task' || c.mode === 'debate') && (
                        <span className="conv-type">{c.mode === 'task' ? '多智能体任务' : '多模型讨论'}</span>
                      )}
                    </span>
                    <span className="mt-1 block truncate text-[13px] text-muted">
                      {c.last_message_preview || '还没有消息，点击开始第一句。'}
                    </span>
                    <span className="conv-meta">
                      <span className="truncate">{c.model_name || '未指定模型'}</span>
                      <span>{activity?.metric === 'messages' && '当天 '}{c.message_count ?? 0} 条消息</span>
                    </span>
                  </span>
                </button>

                <div className="conv-actions flex shrink-0 flex-col items-end justify-center gap-1.5">
                  <time>{formatTime(c.updated_at)}</time>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className="icon-btn h-8 w-8"
                      title={c.pinned ? '取消置顶' : '置顶对话'}
                      aria-label={c.pinned ? '取消置顶' : '置顶对话'}
                      onClick={() => void onTogglePin(c)}
                    >
                      <Star
                        size={14}
                        fill={c.pinned ? 'currentColor' : 'none'}
                        style={c.pinned ? { color: 'var(--accent)' } : undefined}
                      />
                    </button>
                    {confirmId === c.id ? null : (
                      <button
                        type="button"
                        className="icon-btn h-8 w-8"
                        title="删除对话"
                        aria-label="删除对话"
                        onClick={() => setConfirmId(c.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                  {confirmId === c.id && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        className="ghost-btn h-7 px-2 text-[11px]"
                        style={{
                          color: 'var(--danger)',
                          borderColor: 'color-mix(in srgb, var(--danger) 45%, transparent)',
                        }}
                        onClick={() => {
                          setConfirmId(null);
                          void onDeleteConversation(c.id);
                        }}
                      >
                        <Trash2 size={11} />
                        删除对话及摘录
                      </button>
                      <button
                        type="button"
                        className="ghost-btn h-7 px-2 text-[11px]"
                        onClick={() => setConfirmId(null)}
                      >
                        取消
                      </button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {pages > 1 && <div className="recent-pages">
          <span>共 {count} 条对话</span>
          <button type="button" aria-label="上一页" disabled={!page} onClick={() => turn(page - 1)}><ChevronLeft size={15} /></button>
          {page + 1} / {pages}
          <button type="button" aria-label="下一页" disabled={page + 1 >= pages} onClick={() => turn(page + 1)}><ChevronRight size={15} /></button>
        </div>}
      </section>
      <WorkspaceBrief {...{feed, onOpenTask, onHistory, online, conversations, activity}} onFilter={filter => {
        setActivity(filter);
        setPage(0);
        if (list.current && list.current.getBoundingClientRect().top > innerHeight - 160) {
          list.current.scrollIntoView({ block: 'start' });
        }
      }} />

      </div>
      <details className="launch-info">
        <summary>
          <Activity size={14} />
          本机运行信息
          <ChevronDown size={14} />
        </summary>
        <div className="flex flex-wrap items-center gap-2">
          <span className="chip">本地服务{online ? '在线' : loading ? '连接中' : '离线'}</span>
          {status && <span className="chip mono-chip">127.0.0.1:{status.security.port}</span>}
          {status && <span className="chip mono-chip">SQLite · {tableCount} 张表</span>}
          <span className="chip mono-chip">模型服务 · {enabledProviders.length} 个启用</span>
          {status?.discussion && (
            <span className="chip mono-chip">
              讨论室 · {status.discussion.default_rounds} 轮 / {status.discussion.max_seats} 席
            </span>
          )}
          {latencyMs != null && status && <span className="chip mono-chip">{latencyMs} ms</span>}
        </div>
        <div className="mt-6 grid gap-5">
          {/* 阶段进度 */}
          <section className="fade-up" style={{ animationDelay: '60ms' }}>
            <div className="mb-3 flex items-end justify-between px-1">
              <div>
                <div className="mono text-[9.5px] tracking-[0.22em] text-faint">ROADMAP</div>
                <h2 className="mt-1 text-[16px] font-medium text-ink">分阶段交付进度</h2>
              </div>
              <span className="mono text-[10px] text-faint">
                {donePhases} / {PHASES.length} 已完成
              </span>
            </div>
            <div className="flex flex-col gap-2">
              {PHASES.map((p) => {
                const done = p.status === 'done';
                return (
                  <div
                    key={p.code}
                    className="flex items-center gap-4 rounded-2xl border px-4 py-3.5 transition-colors"
                    style={{
                      borderColor: done
                        ? 'color-mix(in srgb, var(--accent) 34%, var(--line))'
                        : 'var(--line)',
                      background: done ? 'var(--panel-strong)' : 'var(--panel)',
                    }}
                  >
                    <div
                      className={`mono w-7 shrink-0 text-[11px] tracking-[0.06em] ${done ? 'grad-text font-semibold' : 'text-faint'}`}
                    >
                      {p.code}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-medium text-ink">
                          {p.name} · {p.title}
                        </span>
                        {done ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                            style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}
                          >
                            <Check size={11} strokeWidth={2.6} />
                            已完成
                          </span>
                        ) : (
                          <span className="mono rounded-full border border-line px-2 py-0.5 text-[9.5px] tracking-[0.06em] text-faint">
                            规划中
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[12px] leading-relaxed text-muted">{p.desc}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 系统信息 */}
          <section className="fade-up" style={{ animationDelay: '120ms' }}>
            <div className="mb-3 px-1">
              <div className="mono text-[9.5px] tracking-[0.22em] text-faint">SYSTEM</div>
              <h2 className="mt-1 text-[16px] font-medium text-ink">本机运行信息</h2>
            </div>
            <div className="glass rounded-2xl p-4">
              {status ? (
                <dl className="flex flex-col gap-3.5">
                  <InfoRow label="版本" value={`v${status.app.version} · ${status.app.phase}`} />
                  <InfoRow
                    label="平台"
                    value={`${status.platform.os} ${status.platform.release} · Python ${status.platform.python}`}
                  />
                  <InfoRow label="数据目录" value={status.paths.data_dir} mono />
                  <InfoRow
                    label="数据库"
                    value={`${status.paths.db} · ${formatBytes(status.database.size_bytes)}`}
                    mono
                  />
                  <InfoRow
                    label="凭据库"
                    value={`${status.credentials?.backend || '未知'} · ${status.credentials?.available ? '可用' : '不可用'}`}
                    mono
                  />
                  <InfoRow label="工作区" value={status.paths.workspace} mono />
                  <InfoRow label="交付物" value={status.paths.artifacts} mono />
                  <div className="flex items-center gap-2 border-t border-line pt-3.5">
                    <ShieldCheck size={13} style={{ color: 'var(--ok)' }} />
                    <span className="text-[11.5px] text-muted">
                      仅监听 {status.security.bind} · 模块就绪 {readyCount} / {status.features.length}
                    </span>
                  </div>
                </dl>
              ) : (
                <div className="flex items-center gap-2 py-2 text-[12px] text-muted">
                  <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                  {loading ? '正在读取本机运行信息…' : '本地服务未连接，暂无运行信息'}
                </div>
              )}
            </div>
          </section>
        </div>
      </details>
    </div>
  );
}

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-[10.5px] tracking-[0.04em] text-faint">{label}</dt>
      <dd
        className={`mt-1 break-all text-[11.5px] leading-relaxed text-muted ${mono ? 'mono' : ''}`}
        title={value}
      >
        {value}
      </dd>
    </div>
  );
}
