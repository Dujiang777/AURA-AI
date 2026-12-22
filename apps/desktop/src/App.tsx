import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { X } from 'lucide-react';
import AgentPanel from './components/AgentPanel';
import FirstRunWizard, { isWizardDone } from './components/FirstRunWizard';
import QuickFinder from './components/QuickFinder';
import Sidebar from './components/Sidebar';
import TopBar, { type AppMode } from './components/TopBar';
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, fetchSystemStatus } from './lib/api';
import { MODULES, NAV_GROUPS, type ViewKey } from './lib/nav';
import type { ConversationSummary, Provider, SystemStatus, TaskInfo, TaskViewState } from './lib/types';
import AgentsView from './views/AgentsView';
import ChatView from './views/ChatView';
import ModelCenterView from './views/ModelCenterView';
import PlannedView from './views/PlannedView';
import RecentView from './views/RecentView';
import SettingsView from './views/SettingsView';
import WorkspaceView from './views/WorkspaceView';

const DebateView = lazy(() => import('./views/DebateView'));
const HistoryView = lazy(() => import('./views/HistoryView'));
const KnowledgeView = lazy(() => import('./views/KnowledgeView'));
const SkillsView = lazy(() => import('./views/SkillsView'));
const TowerView = lazy(() => import('./views/TowerView'));
const McpView = lazy(() => import('./views/McpView'));
const ProjectsView = lazy(() => import('./views/ProjectsView'));
const ToolsView = lazy(() => import('./views/ToolsView'));
const WorkflowsView = lazy(() => import('./views/WorkflowsView'));

type Theme = 'dark' | 'light';
const THEME_KEY = 'aura.theme';
/** 在线时低频心跳；离线时快速重试，后端（sidecar）刚启动的那几秒能自动恢复 */
const POLL_ONLINE_MS = 15_000;
const POLL_OFFLINE_MS = 2_500;

function readTheme(): Theme {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* 存储不可用时回退到浅色 */
  }
  return 'light';
}

function locate(view: ViewKey): { group: string; label: string } {
  for (const g of NAV_GROUPS) {
    const hit = g.items.find((it) => it.key === view);
    if (hit) return { group: g.label, label: hit.label };
  }
  return { group: '工作台', label: '最近对话' };
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [autoTheme, setAutoTheme] = useState(() => localStorage.getItem('aura.autoTheme') === '1');
  function appearance(mode: Theme | 'system') {
    localStorage.setItem('aura.autoTheme', mode === 'system' ? '1' : '0');
    setAutoTheme(mode === 'system');
    if (mode !== 'system') setTheme(mode);
  }
  useEffect(() => {
    if (!autoTheme) return;
    const media = matchMedia('(prefers-color-scheme: dark)');
    const sync = () => setTheme(media.matches ? 'dark' : 'light');
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [autoTheme]);
  const [view, setView] = useState<ViewKey>('recent');
  const [taskEntry, setTaskEntry] = useState(false);
  const [finderOpen, setFinderOpen] = useState(false);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat || event.altKey || event.shiftKey) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (document.querySelector('dialog[open]:not(.finder),[aria-modal="true"],.acct-menu')) return;
        setFinderOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const [collapsed, setCollapsed] = useState(false);
  const [agentTarget, setAgentTarget] = useState<{ key: string } | null>(null);
  // A temporary drawer on smaller windows should never change the user's desktop layout.
  const [narrow] = useState(() => matchMedia('(max-width: 1219px)'));
  const [compact, setCompact] = useState(narrow.matches);
  const [docked, setDocked] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [inspector, setInspector] = useState(false);
  useEffect(() => {
    const adapt = () => {
      setCompact(narrow.matches);
      setDrawerOpen(false);
    };
    narrow.addEventListener('change', adapt);
    return () => narrow.removeEventListener('change', adapt);
  }, [narrow]);

  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  const [providers, setProviders] = useState<Provider[]>([]);
  const [providersLoading, setProvidersLoading] = useState(false);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(false);

  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [chatTitle, setChatTitle] = useState('');
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [creatingChat, setCreatingChat] = useState(false);
  const [taskView, setTaskView] = useState<TaskViewState | null>(null);
  const [creatingTask, setCreatingTask] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [wizardOpen, setWizardOpen] = useState(() => !isWizardDone());

  // 双模式：collab = 智能体协作（保留原有多智能体任务），debate = 多模型讨论。
  // 两套状态各自保留：切换模式只切视图，不清空 activeChatId / taskView / activeDebateId。
  const [mode, setMode] = useState<AppMode>('collab');
  const [lastCollabView, setLastCollabView] = useState<ViewKey>('recent');
  const [activeDebateId, setActiveDebateId] = useState<string | null>(null);

  const mounted = useRef(true);
  const online = Boolean(status) && !error;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // ------------------------------------------------------------------ 本地服务状态

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    const t0 = performance.now();
    try {
      const next = await fetchSystemStatus();
      if (!mounted.current) return;
      setStatus(next);
      setError(null);
      setLatencyMs(Math.max(0, Math.round(performance.now() - t0)));
    } catch (err) {
      if (!mounted.current) return;
      setStatus(null);
      setLatencyMs(null);
      setError(err instanceof Error ? err.message : '未知错误');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
    const timer = window.setInterval(() => void load(false), online ? POLL_ONLINE_MS : POLL_OFFLINE_MS);
    const onFocus = () => void load(false);
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [load, online]);

  // ------------------------------------------------------------------ 模型服务与对话列表

  const loadProviders = useCallback(async () => {
    setProvidersLoading(true);
    try {
      const res = await apiGet<{ providers: Provider[] }>('/api/v1/providers');
      if (mounted.current) setProviders(res.providers);
    } catch {
      /* 离线或后端未就绪时保持现状，状态条会提示 */
    } finally {
      if (mounted.current) setProvidersLoading(false);
    }
  }, []);

  const loadConversations = useCallback(async () => {
    setConversationsLoading(true);
    try {
      const res = await apiGet<{ conversations: ConversationSummary[]; total: number }>(
        '/api/v1/conversations?limit=100',
      );
      if (mounted.current) setConversations(res.conversations);
    } catch {
      /* 同上 */
    } finally {
      if (mounted.current) setConversationsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!online) return;
    void loadProviders();
    void loadConversations();
  }, [online, loadProviders, loadConversations]);

  // 提示条自动消失
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // ------------------------------------------------------------------ 主题

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  // ------------------------------------------------------------------ 对话操作

  const startNewChat = async (prompt?: string) => {
    if (creatingChat) return;
    if (providers.filter((p) => p.enabled).length === 0) {
      setMode('collab');
      setLastCollabView('models');
      setView('models');
      setNotice('还没有可用的模型服务，请先添加并配置 API Key');
      return;
    }
    setCreatingChat(true);
    try {
      const res = await apiPost<{ conversation: ConversationSummary }>('/api/v1/conversations', {}, 20000);
      setPendingPrompt(prompt && prompt.trim() ? prompt.trim() : null);
      setTaskView(null);
      setActiveChatId(res.conversation.id);
      setChatTitle(res.conversation.title);
      setMode('collab');
      setView('recent');
      void loadConversations();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : '创建对话失败，请稍后重试');
    } finally {
      setCreatingChat(false);
    }
  };

  const startNewTask = async (goal: string) => {
    if (creatingTask) return;
    const text = goal.trim();
    if (!text) return;
    if (providers.filter((p) => p.enabled).length === 0) {
      setMode('collab');
      setLastCollabView('models');
      setView('models');
      setNotice('还没有可用的模型服务，请先添加并配置 API Key');
      return;
    }
    setCreatingTask(true);
    try {
      const res = await apiPost<{ task: TaskInfo; conversation: ConversationSummary }>(
        '/api/v1/tasks',
        { goal: text },
        20000,
      );
      setPendingPrompt(null);
      setTaskView(null);
      setActiveChatId(res.conversation.id);
      setChatTitle(res.conversation.title);
      setMode('collab');
      setView('recent');
      void loadConversations();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : '发起任务失败，请稍后重试');
    } finally {
      setCreatingTask(false);
    }
  };

  const openConversation = async (id: string) => {
    const conv = conversations.find((c) => c.id === id);
    if (conv?.mode === 'debate') {
      try {
        const res = await apiGet<{ debates: { id: string }[] }>(
          `/api/v1/debates?conversation_id=${id}`,
          10000,
        );
        if (res.debates.length > 0) {
          setMode('debate');
          setActiveDebateId(res.debates[0].id);
          setView('debate');
          return;
        }
      } catch {
        /* 讨论记录读取失败时回退到普通对话视图 */
      }
    }
    setPendingPrompt(null);
    setTaskView(null);
    setChatTitle('');
    setActiveChatId(id);
    setView('recent');
  };

  const backToRecent = () => {
    setTaskEntry(false);
    setActiveChatId(null);
    setTaskView(null);
    setChatTitle('');
    setPendingPrompt(null);
    void loadConversations();
  };

  const deleteConversation = async (id: string) => {
    try {
      await apiDelete(`/api/v1/conversations/${id}`);
      if (activeChatId === id) {
        setActiveChatId(null);
        setChatTitle('');
      }
      await loadConversations();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : '删除对话失败');
    }
  };

  const togglePin = async (c: ConversationSummary) => {
    try {
      await apiPatch(`/api/v1/conversations/${c.id}`, { pinned: !c.pinned });
      await loadConversations();
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : '操作失败');
    }
  };

  const goChatFromModels = () => {
    setMode('collab');
    setLastCollabView('recent');
    setView('recent');
    if (!activeChatId) void startNewChat();
  };

  /** 顶部模式切换：只切换工作视图，双方各自的对话 / 任务 / 讨论状态都保留 */
  const changeMode = (next: AppMode) => {
    if (next === mode) return;
    if (next === 'debate') {
      if (view !== 'debate') setLastCollabView(view);
      setMode('debate');
      setView('debate');
      return;
    }
    setMode('collab');
    setView(lastCollabView === 'debate' ? 'recent' : lastCollabView);
  };

  const navigate = (v: ViewKey, startTask = false) => {
    setTaskEntry(startTask);
    setAgentTarget(null);
    if (v === 'debate') {
      if (view !== 'debate') setLastCollabView(view);
      setMode('debate');
      setView('debate');
      return;
    }
    if (mode === 'debate') setMode('collab');
    // 点「最近对话」始终回到会话列表；进入其他模块时保留当前会话，回来可继续
    if (v === 'recent') {
      setActiveChatId(null);
      setTaskView(null);
      setChatTitle('');
      setPendingPrompt(null);
      void loadConversations();
    }
    setLastCollabView(v);
    setView(v);
  };

  const openModels = () => {
    setMode('collab');
    setLastCollabView('models');
    setView('models');
  };

  // ------------------------------------------------------------------ 渲染

  const { group, label } = useMemo(() => locate(view), [view]);
  const moduleInfo = MODULES[view];
  const inChat = view === 'recent' && Boolean(activeChatId);
  const inDebate = view === 'debate';
  const panelOpen = compact ? drawerOpen : inChat ? docked : inspector;
  const setPanelOpen = compact ? setDrawerOpen : inChat ? setDocked : setInspector;
  const quest = inDebate
    ? activeDebateId
      ? '多模型讨论'
      : '讨论大厅'
    : inChat && taskView?.task
      ? `任务 · ${taskView.task.goal}`
      : undefined;

  // Keep the chat stream mounted when the user opens the tower to inspect it.
  const trackedChat = activeChatId && (view === 'recent' || view === 'tower' || view === 'skills') ? (
      <ChatView
        key={activeChatId}
        conversationId={activeChatId}
        providers={providers}
        pendingPrompt={pendingPrompt}
        onPendingConsumed={() => setPendingPrompt(null)}
        onBack={backToRecent}
        onOpenModels={openModels}
        onConversationsChanged={() => void loadConversations()}
        onTitleChange={(t) => setChatTitle(t)}
        onTaskView={setTaskView}
      />
  ) : null;
  let content: ReactNode;
  if (view === 'skills') {
    content = <SkillsView providers={providers} navigate={navigate} />;
  } else if (view === 'tower') {
    content = <TowerView onNavigate={navigate} openConversation={openConversation} />;
  } else if (view === 'recent') {
    content = activeChatId ? null : (
      <RecentView
        taskEntry={taskEntry}
        status={status}
        loading={loading}
        error={error}
        latencyMs={latencyMs}
        providers={providers}
        conversations={conversations}
        conversationsLoading={conversationsLoading}
        creating={creatingChat}
        creatingTask={creatingTask}
        onRetry={() => void load(true)}
        onNewChat={(prompt) => startNewChat(prompt)}
        onNewTask={(goal) => startNewTask(goal)}
        onOpenConversation={openConversation}
        onDeleteConversation={(id) => deleteConversation(id)}
        onTogglePin={togglePin}
        onOpenModels={openModels}
        onRefreshConversations={() => void loadConversations()}
      />
    );
  } else if (view === 'models') {
    content = (
      <ModelCenterView
        providers={providers}
        loading={providersLoading}
        error={null}
        credentials={status?.credentials ?? null}
        onChanged={async () => {
          await loadProviders();
          await loadConversations();
        }}
        onBack={() => setView('recent')}
        onOpenChat={goChatFromModels}
      />
    );
  } else if (view === 'debate') {
    content = (
      <DebateView
        providers={providers}
        limits={status?.debate ?? null}
        activeSessionId={activeDebateId}
        onActiveSessionChange={setActiveDebateId}
        onOpenModels={openModels}
        onConversationsChanged={() => void loadConversations()}
      />
    );
  } else if (view === 'agents') {
    content = <AgentsView target={agentTarget} onBack={() => setView('recent')} />;
  } else if (view === 'settings') {
    content = (
      <SettingsView status={status} loading={loading} latencyMs={latencyMs} onRefresh={() => void load(true)} onBack={() => setView('recent')} onGoModels={() => setView('models')} />
    );
  } else if (view === 'tools') {
    content = <ToolsView onBack={() => setView('recent')} />;
  } else if (view === 'mcp') {
    content = <McpView onBack={() => setView('recent')} onOpenTools={() => setView('tools')} />;
  } else if (view === 'workspace') {
    content = <WorkspaceView onBack={() => setView('recent')} />;
  } else if (view === 'projects') {
    content = <ProjectsView onBack={() => setView('recent')} />;
  } else if (view === 'knowledge') {
    content = <KnowledgeView onBack={() => setView('recent')} />;
  } else if (view === 'history') {
    content = <HistoryView onBack={() => setView('recent')} onNewTask={() => navigate('recent', true)} />;
  } else if (view === 'workflows') {
    content = <WorkflowsView onBack={() => setView('recent')} />;
  } else if (moduleInfo) {
    content = <PlannedView module={moduleInfo} onBack={() => setView('recent')} />;
  } else {
    content = (
      <RecentView
        status={status}
        loading={loading}
        error={error}
        latencyMs={latencyMs}
        providers={providers}
        conversations={conversations}
        conversationsLoading={conversationsLoading}
        creating={creatingChat}
        creatingTask={creatingTask}
        onRetry={() => void load(true)}
        onNewChat={(prompt) => startNewChat(prompt)}
        onNewTask={(goal) => startNewTask(goal)}
        onOpenConversation={openConversation}
        onDeleteConversation={(id) => deleteConversation(id)}
        onTogglePin={togglePin}
        onOpenModels={openModels}
        onRefreshConversations={() => void loadConversations()}
      />
    );
  }

  return (
    <div
      className="aura-shell relative flex h-full w-full overflow-hidden"
      data-view={inChat ? 'chat' : view}
    >
      <Sidebar
        appearance={autoTheme ? 'system' : theme}
        onAppearance={appearance}
        view={view}
        collapsed={collapsed}
        online={online}
        loading={loading}
        creating={creatingChat}
        version={status?.app.version}
        onNavigate={navigate}
        onNewChat={() => void startNewChat()}
        onToggle={() => setCollapsed((c) => !c)}
      />

      <div className="workspace-shell relative z-10 flex min-w-0 flex-1 flex-col">
        <TopBar
          title={inChat && chatTitle ? chatTitle : label}
          group={group}
          mode={mode}
          quest={quest}
          online={online}
          loading={loading}
          port={status?.security.port ?? null}
          theme={theme}
          panelOpen={!inDebate && panelOpen}
          onFind={() => setFinderOpen(true)}
          onModeChange={changeMode}
          onToggleTheme={() => appearance(theme === 'dark' ? 'light' : 'dark')}
          onTogglePanel={() => setPanelOpen((o) => !o)}
          onRefresh={() => void load(true)}
        />
        <main key={trackedChat ? 'monitored-chat' : view} className={`min-h-0 flex-1 ${inChat ? 'overflow-hidden' : 'overflow-y-auto'}`}>
          {trackedChat && <div style={{display:inChat?'contents':'none'}}>{trackedChat}</div>}
          <Suspense
            fallback={
              <div role="status" className="module-loading">
                正在打开{label}…
              </div>
            }
          >
            {content}
          </Suspense>
        </main>
      </div>

      {!inDebate && (
        <AgentPanel
          open={panelOpen}
          compact={compact}
          onTeam={(key) => {
            setAgentTarget(key ? { key } : null);
            setInspector(false);
            setDrawerOpen(false);
            setView('agents');
          }}
          onClose={() => setPanelOpen(false)}
          taskView={view === 'recent' && activeChatId ? taskView : null}
          discussion={status?.discussion ?? null}
        />
      )}

      {finderOpen && (
        <QuickFinder
          conversations={conversations}
          onNavigate={navigate}
          onClose={() => setFinderOpen(false)}
          onConversation={(id) => {
            setMode('collab');
            setLastCollabView('recent');
            void openConversation(id);
          }}
        />
      )}
      {notice && (
        <div className="toast fade-up" role="status">
          <span>{notice}</span>
          <button
            type="button"
            className="icon-btn h-6 w-6"
            onClick={() => setNotice(null)}
            aria-label="关闭提示"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {wizardOpen && (
        <FirstRunWizard
          onClose={() => setWizardOpen(false)}
          onGoModels={() => {
            setWizardOpen(false);
            setView('models');
          }}
        />
      )}
    </div>
  );
}
