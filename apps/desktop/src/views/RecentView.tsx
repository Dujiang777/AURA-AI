import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Cpu,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Star,
  Swords,
  Trash2,
  TriangleAlert,
  Users,
} from 'lucide-react';
import type { ConversationSummary, Provider, SystemStatus } from '../lib/types';
import { PHASES } from '../lib/nav';

interface Props {
  status: SystemStatus | null;
  loading: boolean;
  error: string | null;
  latencyMs: number | null;
  providers: Provider[];
  conversations: ConversationSummary[];
  conversationsLoading: boolean;
  creating: boolean;
  creatingTask: boolean;
  onRetry: () => void;
  onNewChat: (prompt?: string) => Promise<void> | void;
  onNewTask: (goal: string) => Promise<void> | void;
  onOpenConversation: (id: string) => void;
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
  status,
  loading,
  error,
  latencyMs,
  providers,
  conversations,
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
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<'chat' | 'task'>('chat');
  const [query, setQuery] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const tableCount = status ? Object.keys(status.database.tables).length : 0;
  const readyCount = status ? status.features.filter((f) => f.status === 'ready').length : 0;
  const donePhases = PHASES.filter((p) => p.status === 'done').length;

  const defaultProvider = useMemo(() => {
    const enabled = providers.filter((p) => p.enabled);
    return enabled.find((p) => p.is_default) ?? enabled[0] ?? null;
  }, [providers]);
  const enabledProviders = providers.filter((p) => p.enabled);
  const hasProvider = enabledProviders.length > 0;
  const online = Boolean(status) && !error;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) => c.title.toLowerCase().includes(q) || (c.last_message_preview ?? '').toLowerCase().includes(q),
    );
  }, [conversations, query]);

  const canSend = online && hasProvider && !creating && !creatingTask && prompt.trim().length > 0;

  const submit = () => {
    if (!canSend) return;
    const text = prompt.trim();
    setPrompt('');
    if (mode === 'task') void onNewTask(text);
    else void onNewChat(text);
  };

  return (
    <div className="mx-auto w-full max-w-[980px] px-7 pb-14 pt-3">
      {/* 极光主卡 + 快速提问 */}
      <section className="hero-card fade-up p-8">
        <div className="relative z-10">
          <div className="mono text-[10.5px] tracking-[0.24em] text-accent">LOCAL-FIRST AI WORKSPACE · PHASE 03</div>
          <h1 className="mt-4 text-[33px] font-semibold leading-[1.22] tracking-tight text-ink">
            你的本地 AI 团队，<span className="grad-text">已经能组队讨论。</span>
          </h1>
          <p className="mt-3 max-w-[660px] text-[13.5px] leading-[1.85] text-muted">
            直接提问即可开始流式对话；切到「任务」后，总指挥会判断复杂度并组建讨论室——多席位轮流发言、交叉质询、收敛表态，
            最后由你审批结构化方案。所有会话与审批记录保存在本机。
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <span className="chip">
              <span className={`h-1.5 w-1.5 rounded-full ${status ? 'bg-ok' : loading ? 'bg-warn' : 'bg-danger'}`} />
              本地服务{status ? '在线' : loading ? '连接中' : '离线'}
            </span>
            {status && <span className="chip mono-chip">127.0.0.1:{status.security.port}</span>}
            {status && <span className="chip mono-chip">SQLite · {tableCount} 张表</span>}
            <span className="chip mono-chip">模型服务 · {enabledProviders.length} 个启用</span>
            {status?.discussion && (
              <span className="chip mono-chip">讨论室 · {status.discussion.default_rounds} 轮 / {status.discussion.max_seats} 席</span>
            )}
            {latencyMs != null && status && <span className="chip mono-chip">{latencyMs} ms</span>}
          </div>

          {/* 快速提问框 */}
          <div className="quick-composer mt-6">
            <textarea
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
                    ? '描述任务目标，例如：为一个本地优先的团队知识库桌面应用做完整落地方案…'
                    : '输入你的问题，Enter 发送，Shift + Enter 换行…'
              }
              rows={2}
              disabled={!online}
            />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <div className="segmented" role="group" aria-label="发起模式">
                <button
                  type="button"
                  className={`segmented-item ${mode === 'chat' ? 'active' : ''}`}
                  onClick={() => setMode('chat')}
                  disabled={creating || creatingTask}
                  title="普通对话：直接由模型流式回复"
                >
                  对话
                </button>
                <button
                  type="button"
                  className={`segmented-item ${mode === 'task' ? 'active' : ''}`}
                  onClick={() => setMode('task')}
                  disabled={creating || creatingTask}
                  title="多智能体任务：总指挥分析 → 讨论室 → 结构化方案 → 审批门"
                >
                  任务 · 多智能体
                </button>
              </div>
              {hasProvider ? (
                <span className="min-w-0 truncate text-[11.5px] text-faint">
                  {mode === 'task' ? (
                    <>
                      总指挥将使用
                      <span className="mono text-[11px] text-muted">
                        {' '}
                        {defaultProvider?.name} · {defaultProvider?.default_model}
                      </span>
                      ，讨论席默认 3 席（研究员 / 策划师 / 分析师）
                    </>
                  ) : (
                    <>
                      默认使用：
                      <span className="mono text-[11px] text-muted">
                        {defaultProvider?.name} · {defaultProvider?.default_model}
                      </span>
                      <span className="ml-2">可在对话中随时切换模型</span>
                    </>
                  )}
                </span>
              ) : (
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 text-[12px] font-medium"
                  style={{ color: 'var(--accent)' }}
                  onClick={onOpenModels}
                >
                  <Cpu size={13} />
                  尚未配置模型服务 —— 前往模型中心添加
                  <ArrowRight size={12} />
                </button>
              )}
              <button
                type="button"
                className="primary-btn ml-auto"
                style={{ height: 38, opacity: canSend ? 1 : 0.5 }}
                disabled={!canSend}
                onClick={submit}
                aria-label={mode === 'task' ? '发起任务' : '开始对话'}
              >
                {creating || creatingTask ? (
                  <RefreshCw size={14} className="animate-spin" />
                ) : mode === 'task' ? (
                  <Users size={14} />
                ) : (
                  <Send size={14} />
                )}
                {creatingTask ? '发起任务…' : creating ? '创建对话…' : mode === 'task' ? '发起任务' : '开始对话'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {error && (
        <div
          className="fade-up mt-4 flex items-center gap-3 rounded-2xl border px-4 py-3.5"
          style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'var(--danger-soft)' }}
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

      {conversations.length > 0 || conversationsLoading ? (
        <section className="fade-up mt-7" style={{ animationDelay: '60ms' }}>
          <div className="mb-3 flex flex-wrap items-end gap-3 px-1">
            <div>
              <div className="mono text-[9.5px] tracking-[0.22em] text-faint">RECENT CHATS</div>
              <h2 className="mt-1 text-[16px] font-medium text-ink">最近对话</h2>
            </div>
            <span className="mono mb-0.5 text-[10px] text-faint">{conversations.length} 个会话</span>
            <div className="ml-auto flex items-center gap-2">
              <div className="relative">
                <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
                <input
                  aria-label="搜索对话"
                  className="field h-9 w-[210px] pl-8 text-[12px]"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索标题或内容…"
                />
              </div>
              <button type="button" className="icon-btn" onClick={onRefreshConversations} title="刷新对话列表" aria-label="刷新对话列表">
                <RefreshCw size={14} className={conversationsLoading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {conversationsLoading && conversations.length === 0 ? (
            <div className="glass flex items-center gap-2 rounded-2xl px-5 py-6 text-[12.5px] text-muted">
              <RefreshCw size={14} className="animate-spin" />
              正在读取会话…
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed px-5 py-8 text-center text-[12.5px] text-muted" style={{ borderColor: 'var(--line-strong)' }}>
              没有匹配「{query}」的对话，换个关键词试试。
            </div>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {filtered.map((c) => (
                <li
                  key={c.id}
                  className="conv-card group flex items-stretch gap-2 rounded-2xl border px-4 py-3.5 transition-colors"
                  style={{
                    borderColor: c.pinned ? 'color-mix(in srgb, var(--accent) 30%, var(--line))' : 'var(--line)',
                    background: 'var(--panel)',
                  }}
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                    onClick={() => onOpenConversation(c.id)}
                  >
                    <span
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-xl"
                      style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      {c.mode === 'task' ? (
                        <Users size={17} strokeWidth={1.9} />
                      ) : c.mode === 'debate' ? (
                        <Swords size={17} strokeWidth={1.9} />
                      ) : (
                        <MessageSquare size={17} strokeWidth={1.9} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        {c.pinned && <Star size={11} fill="currentColor" style={{ color: 'var(--accent)' }} />}
                        <span className="truncate text-[13.5px] font-medium text-ink">{c.title}</span>
                        {c.mode === 'task' && (
                          <span
                            className="mono shrink-0 rounded-full px-1.5 py-0.5 text-[9px]"
                            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                          >
                            多智能体任务
                          </span>
                        )}
                        {c.mode === 'debate' && (
                          <span
                            className="mono shrink-0 rounded-full px-1.5 py-0.5 text-[9px]"
                            style={{ background: 'color-mix(in srgb, var(--accent2) 14%, transparent)', color: 'var(--accent2)' }}
                          >
                            多模型讨论
                          </span>
                        )}
                      </span>
                      <span className="mt-1 block truncate text-[12px] text-muted">
                        {c.last_message_preview || '还没有消息，点击开始第一句。'}
                      </span>
                      <span className="mono mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-faint">
                        <span>{c.model_name || '未指定模型'}</span>
                        <span>{c.message_count ?? 0} 条消息</span>
                        <span>{formatTime(c.updated_at)}</span>
                      </span>
                    </span>
                  </button>

                  <div className="flex shrink-0 flex-col items-end justify-center gap-1.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        className="icon-btn h-8 w-8"
                        title={c.pinned ? '取消置顶' : '置顶对话'}
                        aria-label={c.pinned ? '取消置顶' : '置顶对话'}
                        onClick={() => void onTogglePin(c)}
                      >
                        <Star size={14} fill={c.pinned ? 'currentColor' : 'none'} style={c.pinned ? { color: 'var(--accent)' } : undefined} />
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
                          style={{ color: 'var(--danger)', borderColor: 'color-mix(in srgb, var(--danger) 45%, transparent)' }}
                          onClick={() => {
                            setConfirmId(null);
                            void onDeleteConversation(c.id);
                          }}
                        >
                          <Trash2 size={11} />
                          确认删除
                        </button>
                        <button type="button" className="ghost-btn h-7 px-2 text-[11px]" onClick={() => setConfirmId(null)}>
                          取消
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
          {/* 阶段进度 */}
          <section className="fade-up" style={{ animationDelay: '60ms' }}>
            <div className="mb-3 flex items-end justify-between px-1">
              <div>
                <div className="mono text-[9.5px] tracking-[0.22em] text-faint">ROADMAP</div>
                <h2 className="mt-1 text-[16px] font-medium text-ink">分阶段交付进度</h2>
              </div>
              <span className="mono text-[10px] text-faint">{donePhases} / {PHASES.length} 已完成</span>
            </div>
            <div className="flex flex-col gap-2">
              {PHASES.map((p) => {
                const done = p.status === 'done';
                return (
                  <div
                    key={p.code}
                    className="flex items-center gap-4 rounded-2xl border px-4 py-3.5 transition-colors"
                    style={{
                      borderColor: done ? 'color-mix(in srgb, var(--accent) 34%, var(--line))' : 'var(--line)',
                      background: done ? 'var(--panel-strong)' : 'var(--panel)',
                    }}
                  >
                    <div className={`mono w-7 shrink-0 text-[11px] tracking-[0.06em] ${done ? 'grad-text font-semibold' : 'text-faint'}`}>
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
                  <InfoRow label="平台" value={`${status.platform.os} ${status.platform.release} · Python ${status.platform.python}`} />
                  <InfoRow label="数据目录" value={status.paths.data_dir} mono />
                  <InfoRow label="数据库" value={`${status.paths.db} · ${formatBytes(status.database.size_bytes)}`} mono />
                  <InfoRow label="凭据库" value={`${status.credentials?.backend || '未知'} · ${status.credentials?.available ? '可用' : '不可用'}`} mono />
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
      )}
    </div>
  );
}

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="text-[10.5px] tracking-[0.04em] text-faint">{label}</dt>
      <dd className={`mt-1 break-all text-[11.5px] leading-relaxed text-muted ${mono ? 'mono' : ''}`} title={value}>
        {value}
      </dd>
    </div>
  );
}
