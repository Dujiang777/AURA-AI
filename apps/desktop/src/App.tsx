import { ThemeContext, ThemeMotion, useWorkspaceTheme } from './components/Themes';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import ModuleBoundary, { loadView } from './components/ModuleBoundary';
import { forgetDraft, prepareStudio, prepareTask } from './lib/useDraft';
import type { Visit } from './lib/studio';
import { useNavigation } from './lib/useNavigation';
import { itemStamp, useTaskPanel, type PanelItem } from './lib/useTaskPanel';
import type { Resource } from './lib/useLocalSearch';
import { X } from 'lucide-react';
import AgentPanel from './components/AgentPanel';
import FirstRunWizard, { isWizardDone } from './components/FirstRunWizard';
import QuickFinder from './components/QuickFinder';
import Sidebar, { pinKey, readPins } from './components/Sidebar';
import TopBar, { type AppMode } from './components/TopBar';
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, fetchSystemStatus } from './lib/api';
import { MODULES, NAV_GROUPS, workspaceShortcuts, type ViewKey } from './lib/nav';
import type { ConversationSummary, ModelOption, Provider, SystemStatus, TaskInfo, TaskViewState } from './lib/types';
import PlannedView from './views/PlannedView';
import RecentView from './views/RecentView';

const AgentsView = loadView(() => import('./views/AgentsView'));
const ChatView = loadView(() => import('./views/ChatView'));
const SettingsView = loadView(() => import('./views/SettingsView'));
const WorkspaceView = loadView(() => import('./views/WorkspaceView'));
const DebateView = loadView(() => import('./views/DebateView'));
const StudioView = loadView(() => import('./views/StudioView'));
const ReadingView = loadView(() => import('./views/ReadingView'));
const ModelCenterView = loadView(() => import('./views/ModelCenterView'));
const HistoryView = loadView(() => import('./views/HistoryView'));
const KnowledgeView = loadView(() => import('./views/KnowledgeView'));
const SkillsView = loadView(() => import('./views/SkillsView'));
const TowerView = loadView(() => import('./views/TowerView'));
const McpView = loadView(() => import('./views/McpView'));
const ProjectsView = loadView(() => import('./views/ProjectsView'));
const ToolsView = loadView(() => import('./views/ToolsView'));
const WorkflowsView = loadView(() => import('./views/WorkflowsView'));

/** 在线时低频心跳；离线时快速重试，后端（sidecar）刚启动的那几秒能自动恢复 */
const POLL_ONLINE_MS = 15_000;
const POLL_OFFLINE_MS = 2_500;

function locate(view: ViewKey): { group: string; label: string } {
  for (const g of NAV_GROUPS) {
    const hit = g.items.find((it) => it.key === view);
    if (hit) return { group: g.label, label: hit.label };
  }
  return { group: '工作台', label: '最近对话' };
}

export default function App() {
  const preferences = useWorkspaceTheme();
  const { theme, scene, appearance } = preferences;
  const [workspaceSession, setWorkspaceSession] = useState(0);
  const [view, setView] = useState<ViewKey>('recent');
  const [pins, setPins] = useState(readPins);
  function savePins(next: ViewKey[]) {
    setPins(next);
    try { localStorage.setItem(pinKey, JSON.stringify(next)); } catch { /* Session only. */ }
  }
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === pinKey) setPins(readPins());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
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
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('aura.sidebar') === 'compact');
  const [focusMode, setFocusMode] = useState(false);
  const [resource, setResource] = useState<Resource | null>(null);
  const [showChat, setShowChat] = useState(false);
  const toggleSidebar = () => {
    if (focusMode) { setFocusMode(false); return; }
    localStorage.setItem('aura.sidebar', collapsed ? 'expanded' : 'compact');
    setCollapsed(!collapsed);
  };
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
  const [conversationTotal, setConversationTotal] = useState(0);
  const [conversationsLoading, setConversationsLoading] = useState(false);

  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [chatTitle, setChatTitle] = useState('');
  const [messageSearch, setMessageSearch] = useState<{ text: string; target?: string } | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [creatingChat, setCreatingChat] = useState(false);
  const [taskView, setTaskView] = useState<TaskViewState | null>(null);
  const watch = taskView?.task.id ?? '';
  const feed = useTaskPanel(watch);
  const watched = feed.items.find(item => item.kind === 'task' && item.id === watch);
  const [approvalTask, setApprovalTask] = useState('');
  const [workflowRun, setWorkflowRun] = useState('');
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

  const [conversationError, setConversationError] = useState(false);
  const conversationRequest = useRef(0);
  const loadConversations = useCallback(async () => {
    const serial = ++conversationRequest.current;
    setConversationsLoading(true);
    try {
      const res = await apiGet<{ conversations: ConversationSummary[]; total: number }>(
        '/api/v1/conversations?limit=100',
      );
      if (mounted.current && conversationRequest.current === serial) {
        setConversations(res.conversations);
        setConversationTotal(res.total);
        setConversationError(false);
      }
    } catch {
      if (mounted.current && conversationRequest.current === serial) setConversationError(true);
    } finally {
      if (mounted.current && conversationRequest.current === serial) setConversationsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!online) return;
    void loadProviders();
    void loadConversations();
  }, [online, loadProviders, loadConversations]);

  useEffect(() => {
    const reset = () => {
      setFinderOpen(false);
      setChatTitle('');
      setPendingPrompt(null);
      setShowChat(false);
      setConversationError(false);
      setWorkspaceSession(s => s + 1);
      setConversations([]);
      setTaskView(null);
      setApprovalTask('');
      setWorkflowRun('');
      setDrawerOpen(false);
      setConversationTotal(0);
      setActiveChatId(null);
      setMessageSearch(null);
      navigation.reset();
      setActiveDebateId(null);
      setResource(null);
      void loadConversations();
    };
    window.addEventListener('aura-session-change', reset);
    return () => window.removeEventListener('aura-session-change', reset);
  }, [loadConversations]);

  // 提示条自动消失
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // ------------------------------------------------------------------ 对话操作

  const startNewChat = async (prompt?: string, option?: ModelOption) => {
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
      const res = await apiPost<{ conversation: ConversationSummary }>('/api/v1/conversations',
        option ? { provider_id: option.providerId, model: option.model, route_lock:option.routeLock } : {}, 20000);
      if (prompt) forgetDraft('home');
      forgetDraft('home-model');
      setPendingPrompt(prompt && prompt.trim() ? prompt.trim() : null);
      setTaskView(null);
      setMessageSearch(null);
      setShowChat(true);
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
      forgetDraft('home');
      setPendingPrompt(null);
      setTaskView(null);
      setMessageSearch(null);
      setShowChat(true);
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

  const openConversation = async (id: string, summary?: ConversationSummary, query = '', target?: string) => {
    const conv = summary ?? conversations.find((c) => c.id === id);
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
    setMode('collab');
    setLastCollabView('recent');
    setShowChat(true);
    const needle = query.trim();
    setMessageSearch(target ? { text: '', target } : needle && summary?.last_message_preview?.toLowerCase().includes(needle.toLowerCase())
      ? { text: needle } : null);
    if (activeChatId !== id) {
      setPendingPrompt(null);
      setTaskView(null);
      setChatTitle(conv?.title || '');
      setActiveChatId(id);
    }
    setView('recent');
  };

  const backToRecent = () => {
    setTaskEntry(false);
    setShowChat(false);
    void loadConversations();
  };

  const onDeleted = () => {
    if (activeChatId) {
      forgetDraft('chat:' + activeChatId);
      navigation.forgetChat(activeChatId);
    }
    setActiveChatId(null);
    setChatTitle('');
    backToRecent();
  };

  const deleteConversation = async (id: string) => {
    try {
      await apiDelete(`/api/v1/conversations/${id}`);
      forgetDraft('chat:' + id);
      navigation.forgetChat(id);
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
    else setShowChat(true);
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

  const navigate = (v: ViewKey, startTask = false, target?: Resource) => {
    setApprovalTask('');
    setWorkflowRun('');
    setResource(target ?? null);
    setDrawerOpen(false);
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
      setShowChat(false);
      void loadConversations();
    }
    setLastCollabView(v);
    setView(v);
  };

  const visitStudio:Visit = ({id,kind,staff}) => {
    if (kind === 'debate') {
      setActiveDebateId(id);
      navigate('debate');
      return;
    }
    prepareStudio(kind,id,staff);
    navigate(kind === 'arena' ? 'arena' : 'employees');
  };
  const handoff = (text:string) => {
    if (!prepareTask(text)) return;
    navigate('recent', true);
    setNotice(text.length>4000 ? '已截取前 4000 字，请核对任务草稿后再发起' : '已填入任务草稿，请核对后发起。执行前仍需审批。');
  };

  const openModels = () => {
    setMode('collab');
    setLastCollabView('models');
    setView('models');
  };

  // ------------------------------------------------------------------ 渲染

  const { group, label } = useMemo(() => locate(view), [view]);
  const moduleInfo = MODULES[view];
  const inChat = view === 'recent' && showChat && Boolean(activeChatId);
  const inDebate = view === 'debate';
  const useDrawer = compact || inDebate;
  const panelOpen = !focusMode && (useDrawer ? drawerOpen : inChat ? docked : inspector);
  const currentResource = resource?.view === view ? resource : undefined;
  const navigation = useNavigation({
    view,
    chat: inChat ? activeChatId! : undefined,
    debate: inDebate && activeDebateId ? activeDebateId : undefined,
    resource: currentResource?.id,
  }, (place) => {
    if (place.chat) { void openConversation(place.chat); return; }
    if (place.view === 'debate') setActiveDebateId(place.debate ?? null);
    navigate(place.view, false, place.resource
      ? { view: place.view as Resource['view'], id: place.resource, name: '' }
      : undefined);
  });
  const main = useRef<HTMLElement>(null);
  useLayoutEffect(() => { main.current?.scrollTo(0, 0); }, [view, inChat, activeDebateId, currentResource?.id]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing ||
          document.querySelector('dialog[open],[aria-modal="true"],.acct-menu')) return;
      if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
        if (/^Digit[1-4]$/.test(e.code)) {
          if (e.target instanceof HTMLElement &&
            (e.target.isContentEditable || e.target.closest('input, textarea, select, [role="textbox"]'))) return;
          e.preventDefault();
          navigate(workspaceShortcuts(pins)[Number(e.code.slice(-1)) - 1]);
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          (e.key === 'ArrowLeft' ? navigation.back : navigation.forward)?.();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.code === 'Backslash') {
        e.preventDefault();
        toggleSidebar();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyF') {
        e.preventDefault();
        setFocusMode((value) => !value);
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });
  const setPanelOpen = useDrawer ? setDrawerOpen : inChat ? setDocked : setInspector;
  const showHistory = (id?: string) => {
    setInspector(false);
    navigate('history', false, id ? {view:'history',id,name:''} : undefined);
  };
  const showTask = (item: PanelItem) => {
    setInspector(false);
    setDrawerOpen(false);
    if (item.kind === 'debate') {
      setActiveDebateId(item.id);
      navigate('debate');
    } else if (item.kind === 'workflow' && item.workflow_id) {
      navigate('workflows',false,{view:'workflows',id:item.workflow_id,name:''});
      setWorkflowRun(item.id);
    } else if (item.conversation_id) {
      void openConversation(item.conversation_id);
      if (compact) setDrawerOpen(true);
      else setDocked(true);
    } else showHistory(item.id);
  };
  useEffect(() => {
    if (!watch || (feed.connection !== 'revoked' &&
      (feed.connection !== 'live' || feed.watch !== watch || watched))) return;
    setTaskView(null);
    setActiveChatId(null);
    setShowChat(false);
    setDrawerOpen(false);
    setNotice('任务已移除或当前账户无权查看');
    void loadConversations();
  }, [watch, feed.watch, feed.connection, watched, loadConversations]);
  const quest = inDebate
    ? activeDebateId
      ? '多模型讨论'
      : '讨论大厅'
    : inChat && taskView?.task
      ? `任务 · ${taskView.task.goal}`
      : undefined;

  // Keep the active stream alive while browsing other modules or the conversation list.
  const trackedChat = activeChatId ? (
      <ChatView
        key={activeChatId}
        conversationId={activeChatId}
        visible={inChat}
        messageSearch={messageSearch}
        onVisit={(id, target) => { void loadConversations(); void openConversation(id, undefined, '', target); }}
        onDeleted={onDeleted}
        providers={providers}
        pendingPrompt={pendingPrompt}
        onPendingConsumed={() => setPendingPrompt(null)}
        onBack={backToRecent}
        onOpenModels={openModels}
        onConversationsChanged={() => void loadConversations()}
        onTitleChange={(t) => setChatTitle(t)}
        onTaskView={setTaskView}
        taskStamp={feed.generation+'-'+itemStamp(watched)}
        onShowTask={() => {setFocusMode(false);setPanelOpen(true);}}
      />
  ) : null;
  let content: ReactNode;
  if (view === 'reading') {
    content = <ReadingView back={() => navigate('recent')} open={(id, source, debate) => {
      if (debate) { setActiveDebateId(source); navigate('debate'); }
      else void openConversation(id, undefined, '', source);
    }} />;
  } else if (view === 'skills') {
    content = <SkillsView providers={providers} navigate={navigate} />;
  } else if (view === 'tower') {
    content = <TowerView onNavigate={navigate} openConversation={openConversation} />;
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
  } else if (view === 'employees'||view === 'arena') {
    content = <StudioView key={view} employee={view==='employees'} providers={providers} manage={openModels} handoff={handoff} visit={visitStudio}/>;
  } else if (view === 'debate') {
    content = (
      <DebateView
        visit={visitStudio}
        arena={()=>navigate('arena')}
        handoff={handoff}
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
    content = <ToolsView key={approvalTask} approvalTask={approvalTask} onBack={() => setView('recent')} />;
  } else if (view === 'mcp') {
    content = <McpView onBack={() => setView('recent')} onOpenTools={() => setView('tools')} />;
  } else if (view === 'workspace') {
    content = <WorkspaceView onBack={() => setView('recent')} />;
  } else if (view === 'projects') {
    content = <ProjectsView key={currentResource?.id} initialId={currentResource?.id} onBack={() => setView('recent')} />;
  } else if (view === 'knowledge') {
    content = <KnowledgeView onBack={() => setView('recent')} />;
  } else if (view === 'history') {
    content = <HistoryView key={currentResource?.id} initialId={currentResource?.id} onBack={() => setView('recent')}
      feed={feed} onViewTask={showTask} onNewTask={() => navigate('recent', true)} />;
  } else if (view === 'workflows') {
    content = <WorkflowsView key={workflowRun || currentResource?.id} initialRun={workflowRun} initialId={currentResource?.id} onBack={() => setView('recent')} />;
  } else if (inChat) {
    content = null;
  } else if (moduleInfo) {
    content = <PlannedView module={moduleInfo} onBack={() => setView('recent')} />;
  } else {
    content = (
      <RecentView pins={pins} setPins={savePins} navigate={navigate} taskEntry={taskEntry} scene={scene} feed={feed} onOpenTask={showTask}
        onHistory={() => showHistory()} conversationError={conversationError}
        status={status}
        loading={loading}
        error={error}
        latencyMs={latencyMs}
        providers={providers}
        conversations={conversations}
        total={conversationTotal}
        resume={activeChatId ? { id: activeChatId, title: chatTitle } : null}
        conversationsLoading={conversationsLoading}
        creating={creatingChat}
        creatingTask={creatingTask}
        onRetry={() => void load(true)}
        onNewChat={startNewChat}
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
    <ThemeContext.Provider value={preferences}>
    <div
      className="aura-shell relative flex h-full w-full overflow-hidden"
      data-scene={scene}
      data-focus={focusMode || undefined}
      data-view={inChat ? 'chat' : view}
    >
      <Sidebar pins={pins} setPins={savePins}
        appearance={preferences.mode}
        onAppearance={appearance}
        view={view}
        collapsed={collapsed || focusMode}
        online={online}
        loading={loading}
        creating={creatingChat}
        version={status?.app.version}
        onNavigate={navigate}
        onNewChat={() => void startNewChat()}
        onToggle={toggleSidebar}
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
          panelOpen={panelOpen}
          taskCounts={{
            open:feed.connection==='live' ? feed.items.filter(t => t.bucket!=='recent').length : 0,
            waiting:feed.connection==='live' ? feed.items.filter(t => t.bucket==='waiting').length : 0,
          }}
          onFind={() => setFinderOpen(true)}
          onPrevious={navigation.back}
          onNext={navigation.forward}
          focusMode={focusMode}
          onFocusMode={() => setFocusMode((v) => !v)}
          onModeChange={changeMode}
          onToggleTheme={() => appearance(theme === 'dark' ? 'light' : 'dark')}
          onTogglePanel={() => { setFocusMode(false); setPanelOpen(!panelOpen); }}
          onRefresh={() => {feed.refresh();void load(true);}}
        />
        <main ref={main} className={`min-h-0 flex-1 ${inChat ? 'overflow-hidden' : 'overflow-y-auto'}`}>
          {view !== 'recent' && !inChat && <ThemeMotion section={view} />}
          {trackedChat && <div style={{display:inChat?'contents':'none'}}>
            <ModuleBoundary key={activeChatId} label="当前对话" onHome={backToRecent}>
              {trackedChat}
            </ModuleBoundary>
          </div>}
          <ModuleBoundary key={workspaceSession + ':' + view + ':' + inChat} label={label}
            onHome={() => { setShowChat(false); navigate('recent'); }}>
            {content}
          </ModuleBoundary>
        </main>
      </div>

      <AgentPanel
          feed={feed}
          onHistory={showHistory}
          onOpen={showTask}
          onTools={id => {setInspector(false);navigate('tools');setApprovalTask(id);}}
          open={panelOpen}
          compact={useDrawer}
          onTeam={(key) => {
            setInspector(false);
            setDrawerOpen(false);
            navigate('agents');
            setAgentTarget(key ? { key } : null);
          }}
          onClose={() => setPanelOpen(false)}
          taskView={inChat ? taskView : null}
          discussion={status?.discussion ?? null}
        />

      {finderOpen && (
        <QuickFinder
          conversations={conversations}
          onNavigate={navigate}
          onClose={() => setFinderOpen(false)}
          onConversation={(c, query) => void openConversation(c.id, c, query)}
          onResource={(target) => navigate(target.view, false, target)}
          onTask={() => navigate('recent', true)}
          onFocusMode={() => setFocusMode((v) => !v)}
          focusMode={focusMode}
          onTheme={() => appearance(theme === 'dark' ? 'light' : 'dark')}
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
    </ThemeContext.Provider>
  );
}
