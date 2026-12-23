import { useDraft } from '../lib/useDraft';
import { ExcerptButton, useSaved } from '../components/ExcerptButton';
import { BranchDialog, ChatIndex, exportChat } from '../components/ChatTools';
import PromptLibrary from '../components/PromptLibrary';
import { ProviderMark } from '../components/ModuleArt';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  CodeXml, ListChecks, GitCompare, PanelsTopLeft, Route, Database,
  ArrowLeft, ArrowDown, Download, GitBranch, ListOrdered, Quote,
  CornerDownLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  FileText,
  FolderOpen,
  Paperclip,
  Pencil,
  RefreshCw,
  Search,
  Send,
  Square,
  Trash2,
  TriangleAlert,
  Users,
  X,
} from 'lucide-react';
import { AuraSymbol } from '../components/AuraSymbol';
import { LogoMark } from '../components/Logo';
import Markdown from '../components/Markdown';
import {
  ApiError,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  browseWorkspace,
  extractFileText,
  patchConversation,
  streamChat,
  streamTaskEvents,
} from '../lib/api';
import { agentShortName } from '../lib/nav';
import { describeTaskEvent, emptyProgress } from '../lib/task';
import {
  ACTIVE_TASK_STATUSES,
  ROUND_LABELS,
  TASK_STATUS_LABELS,
  buildModelOptions,
  type ApprovalInfo,
  type AttachmentInfo,
  type ChatMessage,
  type ConversationSummary,
  type Provider,
  type SupervisorDecision,
  type TaskInfo,
  type TaskLogEntry,
  type TaskProgress,
  type TaskViewState,
  type WorkspaceBrowse,
} from '../lib/types';

interface Props {
  conversationId: string;
  visible: boolean;
  messageSearch: { text: string; target?: string } | null;
  onVisit: (id: string, target?: string) => void;
  onDeleted: () => void;
  providers: Provider[];
  pendingPrompt: string | null;
  onPendingConsumed: () => void;
  onBack: () => void;
  onOpenModels: () => void;
  onConversationsChanged: () => void;
  onTitleChange: (title: string) => void;
  onTaskView?: (view: TaskViewState | null) => void;
}

interface ConvDetail {
  origin?: { id: string; title: string; message: string } | null;
  conversation: ConversationSummary;
  messages: ChatMessage[];
  task?: TaskInfo | null;
  approval?: ApprovalInfo | null;
}

interface ErrorCard {
  message: string;
  code?: string;
}

const SUGGESTIONS = [
  [CodeXml, '用三句话解释事件溯源，并给一个 Python 示例'],
  [ListChecks, '帮我把「给团队做一个每周进度看板」拆成可执行的任务清单'],
  [GitCompare, '比较 SQLite 与 PostgreSQL 在本地桌面应用中的取舍'],
] as const;

const TASK_SUGGESTIONS = [
  [PanelsTopLeft, '为一个本地优先的团队知识库桌面应用做完整落地方案：覆盖技术选型、数据迁移、权限与安全、成本估算与验收标准'],
  [Route, '评估把现有 Flask 服务迁移到 FastAPI 的风险与迁移步骤，并给出回滚方案'],
  [Database, '为一个个人记账应用设计数据模型、隐私边界与三个阶段的上线计划'],
] as const;

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

export default function ChatView({
  conversationId,
  visible,
  messageSearch,
  onVisit,
  onDeleted,
  providers,
  pendingPrompt,
  onPendingConsumed,
  onBack,
  onOpenModels,
  onConversationsChanged,
  onTitleChange,
  onTaskView,
}: Props) {
  const [conv, setConv] = useState<ConversationSummary | null>(null);
  const saved = useSaved(conversationId, visible);
  const [origin, setOrigin] = useState<ConvDetail['origin']>();
  const [branch, setBranch] = useState<ChatMessage>();
  const [directory, setDirectory] = useState(false);
  const [jump, setJump] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [input, setInput] = useDraft('chat:' + conversationId);
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [errorCard, setErrorCard] = useState<ErrorCard | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // 阶段三：任务 / 讨论室状态（由 GET /conversations/{id} 初始化，由任务事件流增量驱动）
  const [task, setTask] = useState<TaskInfo | null>(null);
  const [approval, setApproval] = useState<ApprovalInfo | null>(null);
  const [decision, setDecision] = useState<SupervisorDecision | null>(null);
  const [progress, setProgress] = useState<TaskProgress>(emptyProgress);
  const [log, setLog] = useState<TaskLogEntry[]>([]);
  const [deciding, setDeciding] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [mode, setMode] = useState<'chat' | 'task'>('chat');
  const [streamGen, setStreamGen] = useState(0);

  const [modelOpen, setModelOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);

  // 阶段七（反馈修复）：真实附件 + 会话级工作区选择
  const [attachments, setAttachments] = useState<AttachmentInfo[]>([]);
  const [attBusy, setAttBusy] = useState(false);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const [wsOpen, setWsOpen] = useState(false);
  const [wsData, setWsData] = useState<WorkspaceBrowse | null>(null);
  const [wsLoading, setWsLoading] = useState(false);
  const [wsManual, setWsManual] = useState('');
  const [wsError, setWsError] = useState('');
  const wsMenuRef = useRef<HTMLDivElement>(null);
  const sendRef = useRef<(text: string, opts?: { ready?: boolean }) => void>(() => {});
  const autoSentRef = useRef(false);
  const lastSeqRef = useRef(0);
  const onTaskViewRef = useRef(onTaskView);
  onTaskViewRef.current = onTaskView;
  const titleChangeRef = useRef(onTitleChange);
  titleChangeRef.current = onTitleChange;
  const conversationsChangedRef = useRef(onConversationsChanged);
  conversationsChangedRef.current = onConversationsChanged;

  // ------------------------------------------------------------------ 加载会话

  const reloadConversation = useCallback(
    async (syncTitle = true) => {
      try {
        const data = await apiGet<ConvDetail>(`/api/v1/conversations/${conversationId}`);
        setConv(data.conversation);
        setMessages(data.messages);
        setOrigin(data.origin);
        if (syncTitle) titleChangeRef.current(data.conversation.title);
        return data;
      } catch {
        return null;
      }
    },
    [conversationId],
  );

  useEffect(() => {
    let alive = true;
    autoSentRef.current = false;
    setLoading(true);
    setLoadError(null);
    setConv(null);
    setMessages([]);
    setStreaming(false);
    setStreamText('');
    setErrorCard(null);
    setActionError(null);
    setModelOpen(false);
    setSearchOpen(false);
    setSearchQuery('');
    setEditingTitle(false);
    setConfirmDelete(false);
    setTask(null);
    setApproval(null);
    setDecision(null);
    setProgress(emptyProgress());
    setLog([]);
    setDeciding(false);
    setCreatingTask(false);
    setMode('chat');
    setStreamGen(0);
    lastSeqRef.current = 0;
    stickRef.current = true;

    apiGet<ConvDetail>(`/api/v1/conversations/${conversationId}`)
      .then((data) => {
        if (!alive) return;
        setConv(data.conversation);
        setMessages(data.messages);
        setOrigin(data.origin);
        setTask(data.task ?? null);
        setApproval(data.approval ?? null);
        if (data.conversation.mode === 'task' || data.task) setMode('task');
        onTitleChange(data.conversation.title);
        setLoading(false);
        if (pendingPrompt && data.messages.length === 0 && !autoSentRef.current) {
          autoSentRef.current = true;
          onPendingConsumed();
          // 此刻 setConv 尚未触发重渲染，sendRef 仍指向 conv 为空时的闭包 —— 显式标记「会话已就绪」
          sendRef.current(pendingPrompt, { ready: true });
        }
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError(err instanceof ApiError ? err.message : '加载对话失败');
        setLoading(false);
      });

    return () => {
      alive = false;
      abortRef.current?.abort();
    };
    // pendingPrompt 只在进入会话时消费一次，故不放入依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  useEffect(() => {
    setDirectory(false);
    setSearchQuery(messageSearch?.text || '');
    setSearchOpen(!!messageSearch?.text);
  }, [messageSearch]);

  // ------------------------------------------------------------------ 阶段三：订阅任务事件流（带 seq 续传，重放 + 实时追加）

  const taskId = task?.id ?? null;

  // 切换任务时重置派生状态；重新订阅（如「重新讨论」后）不清空，按 seq 续传
  useEffect(() => {
    lastSeqRef.current = 0;
    setDecision(null);
    setProgress(emptyProgress());
    setLog([]);
  }, [taskId]);

  useEffect(() => {
    if (!taskId) return;
    const controller = new AbortController();
    let disposed = false;

    const refreshTask = async () => {
      try {
        const res = await apiGet<{ task: TaskInfo; approval: ApprovalInfo | null }>(`/api/v1/tasks/${taskId}`);
        if (disposed) return;
        setTask(res.task);
        setApproval(res.approval ?? null);
      } catch {
        /* 事件流已带状态变更，拉取失败不打断页面 */
      }
    };
    const refreshMessages = () => {
      if (!disposed) void reloadConversation(false);
    };

    void (async () => {
      try {
        await streamTaskEvents(
          taskId,
          lastSeqRef.current,
          (ev) => {
            if (disposed || ev.seq <= lastSeqRef.current) return;
            lastSeqRef.current = ev.seq;
            const p = (ev.payload || {}) as Record<string, any>;
            const line = describeTaskEvent(ev);
            if (line) {
              setLog((prev) => [...prev.slice(-119), { seq: ev.seq, type: ev.type, text: line, created_at: ev.created_at || Date.now() }]);
            }
            switch (ev.type) {
              case 'analysis.started':
                setTask((t) => (t ? { ...t, status: 'analyzing' } : t));
                break;
              case 'supervisor.decision':
                setDecision({
                  complexity: p.complexity,
                  reason: p.reason || '',
                  focus: p.focus || '',
                  seats: Array.isArray(p.seats) ? p.seats : [],
                  rounds: Number(p.rounds) || 0,
                  provider_name: p.provider_name,
                  model: p.model,
                });
                setTask((t) => (t ? { ...t, complexity: p.complexity } : t));
                setProgress((pr) => ({ ...pr, seats: Array.isArray(p.seats) ? p.seats : pr.seats }));
                break;
              case 'usage.updated':
                setTask((t) =>
                  t
                    ? {
                        ...t,
                        cost: {
                          ...t.cost,
                          tokens_used: p.tokens_used,
                          budget: p.token_budget,
                          prompt_tokens: p.prompt_tokens,
                          completion_tokens: p.completion_tokens,
                          model_calls: p.model_calls,
                        },
                      }
                    : t,
                );
                break;
              case 'round.started':
                setTask((t) => (t ? { ...t, status: 'discussing' } : t));
                setProgress((pr) => ({
                  ...pr,
                  round: Number(p.round) || pr.round,
                  roundLabel: p.label || pr.roundLabel,
                  activeAgent: null,
                  seats: Array.isArray(p.seats) ? p.seats : pr.seats,
                }));
                break;
              case 'agent.thinking':
                setProgress((pr) => ({
                  ...pr,
                  round: Number(p.round) || pr.round,
                  roundLabel: p.round_label || pr.roundLabel,
                  activeAgent: p.agent_key || null,
                }));
                break;
              case 'agent.spoke':
                setProgress((pr) => ({ ...pr, activeAgent: null, spoken: { ...pr.spoken, [String(p.agent_key)]: Number(p.round) || pr.round } }));
                refreshMessages();
                break;
              case 'round.completed':
                setProgress((pr) => ({ ...pr, activeAgent: null }));
                break;
              case 'verdict.started':
                setTask((t) => (t ? { ...t, status: 'drafting' } : t));
                setProgress((pr) => ({ ...pr, activeAgent: null }));
                break;
              case 'plan.ready':
                if (p.task) setTask(p.task as TaskInfo);
                if ('approval' in p) setApproval((p.approval as ApprovalInfo | null) ?? null);
                refreshMessages();
                break;
              case 'budget.exceeded':
              case 'timeout.reached':
                refreshMessages();
                break;
              case 'task.paused':
                setTask((t) => (t ? { ...t, status: 'paused' } : t));
                break;
              case 'task.resumed':
                setTask((t) => (t ? { ...t, status: (p.status as TaskInfo['status']) || t.status } : t));
                break;
              case 'task.cancelled':
                setTask((t) => (t ? { ...t, status: 'cancelled' } : t));
                break;
              case 'task.failed':
                setTask((t) => (t ? { ...t, status: 'failed', error: p.message || t.error } : t));
                refreshMessages();
                break;
              case 'task.approved':
                setTask((t) => (t ? { ...t, status: 'approved' } : t));
                setApproval((a) => (a ? { ...a, status: 'approved', decided_by: 'user', decision_note: p.note || a.decision_note } : a));
                void refreshTask();
                break;
              case 'task.rejected':
                setTask((t) => (t ? { ...t, status: 'rejected' } : t));
                setApproval((a) => (a ? { ...a, status: 'rejected', decided_by: 'user', decision_note: p.note || a.decision_note } : a));
                void refreshTask();
                break;
              case 'task.rework':
                setDecision(null);
                setProgress(emptyProgress());
                setApproval(null);
                // 旧方案属于上一版，等新一版 plan.ready 再展示
                setTask((t) =>
                  t
                    ? {
                        ...t,
                        plan: null,
                        status: 'queued',
                        complexity: 'unknown',
                        result: { ...(t.result || {}), revision: Number(p.revision) || t.result?.revision || 1 },
                      }
                    : t,
                );
                break;
              default:
                break;
            }
          },
          controller.signal,
        );
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError') && !disposed) {
          setActionError(err instanceof ApiError ? `任务事件流中断：${err.message}` : '任务事件流中断，状态可能不是最新');
        }
      } finally {
        if (!disposed) {
          void refreshTask();
          void reloadConversation(false);
        }
      }
    })();

    return () => {
      disposed = true;
      controller.abort();
    };
  }, [taskId, streamGen, reloadConversation]);

  // ------------------------------------------------------------------ 自动滚动

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, streamText, streaming, errorCard, visible]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
    setJump(!stickRef.current);
  };

  // ------------------------------------------------------------------ 输入框自适应高度

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 190)}px`;
  }, [input, visible, loading]);

  // ------------------------------------------------------------------ 模型下拉：点击外部关闭

  useEffect(() => {
    if (!modelOpen) return;
    const handler = (e: MouseEvent) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target as Node)) setModelOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [modelOpen]);

  // ------------------------------------------------------------------ 模型选项

  const modelOptions = useMemo(() => buildModelOptions(providers.filter((p) => p.enabled)), [providers]);
  const currentOption = useMemo(() => {
    if (!conv) return null;
    return (
      modelOptions.find((o) => o.providerId === conv.model_provider_id && o.model === conv.model_name) ?? {
        providerId: conv.model_provider_id ?? '',
        providerName: '',
        model: conv.model_name,
        isDefaultProvider: false,
        enabled: true,
      }
    );
  }, [modelOptions, conv]);

  const switchModel = async (providerId: string, model: string) => {
    setModelOpen(false);
    if (!conv || (conv.model_provider_id === providerId && conv.model_name === model)) return;
    setActionError(null);
    try {
      const res = await apiPatch<{ conversation: ConversationSummary }>(`/api/v1/conversations/${conversationId}`, {
        provider_id: providerId,
        model,
      });
      setConv(res.conversation);
      onConversationsChanged();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '切换模型失败');
    }
  };

  // ------------------------------------------------------------------ 流式核心

  const reloadAfterAbort = async (partial: string) => {
    const wantText = partial.trim();
    for (let i = 0; i < 9; i += 1) {
      await sleep(220);
      const data = await reloadConversation(false);
      if (!data) continue;
      const saved = !wantText || data.messages.some((m) => m.role === 'assistant' && m.content === wantText);
      if (saved && data.messages.length > 0) {
        // 确认服务端已经落库：只要最后一条不是未完成的用户消息即可
        const last = data.messages[data.messages.length - 1];
        if (last.role === 'assistant' || !wantText) return;
      }
    }
    await reloadConversation(false);
  };

  const runStream = async (path: string, body: unknown, opts: { restoreInput?: string } = {}) => {
    if (streaming) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    setStreamText('');
    setErrorCard(null);
    setActionError(null);
    setSearchOpen(false);
    setSearchQuery('');
    stickRef.current = true;

    let acc = '';
    let started = false;

    try {
      await streamChat(
        path,
        body,
        (ev) => {
          if (ev.type === 'start') {
            started = true;
            setConv(ev.conversation);
            onTitleChange(ev.conversation.title);
            if (ev.user_message) {
              const real = ev.user_message;
              setMessages((prev) => [...prev.filter((m) => !m.id.startsWith('temp-') && m.id !== real.id), real]);
            }
          } else if (ev.type === 'delta') {
            acc += ev.text;
            setStreamText(acc);
          } else if (ev.type === 'done') {
            const msg = ev.message;
            setMessages((prev) => [...prev.filter((m) => !m.id.startsWith('temp-') && m.id !== msg.id), msg]);
            setConv(ev.conversation);
            onTitleChange(ev.conversation.title);
            setStreamText('');
          } else if (ev.type === 'error') {
            setErrorCard({ message: ev.message, code: ev.code });
            if (ev.partial_message) {
              const partial = ev.partial_message;
              setMessages((prev) => [...prev.filter((m) => !m.id.startsWith('temp-') && m.id !== partial.id), partial]);
            } else {
              setMessages((prev) => prev.filter((m) => !m.id.startsWith('temp-')));
            }
            setStreamText('');
          }
        },
        controller.signal,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        // 用户点击停止：服务端会保存已生成的部分，稍等后重新读取
        setStreamText('');
        await reloadAfterAbort(acc);
      } else if (err instanceof ApiError) {
        setStreamText('');
        if (!started) {
          setMessages((prev) => prev.filter((m) => !m.id.startsWith('temp-')));
          if (opts.restoreInput) setInput((draft) => draft || opts.restoreInput || '');
        }
        setErrorCard({ message: err.message, code: err.code });
        onConversationsChanged();
      } else {
        setStreamText('');
        setErrorCard({ message: '连接中断，请重试' });
      }
    } finally {
      abortRef.current = null;
      setStreaming(false);
      onConversationsChanged();
    }
  };

  // ------------------------------------------------------------------ 附件（阶段七：真实文件提取，不装样子）

  const ATTACH_MAX = 3;
  const ATTACH_TEXT_CAP = 20000;

  const fileToAttachment = async (file: File): Promise<AttachmentInfo> => {
    const name = file.name;
    const dot = name.lastIndexOf('.');
    const ext = dot >= 0 ? name.slice(dot).toLowerCase() : '';
    if (file.size > 8 * 1024 * 1024) throw new Error(`附件过大（${name}）：单个文件不超过 8MB`);
    if (ext === '.pdf' || ext === '.docx') {
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = () => reject(new Error(`读取文件失败：${name}`));
        reader.readAsDataURL(file);
      });
      const res = await extractFileText(name, b64);
      return { name, text: res.content.slice(0, ATTACH_TEXT_CAP), chars: res.chars, mime: res.mime };
    }
    const text = await file.text();
    if (!text.trim()) throw new Error(`文件内容为空或不是可读文本：${name}`);
    return { name, text: text.slice(0, ATTACH_TEXT_CAP), chars: text.length, mime: 'text/plain' };
  };

  const onPickFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    setAttBusy(true);
    setErrorCard(null);
    try {
      const next: AttachmentInfo[] = [];
      for (const f of files.slice(0, ATTACH_MAX)) {
        next.push(await fileToAttachment(f));
      }
      setAttachments((prev) => [...prev, ...next].slice(0, ATTACH_MAX));
    } catch (err) {
      setErrorCard({ message: err instanceof Error ? err.message : '读取附件失败' });
    } finally {
      setAttBusy(false);
    }
  };

  const attachmentBlock = (list: AttachmentInfo[]) =>
    list.length > 0
      ? list.map((a) => `【附件：${a.name}（约 ${a.chars} 字）】\n${a.text}`).join('\n\n')
      : '';

  // ------------------------------------------------------------------ 工作区选择（阶段七：任务/对话的工具沙箱根）

  const openWsMenu = async () => {
    const next = !wsOpen;
    setWsOpen(next);
    setWsError('');
    if (next && !wsData) {
      setWsLoading(true);
      try {
        setWsData(await browseWorkspace(''));
      } catch (err) {
        setWsError(err instanceof Error ? err.message : '加载目录失败');
      } finally {
        setWsLoading(false);
      }
    }
  };

  const wsNavigate = async (path: string) => {
    setWsLoading(true);
    setWsError('');
    try {
      setWsData(await browseWorkspace(path));
    } catch (err) {
      setWsError(err instanceof Error ? err.message : '无法打开该目录');
    } finally {
      setWsLoading(false);
    }
  };

  const chooseWorkspace = async (path: string | null) => {
    if (!conv) return;
    setWsLoading(true);
    setWsError('');
    try {
      const res = await patchConversation(conv.id, { workspace_dir: path ?? '' });
      setConv({ ...conv, workspace_dir: res.conversation.workspace_dir ?? '' });
      setWsOpen(false);
    } catch (err) {
      setWsError(err instanceof Error ? err.message : '设置工作区失败');
    } finally {
      setWsLoading(false);
    }
  };

  useEffect(() => {
    if (!wsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (wsMenuRef.current && !wsMenuRef.current.contains(e.target as Node)) setWsOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [wsOpen]);

  const sendMessage = (raw?: string, opts?: { ready?: boolean }) => {
    const text = (raw ?? input).trim();
    const attText = attachmentBlock(attachments);
    const content = [text, attText].filter(Boolean).join('\n\n');
    if (!content || streaming || creatingTask || (!conv && !opts?.ready)) return;
    const limit = mode === 'task' ? 4000 : 32000;
    if (content.length > limit) {
      setActionError(`输入内容和附件合计超过上限 ${content.length - limit} 个字符，请精简后再发送。`);
      return;
    }
    if (mode === 'task') {
      if (!raw) setInput('');
      if (!task) void sendTask(content);
      return;
    }
    if (!raw) setInput('');
    setAttachments([]);
    const temp: ChatMessage = {
      id: `temp-${Date.now()}`,
      conversation_id: conversationId,
      parent_id: null,
      role: 'user',
      content,
      content_type: 'text',
      token_in: 0,
      token_out: 0,
      created_at: Date.now(),
      updated_at: Date.now(),
    };
    setMessages((prev) => [...prev, temp]);
    void runStream(
      `/api/v1/conversations/${conversationId}/messages`,
      { content },
      { restoreInput: text },
    );
  };
  sendRef.current = sendMessage;

  const regenerate = async () => {
    if (streaming || !conv) return;
    setErrorCard(null);
    // 本地先移除末尾的助手回复（服务端也会删除同一条）
    setMessages((prev) => {
      const next = [...prev];
      while (next.length > 0 && next[next.length - 1].role === 'assistant') next.pop();
      return next;
    });
    await runStream(`/api/v1/conversations/${conversationId}/regenerate`, {});
  };

  const stop = () => {
    abortRef.current?.abort();
  };

  // ------------------------------------------------------------------ 任务操作（审批 / 暂停 / 继续 / 取消）

  const decideTask = useCallback(
    async (kind: 'approve' | 'reject' | 'rework', note: string) => {
      if (!taskId) return;
      setDeciding(true);
      setActionError(null);
      try {
        const res = await apiPost<{ task: TaskInfo; approval: ApprovalInfo | null }>(`/api/v1/tasks/${taskId}/approve`, {
          decision: kind,
          note,
        });
        if (kind === 'rework') {
          // 审批门把任务从 awaiting_approval 拉回 queued：事件流在等待审批时已结束，这里重新订阅续传
          setTask({ ...res.task, plan: null });
          setApproval(res.approval);
          setDecision(null);
          setProgress(emptyProgress());
          setStreamGen((g) => g + 1);
        } else {
          setTask(res.task);
          setApproval(res.approval);
        }
        conversationsChangedRef.current();
      } catch (err) {
        setActionError(err instanceof ApiError ? err.message : '提交审批失败');
      } finally {
        setDeciding(false);
      }
    },
    [taskId],
  );

  const pauseTask = useCallback(async () => {
    if (!taskId) return;
    setActionError(null);
    try {
      const res = await apiPost<{ task: TaskInfo }>(`/api/v1/tasks/${taskId}/pause`, {});
      setTask(res.task);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '暂停任务失败');
    }
  }, [taskId]);

  const resumeTask = useCallback(async () => {
    if (!taskId) return;
    setActionError(null);
    try {
      const res = await apiPost<{ task: TaskInfo }>(`/api/v1/tasks/${taskId}/resume`, {});
      setTask(res.task);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '继续任务失败');
    }
  }, [taskId]);

  const cancelTask = useCallback(async () => {
    if (!taskId) return;
    setActionError(null);
    try {
      const res = await apiPost<{ task: TaskInfo }>(`/api/v1/tasks/${taskId}/cancel`, {});
      setTask(res.task);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '取消任务失败');
    }
  }, [taskId]);

  const sendTask = async (raw?: string) => {
    const attText = attachmentBlock(attachments);
    const goal = (raw ?? [input.trim(), attText].filter(Boolean).join('\n\n')).trim();
    if (!goal || creatingTask || task) return;
    if (!raw) setInput('');
    setAttachments([]);
    setCreatingTask(true);
    setActionError(null);
    setErrorCard(null);
    try {
      const res = await apiPost<{ task: TaskInfo; conversation: ConversationSummary }>(
        '/api/v1/tasks',
        {
          goal,
          conversation_id: conversationId,
          ...(conv?.workspace_dir ? { workspace_dir: conv.workspace_dir } : {}),
        },
        20000,
      );
      setTask(res.task);
      setApproval(null);
      setDecision(null);
      setProgress(emptyProgress());
      setLog([]);
      setConv(res.conversation);
      setMode('task');
      onTitleChange(res.conversation.title);
      stickRef.current = true;
      void reloadConversation(false);
      onConversationsChanged();
    } catch (err) {
      if (!raw) setInput(goal);
      setActionError(err instanceof ApiError ? err.message : '发起任务失败');
    } finally {
      setCreatingTask(false);
    }
  };

  const taskView = useMemo<TaskViewState | null>(() => {
    if (!task) return null;
    return { task, approval, decision, progress, log, deciding, onDecide: decideTask, onPause: pauseTask, onResume: resumeTask, onCancel: cancelTask };
  }, [task, approval, decision, progress, log, deciding, decideTask, pauseTask, resumeTask, cancelTask]);

  useEffect(() => {
    onTaskViewRef.current?.(taskView);
  }, [taskView]);

  useEffect(
    () => () => {
      onTaskViewRef.current?.(null);
    },
    [],
  );

  // ------------------------------------------------------------------ 其他操作

  const copyMessage = async (m: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(m.content);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = m.content;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } catch {
        /* ignore */
      }
      document.body.removeChild(ta);
    }
    setCopiedId(m.id);
    window.setTimeout(() => setCopiedId((cur) => (cur === m.id ? null : cur)), 1600);
  };

  const saveTitle = async () => {
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (!conv || !next || next === conv.title) return;
    setActionError(null);
    try {
      const res = await apiPatch<{ conversation: ConversationSummary }>(`/api/v1/conversations/${conversationId}`, {
        title: next,
      });
      setConv(res.conversation);
      onTitleChange(res.conversation.title);
      onConversationsChanged();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '重命名失败');
    }
  };

  const deleteConversation = async () => {
    setDeleting(true);
    try {
      await apiDelete(`/api/v1/conversations/${conversationId}`);
      onDeleted();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '删除对话失败');
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  // ------------------------------------------------------------------ 派生数据

  const goTo = useCallback((id: string) => {
    const el = scrollRef.current;
    if (!el) return;
    const row = el.querySelector<HTMLElement>('[data-message="' + CSS.escape(id) + '"]');
    if (!row) { setActionError('原消息已变更，仍可在摘录库查看保存的内容。'); return; }
    stickRef.current = false;
    row.scrollIntoView({block: 'start'});
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) row.animate(
      [{backgroundColor:'var(--accent-soft)'},{backgroundColor:'transparent'}], {duration:1550});
  }, []);
  useEffect(() => {
    if (loading || !visible || !messageSearch?.target) return;
    const frame = requestAnimationFrame(() => goTo(messageSearch.target!));
    return () => cancelAnimationFrame(frame);
  }, [loading, visible, messageSearch, goTo]);
  useEffect(() => {
    if (!visible) return;
    function find(e: KeyboardEvent) {
      if ((!e.ctrlKey && !e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f'
        || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      e.preventDefault();
      setDirectory(false);
      setSearchOpen(true);
      document.querySelector<HTMLInputElement>('.index-head input')?.select();
    }
    window.addEventListener('keydown',find);
    return () => window.removeEventListener('keydown',find);
  }, [visible]);
  const closeSearch = () => { setSearchOpen(false); setSearchQuery('');setDirectory(false); };
  const quote = (m: ChatMessage) => {
    const selection = window.getSelection();
    const selected = selection?.anchorNode?.parentElement?.closest('[data-message]');
    const text = selected?.getAttribute('data-message') === m.id && selected.contains(selection?.focusNode ?? null)
      ? selection?.toString().trim() : '';
    const excerpt = (text || m.content).split('\n').map(line => '> ' + line).join('\n');
    setInput(old => (old.trim() ? old.trimEnd() + '\n\n' : '') + excerpt + '\n\n');
    requestAnimationFrame(() => { const el = textareaRef.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); });
  };
  const lastAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'assistant') return messages[i].id;
    }
    return null;
  }, [messages]);

  const canSend = !streaming && !creatingTask && (input.trim().length > 0 || attachments.length > 0) && Boolean(conv);
  const errorNeedsModel = errorCard?.code === 'no_provider' || errorCard?.code === 'missing_api_key' || errorCard?.code === 'provider_disabled' || errorCard?.code === 'credential_unavailable';
  const modelLabel = currentOption ? `${currentOption.providerName ? `${currentOption.providerName} · ` : ''}${currentOption.model}` : '选择模型';
  const isTaskConv = Boolean(task) || conv?.mode === 'task';
  const taskRunning = Boolean(task && ACTIVE_TASK_STATUSES.includes(task.status));
  const showThinkingAgent = Boolean(task && progress.activeAgent && taskRunning);

  // ------------------------------------------------------------------ 渲染

  return (
    <div className="chat-reader flex h-full min-h-0 flex-col">
      {branch && visible && <BranchDialog conversation={conversationId} title={conv?.title || '新对话'} anchor={branch}
        count={messages.slice(0,messages.indexOf(branch)+1).filter(m => ['user','assistant'].includes(m.role)).length}
        close={() => setBranch(undefined)} visit={id => onVisit(id)}/>}
      {/* 会话头部 */}
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-7 py-3">
        <button type="button" className="icon-btn" onClick={onBack} title="返回最近对话" aria-label="返回最近对话">
          <ArrowLeft size={16} />
        </button>
        <div className="min-w-0 flex-1">
          {editingTitle ? (
            <input
              className="field h-8 max-w-[420px] text-[13.5px]"
              value={titleDraft}
              autoFocus
              maxLength={120}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => void saveTitle()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void saveTitle();
                } else if (e.key === 'Escape') {
                  setEditingTitle(false);
                }
              }}
              aria-label="对话标题"
            />
          ) : (
            <button
              type="button"
              className="group flex max-w-full items-center gap-2"
              title="点击重命名"
              onClick={() => {
                setTitleDraft(conv?.title ?? '');
                setEditingTitle(true);
              }}
            >
              <span className="truncate text-[14px] font-medium text-ink">{conv?.title ?? '加载中…'}</span>
              <Pencil size={12} className="shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
            </button>
          )}
          <div className="mono mt-0.5 flex items-center gap-2 text-[9.5px] tracking-[0.1em] text-faint">
            <span>{conv ? `${messages.length} 条消息` : ''}</span>
            <span>·</span>
            <span>{conv?.mode === 'task' ? '任务模式' : '对话模式'}</span>
            <span>·</span>
            <span>{conv?.model_name || '—'}</span>
          </div>
        </div>

        {origin && <button className="chat-origin ghost-btn" aria-label="回到原对话" title={origin.title}
          onClick={() => onVisit(origin.id,origin.message)}><GitBranch size={14}/>原对话</button>}
        <button className="icon-btn" type="button" title="对话目录" disabled={!messages.length} aria-label="对话目录"
          onClick={() => { if (directory && searchOpen) closeSearch(); else {setDirectory(true);setSearchOpen(true);setSearchQuery('');} }}>
          <ListOrdered size={17}/></button>
        <button className="icon-btn" type="button" title="导出完整对话为 Markdown（含消息中已附加的文本）" disabled={!messages.length || streaming}
          aria-label="导出对话" onClick={() => exportChat(conv?.title || '对话',messages)}><Download size={16}/></button>
        <button
          type="button"
          className={`icon-btn ${searchOpen ? 'border-line bg-panel-strong text-ink' : ''}`}
          onClick={() => {
            if (searchOpen) closeSearch();
            else { setDirectory(false); setSearchOpen(true); }
          }}
          title="在对话中搜索 (Ctrl + F)"
          aria-label="在对话中搜索"
        >
          <Search size={15} />
        </button>

        {confirmDelete ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="ghost-btn h-8"
              style={{ color: 'var(--danger)', borderColor: 'color-mix(in srgb, var(--danger) 45%, transparent)' }}
              disabled={deleting}
              onClick={() => void deleteConversation()}
            >
              <Trash2 size={12} />
              {deleting ? '删除中…' : '删除对话及摘录'}
            </button>
            <button type="button" className="ghost-btn h-8" onClick={() => setConfirmDelete(false)}>
              取消
            </button>
          </div>
        ) : (
          <button type="button" className="icon-btn" onClick={() => setConfirmDelete(true)} title="删除该对话" aria-label="删除该对话">
            <Trash2 size={15} />
          </button>
        )}
      </div>

      {visible && searchOpen && <ChatIndex key={String(directory)} messages={messages} query={searchQuery}
        setQuery={setSearchQuery} go={goTo} scroll={scrollRef} close={closeSearch} directory={directory}/>}

      {actionError && (
        <div className="mx-7 mt-3 flex shrink-0 items-center gap-2 rounded-xl border px-3.5 py-2 text-[12px] text-ink" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'var(--danger-soft)' }}>
          <TriangleAlert size={13} style={{ color: 'var(--danger)' }} />
          <span className="flex-1">{actionError}</span>
          <button type="button" className="icon-btn h-6 w-6" onClick={() => setActionError(null)} aria-label="关闭提示">
            <X size={12} />
          </button>
        </div>
      )}

      {/* 消息列表 */}
      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-7 py-5">
        <div className="mx-auto flex w-full max-w-[820px] flex-col gap-5">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-16 text-[12.5px] text-muted">
              <RefreshCw size={15} className="animate-spin" />
              正在加载对话…
            </div>
          )}

          {!loading && loadError && (
            <div className="rounded-2xl border px-4 py-4 text-[13px] text-ink" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'var(--danger-soft)' }}>
              <TriangleAlert size={14} className="mr-2 inline" style={{ color: 'var(--danger)' }} />
              {loadError}
              <button type="button" className="ghost-btn ml-3 h-7" onClick={() => void reloadConversation()}>
                重试
              </button>
            </div>
          )}

          {!loading && !loadError && messages.length === 0 && !streaming && (
            <div className="chat-welcome fade-up mx-auto mt-6 w-full max-w-[620px] text-center">
              <div className="chat-symbol"><AuraSymbol /></div>
              <h2 className="mt-4 text-[19px] font-medium text-ink">{mode === 'task' ? '发起一个多智能体任务' : '开始这段对话'}</h2>
              <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
                {mode === 'task' ? (
                  <>
                    总指挥根据目标起草方案，必要时组队讨论。方案需要你审批后才能执行。当前模型 <span className="mono text-[11.5px] text-ink">{modelLabel}</span>。
                  </>
                ) : (
                  <>
                    当前模型 <span className="mono text-[11.5px] text-ink">{modelLabel}</span>。直接输入问题，或选一个示例开始。
                  </>
                )}
              </p>
              <div className="mt-5 flex flex-col gap-2">
                {(mode === 'task' ? TASK_SUGGESTIONS : SUGGESTIONS).map(([Icon,s]) => (
                  <button
                    key={s}
                    type="button"
                    className="suggest-card px-4 py-3 text-left text-muted"
                    onClick={() => {
                      setInput(s);
                      textareaRef.current?.focus();
                    }}
                  >
                    <span className="suggest-index"><Icon size={16}/></span>{s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => {
            if (m.role === 'user') {
              return (
                <div key={m.id} data-message={m.id} className="user-turn fade-up flex items-center justify-end gap-2">
                  {!isTaskConv && <button type="button" className="icon-btn reuse-turn"
                    aria-label="复用这条提问" title="追加到输入框，编辑后再发送"
                    disabled={creatingTask}
                    onClick={() => {
                      setInput(old => old.trim() ? old.trimEnd() + '\n\n' + m.content : m.content);
                      textareaRef.current?.focus();
                    }}><CornerDownLeft size={15}/></button>}
                  <div className="user-bubble max-w-[78%] whitespace-pre-wrap break-words text-[13.5px] leading-[1.75]">{m.content}</div>
                </div>
              );
            }
            if (m.role === 'agent') {
              const short = agentShortName(m.agent_id);
              return (
                <div key={m.id} data-message={m.id} className="fade-up flex items-start gap-3">
                  <div
                    className="mono mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-xl border text-[11px] font-semibold"
                    style={{ borderColor: 'color-mix(in srgb, var(--accent) 36%, var(--line))', background: 'var(--accent-soft)', color: 'var(--accent)' }}
                    aria-hidden="true"
                  >
                    {short.slice(0, 1)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2 px-0.5">
                      <span className="text-[12px] font-medium text-ink">{short}</span>
                      <span className="chip mono-chip h-5 px-1.5 text-[9px]">{ROUND_LABELS[m.content_type] ?? '发言'}</span>
                    </div>
                    <div className="ai-bubble">
                      <Markdown content={m.content} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 px-1">
                      <span className="mono text-[10px] text-faint">
                        {m.token_in || m.token_out ? `↑${m.token_in} ↓${m.token_out} tokens` : '已发言'}
                      </span>
                      <button
                        type="button"
                        className="msg-action"
                        onClick={() => void copyMessage(m)}
                        title="复制这条发言"
                        aria-label="复制发言"
                      >
                        {copiedId === m.id ? <Check size={12} /> : <Copy size={12} />}
                        {copiedId === m.id ? '已复制' : '复制'}
                      </button>
                      <ExcerptButton key={String(visible)} source={m.id} saved={saved.includes(m.id)}/>
                    </div>
                  </div>
                </div>
              );
            }
            return (
              <div key={m.id} data-message={m.id} className="fade-up flex items-start gap-3">
                <div className="mt-0.5 shrink-0">
                  <LogoMark size={28} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="ai-bubble">
                    <Markdown content={m.content} />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 px-1">
                    <span className="mono text-[10px] text-faint">
                      {m.token_in || m.token_out ? `↑${m.token_in} ↓${m.token_out} tokens` : '已完成'}
                    </span>
                    <button
                      type="button"
                      className="msg-action"
                      onClick={() => void copyMessage(m)}
                      title="复制这条回复"
                      aria-label="复制回复"
                    >
                      {copiedId === m.id ? <Check size={12} /> : <Copy size={12} />}
                      {copiedId === m.id ? '已复制' : '复制'}
                    </button>
                    {m.role === 'assistant' && <ExcerptButton key={String(visible)} source={m.id} saved={saved.includes(m.id)}/>}
                    {!isTaskConv && m.role === 'assistant' && <>
                      <button className="msg-action" type="button" onMouseDown={e => e.preventDefault()}
                        onClick={() => quote(m)} title="引用选中文字或整条回答，插入后可编辑" aria-label="引用回复"><Quote size={13}/>引用</button>
                      <button className="msg-action" type="button" disabled={streaming || creatingTask}
                        onClick={() => setBranch(m)} aria-label="从这里分支" title="保留原对话，从此处另开一条对话"><GitBranch size={13}/>分支</button>
                    </>}
                    {m.id === lastAssistantId && !streaming && !isTaskConv && (
                      <button type="button" className="msg-action" onClick={() => void regenerate()} title="替换这条回复，想保留原文可先摘录或创建分支" aria-label="重新生成">
                        <RefreshCw size={12} />
                        重新生成
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {/* 讨论室：正在思考的席位 */}
          {showThinkingAgent && progress.activeAgent && (
            <div className="fade-up flex items-start gap-3" data-testid="agent-thinking">
              <div
                className="mono mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-xl border text-[11px] font-semibold"
                style={{ borderColor: 'color-mix(in srgb, var(--accent) 36%, var(--line))', background: 'var(--accent-soft)', color: 'var(--accent)' }}
                aria-hidden="true"
              >
                {agentShortName(progress.activeAgent).slice(0, 1)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="ai-bubble flex items-center gap-2 text-[12.5px] text-muted">
                  <span className="typing-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  {agentShortName(progress.activeAgent)} 正在思考
                  {progress.round > 0 ? `（第 ${progress.round} 轮 · ${progress.roundLabel}）` : ''}…
                </div>
              </div>
            </div>
          )}

          {/* 流式中的助手回复 */}
          {streaming && (
            <div className="fade-up flex items-start gap-3">
              <div className="mt-0.5 shrink-0">
                <LogoMark size={28} />
              </div>
              <div className="min-w-0 flex-1">
                {streamText ? (
                  <div className="ai-bubble streaming">
                    <Markdown content={streamText} />
                  </div>
                ) : (
                  <div className="ai-bubble flex items-center gap-2 text-[12.5px] text-muted">
                    <span className="typing-dots" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                    正在思考…
                  </div>
                )}
                <div className="mono mt-1.5 px-1 text-[10px] text-faint">{modelLabel} · 生成中…</div>
              </div>
            </div>
          )}

          {/* 错误卡片 */}
          {errorCard && !streaming && (
            <div
              className="fade-up flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3.5"
              style={{ borderColor: 'color-mix(in srgb, var(--danger) 42%, transparent)', background: 'var(--danger-soft)' }}
            >
              <TriangleAlert size={16} style={{ color: 'var(--danger)' }} className="shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-ink">生成失败{errorCard.code ? <span className="mono ml-1.5 text-[10px] text-faint">[{errorCard.code}]</span> : null}</div>
                <div className="mt-0.5 text-[12px] leading-relaxed text-muted">{errorCard.message}</div>
              </div>
              {errorNeedsModel ? (
                <button type="button" className="ghost-btn shrink-0" onClick={onOpenModels}>
                  <Cpu size={13} />
                  前往模型中心
                </button>
              ) : (
                <button type="button" className="ghost-btn shrink-0" onClick={() => void regenerate()} disabled={messages.length === 0}>
                  <RefreshCw size={13} />
                  重试
                </button>
              )}
              <button type="button" className="icon-btn h-8 w-8 shrink-0" onClick={() => setErrorCard(null)} aria-label="关闭错误提示">
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      </div>

      {jump && <div className="chat-jump"><button className="ghost-btn" onClick={() => {
        const el=scrollRef.current;
        if (el) { stickRef.current=true;el.scrollTop=el.scrollHeight;setJump(false); }
      }}><ArrowDown size={13}/>回到最新</button></div>}

      {/* 输入区 */}
      <div className="shrink-0 px-7 pb-5 pt-1">
        {isTaskConv ? (
          <div className="composer mx-auto w-full max-w-[820px] rounded-[22px] border p-3" data-testid="task-strip">
            <div className="flex flex-wrap items-center gap-2">
              <div className="segmented" role="group" aria-label="模式">
                <span className="segmented-item" aria-disabled="true">
                  对话
                </span>
                <span className="segmented-item active">任务</span>
              </div>
              <span className="chip mono-chip h-8 gap-1.5 px-2.5">
                <Users size={12} style={{ color: 'var(--accent)' }} />
                {task ? TASK_STATUS_LABELS[task.status] ?? task.status : '加载任务中'}
              </span>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-faint">
                任务会话由总指挥与讨论室驱动，发言、方案与审批见右侧面板。
              </span>
              <button type="button" className="ghost-btn h-8 shrink-0" onClick={onBack}>
                返回启动台
              </button>
            </div>
          </div>
        ) : (
        <div className="composer mx-auto w-full max-w-[820px] rounded-[22px] border p-3">
          <textarea
            ref={textareaRef}
            className="composer-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                sendMessage();
              }
            }}
            placeholder={
              streaming
                ? '正在生成回复…'
                : mode === 'task'
                  ? '描述任务目标，总指挥会判断复杂度并组队讨论…'
                  : '继续追问，Enter 发送，Shift + Enter 换行'
            }
            rows={1}
            disabled={loading || Boolean(loadError)}
            aria-label="输入消息"
          />

          {/* 附件列表（阶段七：真实文件提取，随消息一起发送） */}
          {attachments.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {attachments.map((a) => (
                <span key={a.name} className="chip mono-chip h-7 max-w-[240px] gap-1.5 px-2">
                  <FileText size={11} style={{ color: 'var(--accent)' }} />
                  <span className="truncate text-[10.5px]">{a.name}</span>
                  <span className="mono text-[9px] text-faint">{a.chars} 字</span>
                  <button
                    type="button"
                    className="ml-0.5 rounded p-0.5 hover:opacity-70"
                    aria-label={`移除附件 ${a.name}`}
                    onClick={() => setAttachments((prev) => prev.filter((x) => x.name !== a.name))}
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
              {attBusy && (
                <span className="chip mono-chip h-7 px-2 text-[10px] text-faint">
                  <RefreshCw size={11} className="animate-spin" /> 正在提取…
                </span>
              )}
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-2">
            {/* 模式切换：对话（直接模型回复）/ 任务（总指挥编排 + 讨论室 + 审批门） */}
            <div className="segmented" role="group" aria-label="模式">
              <button
                type="button"
                className={`segmented-item ${mode === 'chat' ? 'active' : ''}`}
                onClick={() => setMode('chat')}
                disabled={streaming || creatingTask}
                title="普通对话：直接由模型流式回复"
              >
                对话
              </button>
              <button
                type="button"
                className={`segmented-item ${mode === 'task' ? 'active' : ''}`}
                onClick={() => setMode('task')}
                disabled={streaming || creatingTask || Boolean(task)}
                title="多智能体任务：总指挥分析 → 讨论室 → 结构化方案 → 审批"
              >
                任务
              </button>
            </div>

            <PromptLibrary input={textareaRef} draft={input} onInsert={setInput} surface={mode}
              limit={(mode === 'task' ? 4000 : 32000) - (attachments.length ? attachmentBlock(attachments).length + 2 : 0)}
              disabled={loading || creatingTask || !!loadError}/>
            <input
              ref={attachInputRef}
              type="file"
              multiple
              className="hidden"
              accept=".txt,.md,.markdown,.json,.csv,.log,.yaml,.yml,.xml,.html,.css,.js,.ts,.tsx,.py,.java,.go,.rs,.sql,.pdf,.docx,text/*"
              onChange={onPickFiles}
            />
            <button
              type="button"
              className="icon-btn h-8 w-8"
              disabled={attBusy || attachments.length >= 3}
              title="添加附件（TXT / Markdown / PDF / DOCX，最多 3 个）"
              aria-label="添加附件"
              onClick={() => attachInputRef.current?.click()}
            >
              <Paperclip size={15} />
            </button>

            {/* 会话级工作区：文件 / 终端工具在该目录内执行（阶段七） */}
            <div className="relative" ref={wsMenuRef}>
              <button
                type="button"
                className="chip mono-chip h-8 max-w-[220px] gap-1.5 px-2.5 transition-colors hover:border-line-strong"
                onClick={() => void openWsMenu()}
                disabled={streaming || creatingTask || !conv}
                title="选择工作区：任务与文件工具将在该目录内工作"
                aria-label="选择工作区"
              >
                <FolderOpen size={12} className="shrink-0" style={{ color: conv?.workspace_dir ? 'var(--accent)' : undefined }} />
                <span className="truncate">{conv?.workspace_dir ? conv.workspace_dir.split(/[\\/]/).filter(Boolean).slice(-2).join('/') : '默认工作区'}</span>
                <ChevronDown size={12} className="shrink-0" />
              </button>
              {wsOpen && (
                <div className="dropdown-panel absolute bottom-full left-0 z-30 mb-2 w-[340px] rounded-2xl p-2">
                  <div className="mono px-1.5 pb-1.5 text-[9.5px] tracking-[0.16em] text-faint">选择工作区目录</div>
                  {wsError && <div className="mb-1.5 rounded-lg px-2 py-1.5 text-[11px]" style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}>{wsError}</div>}
                  <div className="flex gap-1.5">
                    <input
                      className="field h-8 flex-1 text-[11.5px]"
                      placeholder="输入绝对路径，如 D:/Desktop/文档整理"
                      value={wsManual}
                      onChange={(e) => setWsManual(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void wsNavigate(wsManual.trim());
                      }}
                    />
                    <button type="button" className="ghost-btn h-8 shrink-0 text-[11px]" disabled={wsLoading || !wsManual.trim()} onClick={() => void wsNavigate(wsManual.trim())}>
                      打开
                    </button>
                  </div>
                  <div className="mt-2 max-h-[220px] overflow-y-auto">
                    {(wsData?.quick ?? []).map((q) => (
                      <button key={q.path} type="button" className="dropdown-item text-[11.5px]" disabled={wsLoading} onClick={() => void chooseWorkspace(q.path)}>
                        <FolderOpen size={12} />
                        <span className="min-w-0 flex-1 truncate">{q.label}</span>
                        <span className="mono truncate text-[9px] text-faint">{q.path}</span>
                      </button>
                    ))}
                    {wsData && wsData.parent && (
                      <button type="button" className="dropdown-item text-[11.5px]" disabled={wsLoading} onClick={() => void wsNavigate(wsData.parent)}>
                        <ChevronRight size={12} className="rotate-180" />
                        上一级
                      </button>
                    )}
                    {(wsData?.dirs ?? []).map((d) => (
                      <button
                        key={d}
                        type="button"
                        className="dropdown-item text-[11.5px]"
                        disabled={wsLoading}
                        onClick={() => {
                          const base = wsData?.path.replace(/[\\/]+$/, '') ?? '';
                          void wsNavigate(`${base}/${d}`);
                        }}
                      >
                        <FolderOpen size={12} />
                        <span className="min-w-0 flex-1 truncate">{d}</span>
                        <ChevronRight size={12} />
                      </button>
                    ))}
                    {wsLoading && <div className="px-2 py-1.5 text-[11px] text-faint">加载中…</div>}
                  </div>
                  <div className="mt-1.5 flex gap-1.5 border-t border-line pt-1.5">
                    <button type="button" className="accent-btn h-8 flex-1 text-[11px]" disabled={wsLoading || !wsData} onClick={() => void chooseWorkspace(wsData?.path ?? null)}>
                      设为工作区
                    </button>
                    <button type="button" className="ghost-btn h-8 text-[11px]" disabled={wsLoading} onClick={() => void chooseWorkspace(null)}>
                      恢复默认
                    </button>
                  </div>
                  <div className="mt-1 px-1 text-[9.5px] leading-relaxed text-faint">
                    文件 / 终端工具只允许在选定工作区内操作；系统目录与盘符根会被拒绝。任务会继承此设置。
                  </div>
                </div>
              )}
            </div>

            {/* 模型切换 */}
            <div className="relative" ref={modelMenuRef}>
              <button
                type="button"
                className="chip mono-chip h-8 max-w-[260px] gap-1.5 px-2.5 transition-colors hover:border-line-strong"
                onClick={() => setModelOpen((o) => !o)}
                disabled={streaming || modelOptions.length === 0}
                title="切换本对话使用的模型"
                aria-label="切换模型"
              >
                {currentOption?.vendor
                  ? <ProviderMark vendor={currentOption.vendor} />
                  : <Cpu size={12} className="shrink-0" style={{ color: 'var(--accent)' }} />}
                <span className="truncate">{modelLabel}</span>
                <ChevronDown size={12} className="shrink-0" />
              </button>
              {modelOpen && (
                <div className="dropdown-panel absolute bottom-full left-0 z-30 mb-2 w-[300px] rounded-2xl p-1.5">
                  <div className="mono px-2.5 pb-1.5 pt-1 text-[9.5px] tracking-[0.16em] text-faint">选择模型</div>
                  <div className="max-h-[240px] overflow-y-auto">
                    {modelOptions.map((o) => {
                      const active = conv?.model_provider_id === o.providerId && conv?.model_name === o.model;
                      return (
                        <button
                          key={`${o.providerId}-${o.model}`}
                          type="button"
                          className={`dropdown-item ${active ? 'active' : ''}`}
                          onClick={() => void switchModel(o.providerId, o.model)}
                        >
                          <ProviderMark vendor={o.vendor || ''} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12.5px] text-ink">{o.model}</span>
                            <span className="mono block truncate text-[9.5px] text-faint">
                              {o.providerName}
                              {o.isDefaultProvider ? ' · 默认服务' : ''}
                            </span>
                          </span>
                          {active && <Check size={13} style={{ color: 'var(--accent)' }} />}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className="dropdown-item mt-1 border-t border-line pt-2 text-[11.5px] text-muted"
                    onClick={() => {
                      setModelOpen(false);
                      onOpenModels();
                    }}
                  >
                    <Cpu size={12} />
                    管理模型服务…
                  </button>
                </div>
              )}
            </div>

            {modelOptions.length === 0 && (
              <button type="button" className="inline-flex items-center gap-1 text-[11.5px]" style={{ color: 'var(--accent)' }} onClick={onOpenModels}>
                没有可用模型，去模型中心 →
              </button>
            )}

            <div className="ml-auto flex items-center gap-2">
              {input.trim().length > 0 && !streaming && (
                <span className="mono hidden text-[10px] text-faint sm:inline">{mode === 'task' ? 'Enter 发起' : 'Enter 发送'}</span>
              )}
              {streaming ? (
                <button type="button" className="stop-btn" onClick={stop} title="停止生成">
                  <Square size={12} fill="currentColor" />
                  停止生成
                </button>
              ) : (
                <button
                  type="button"
                  className="primary-btn"
                  style={{ height: 36, opacity: canSend ? 1 : 0.45 }}
                  disabled={!canSend}
                  onClick={() => sendMessage()}
                  title={mode === 'task' ? '发起多智能体任务（Enter）' : '发送（Enter）'}
                  aria-label={mode === 'task' ? '发起任务' : '发送消息'}
                >
                  {mode === 'task' ? creatingTask ? <RefreshCw size={14} className="animate-spin" /> : <Users size={14} /> : <Send size={14} />}
                  {mode === 'task' ? (creatingTask ? '发起中…' : '发起任务') : '发送'}
                </button>
              )}
            </div>
          </div>
        </div>
        )}
        <p className="mx-auto mt-2 max-w-[820px] px-1 text-center text-[10.5px] text-faint">
          回复由所选模型生成，重要信息请自行核实。对话与模型配置只保存在本机。
        </p>
      </div>
    </div>
  );
}
