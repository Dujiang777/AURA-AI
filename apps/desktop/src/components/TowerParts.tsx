import { useState, useEffect, useRef, type ReactNode } from 'react';
import { ChevronRight, X, Activity, CircleAlert, ArrowUpRight } from 'lucide-react';
import type { Usage, Snapshot, Log, Details, Inspect } from '../lib/tower';
import { base } from '../lib/tower';
import { apiGet } from '../lib/api';
import { TASK_STATUS_LABELS } from '../lib/types';

const words: Record<string, string> = {
  ...TASK_STATUS_LABELS,
  idle: '空闲',
  thinking: '等待响应',
  streaming: '输出中',
  reviewing: '评审中',
  challenging: '质询中',
  revising: '修改中',
  waiting_approval: '待审批',
  running: '运行中',
  executing: '执行中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  paused: '已暂停',
  pending: '待审批',
  blocked: '已拦截',
  denied: '已拒绝',
  done: '成功',
  ready: '就绪',
  stopped: '已停止',
  removed: '已移除',
  ok: '成功',
  error: '失败',
  probe: '连接测试',
  chat: '对话',
  task: '智能协作',
  debate: '多模型讨论',
  workflow: '工作流',
  independent: '独立分析',
  cross_review: '交叉评审',
  review: '评审',
  revise: '修订',
  final: '总结',
  analyzing: '分析中',
  discussing: '讨论中',
  drafting: '起草中',
  cancelling: '取消中',
  awaiting_approval: '待方案审批',
  awaiting_tool_approval: '待工具审批',
  'skill.running': '技能开始执行',
  'skill.completed': '技能执行完成',
  'skill.failed': '技能执行失败',
  'skill.cancelled': '技能执行取消',
  'skill.installed': '已安装技能',
  'skill.updated': '技能版本升级',
  'skill.configure': '技能配置变更',
  'skill.disable': '技能已停用',
  'skill.enable': '技能已启用',
  'skill.uninstall': '已卸载技能',
  skill: '技能执行',
  'system.start': '本地服务启动',
  'system.stop': '本地服务停止',
  'system.events_cleared': '已清理事件',
  'agent.started': 'Agent 启动',
  'agent.created': 'Agent 已创建',
  'model.request': '发起模型请求',
  'model.streaming': '收到首段输出',
  'model.response': '模型响应结束',
  'model.blocked': '模型请求拦截',
  'model.retry': '模型重试',
  'model.switched': '切换模型',
  'tool.started': '工具开始执行',
  'tool.done': '工具执行成功',
  'tool.failed': '工具执行失败',
  'approval.pending': '等待用户审批',
  'approval.approved': '用户已批准',
  'approval.rejected': '用户已拒绝',
  'task.created': '任务已创建',
  'task.completed': '任务已完成',
  'task.failed': '任务失败',
  'task.resumed': '任务已恢复',
  'task.paused': '任务已暂停',
  'agent.thinking': 'Agent 等待响应',
  'agent.spoke': 'Agent 已发言',
  'stage.started': '讨论阶段开始',
  'stage.completed': '讨论阶段结束',
  'participant.status': '参与者状态更新',
  'participant.streaming': '参与者开始输出',
  'participant.thinking': '参与者等待响应',
  'participant.completed': '参与者完成发言',
  'participant.failed': '参与者调用失败',
  'participant.removed': '已移出参与者',
  'round.started': '新一轮讨论',
  'round.completed': '本轮讨论结束',
  'debate.created': '已创建讨论',
  'debate.running': '讨论进行中',
  'debate.completed': '讨论已完成',
  'debate.failed': '讨论失败',
  'debate.cancelled': '已取消讨论',
  'debate.paused': '已暂停讨论',
  'conclusion.ready': '已生成结论',
  'step.started': '开始执行步骤',
  'step.completed': '步骤已完成',
  'step.skipped': '已跳过步骤',
  'execution.started': '开始执行方案',
  'execution.completed': '方案执行完毕',
  'tool.result': '收到工具结果',
  'control.terminate': '请求终止执行',
  'control.cancel': '请求取消',
  'control.pause': '请求暂停',
  'control.resume': '请求恢复',
  'control.retry': '请求重试',
  'budget.removed': '已移除预算',
  'model.disabled': '已禁用模型',
  'model.enabled': '已启用模型',
  'budget.changed': '预算已调整',
  'mcp.probe': 'MCP 服务检测',
  daily: '每日',
  monthly: '每月',
  model: '单模型',
  budget_exhausted: '预算已用尽',
  model_disabled: '已禁用模型',
  unpriced_budget: '没有同币种价格',
  rate_limited: '供应商限流',
  invalid_api_key: '凭据无效',
  network_error: '网络错误',
  timeout: '请求超时',
  interrupted: '上次运行中断',
};
export const label = (v?: string | null) => (v ? (words[v] ?? v) : '—');
export const num = (v?: number | null) => (v == null ? '—' : v.toLocaleString('zh-CN'));
export const clock = (v?: number | null, short = false) =>
  !v
    ? '—'
    : new Date(v).toLocaleString(
        'zh-CN',
        short
          ? { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }
          : { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false },
      );
export function duration(ms?: number | null) {
  if (ms == null) return '—';
  if (ms < 1000) return Math.max(0, Math.round(ms)) + ' ms';
  if (ms < 60000) return (ms / 1000).toFixed(1) + ' 秒';
  const m = Math.floor(ms / 60000);
  return m < 60
    ? m + ' 分 ' + Math.floor((ms / 1000) % 60) + ' 秒'
    : Math.floor(m / 60) + ' 时 ' + (m % 60) + ' 分';
}
export const price = (amount: number, currency: string) =>
  currency + ' ' + amount.toLocaleString('zh-CN', { maximumFractionDigits: 8 });
export const money = (u?: Usage | null, kind?: 'actual' | 'estimated') => {
  if (!u) return '—';
  const text = (kind ? ([kind] as const) : (['actual', 'estimated'] as const)).flatMap((k) =>
    Object.entries(u[k]).map(([c, n]) => (!kind && k === 'estimated' ? '≈ ' : '') + price(n, c)),
  );
  if (!kind && u.unknown) text.push(u.unknown + ' 笔未知');
  return text.join(' · ') || '—';
};
export const tokens = (u?: Usage | null) =>
  !u ? '—' : (u.estimates ? '≈ ' : '') + num(u.tokens) + (u.missing ? ' *' : '');
export function Status({ value }: { value: string }) {
  const tone = ['failed', 'blocked', 'denied', 'error'].includes(value)
    ? 'bad'
    : [
          'streaming',
          'running',
          'thinking',
          'reviewing',
          'challenging',
          'revising',
          'executing',
          'analyzing',
          'discussing',
          'drafting',
        ].includes(value)
      ? 'live'
      : ['ready', 'ok', 'completed', 'done'].includes(value)
        ? 'good'
        : value.includes('approval') || ['paused', 'pending'].includes(value)
          ? 'warn'
          : 'quiet';
  return (
    <span className="ct-indicator" data-tone={tone}>
      <i />
      {label(value)}
    </span>
  );
}
export function Panel({
  title,
  children,
  extra,
  className = '',
}: {
  title: string;
  children: ReactNode;
  extra?: ReactNode;
  className?: string;
}) {
  return (
    <section className={'ct-panel ' + className}>
      <header>
        <h2>{title}</h2>
        {extra}
      </header>
      {children}
    </section>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="ct-empty">
      <Activity size={19} />
      {children}
    </div>
  );
}
export function More({ onClick }: { onClick: () => void }) {
  return (
    <button className="ct-link" onClick={onClick}>
      查看全部 <ArrowUpRight size={13} />
    </button>
  );
}
export function Trend({ data }: { data: Snapshot }) {
  const [i, pick] = useState(6);
  const [unit, setUnit] = useState('Token');
  const units = Array.from(
    new Set(
      data.trend.flatMap((t) =>
        t.usage ? [...Object.keys(t.usage.actual), ...Object.keys(t.usage.estimated)] : [],
      ),
    ),
  );
  const selected = units.includes(unit) || unit === 'Token' ? unit : 'Token';
  const values = data.trend.map((d) =>
    selected === 'Token'
      ? (d.usage?.tokens ?? 0)
      : (d.usage?.actual[selected] ?? 0) + (d.usage?.estimated[selected] ?? 0),
  );
  const max = Math.max(...values) || 1;
  const points = values.map((v, n) => [14 + n * 68, 98 - (79 * v) / max]);
  const path = 'M' + points.map((p) => p.join(' ')).join(' L');
  const item = data.trend[i];
  return (
    <Panel
      title="近 7 天用量与费用"
      extra={
        <select aria-label="趋势单位" value={selected} onChange={(e) => setUnit(e.target.value)}>
          {['Token', ...units].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      }
    >
      <div className="ct-chart" onMouseLeave={() => pick(6)}>
        <div>
          <b>
            {selected === 'Token'
              ? tokens(item.usage) + ' Token'
              : item.usage
                ? price(values[i], selected)
                : '—'}
          </b>
          <small>
            {item.date} · {money(item.usage)}
          </small>
        </div>
        <svg viewBox="0 0 436 108" aria-label="七日趋势" preserveAspectRatio="none">
          <defs>
            <linearGradient id="ct-fill" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="var(--accent)" stopOpacity=".24" />
              <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[18, 45, 72, 98].map((y) => (
            <path key={y} d={'M0 ' + y + 'H436'} stroke="var(--line)" strokeDasharray="4 4" />
          ))}
          <path d={path + ' V98 H14Z'} fill="url(#ct-fill)" />
          <path d={path} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" />
          {points.map(([x, y], n) => (
            <circle
              key={x}
              cx={x}
              cy={y}
              r={i === n ? 4 : 2.5}
              stroke="var(--accent)"
              fill={i === n ? 'var(--accent)' : 'var(--bg-elev)'}
              strokeWidth="1.7"
            />
          ))}
        </svg>
        <div className="ct-days">
          {data.trend.map((day, n) => (
            <button
              key={day.date}
              onFocus={() => pick(n)}
              onMouseEnter={() => pick(n)}
              onClick={() => pick(n)}
              aria-pressed={n === i}
            >
              {n === 6 ? '今天' : day.date.slice(5).replace('-', '/')}
            </button>
          ))}
        </div>
        <small>
          {units.length ? '费用按币种显示，含估算，未知项未计入。' : '暂无可追溯费用，显示已记录的 Token。'}
        </small>
      </div>
    </Panel>
  );
}

export function EventList({ events, open }: { events: Log[]; open: (d: Inspect) => void }) {
  return (
    <div className="ct-events">
      {!events.length && <Empty>暂无匹配事件</Empty>}
      {events.map((e) => (
        <button key={e.event_id} onClick={() => open({ title: label(e.event_type), event: e })}>
          <time title={clock(e.timestamp)}>{clock(e.timestamp, true)}</time>
          <span className="ct-rail" data-error={['failed', 'blocked', 'denied'].includes(e.status)} />
          <b>{label(e.event_type)}</b>
          <small title={e.agent_id || undefined}>
            {[
              e.model_id,
              e.metadata.skill,
              e.metadata.tool,
              e.metadata.error,
              !e.model_id &&
                e.agent_id &&
                (/^[0-9a-f]{24,}$/i.test(e.agent_id) ? label(e.status) : e.agent_id),
            ]
              .filter(Boolean)
              .join(' · ') || label(e.status)}
          </small>
          <ChevronRight size={13} />
        </button>
      ))}
    </div>
  );
}
export function Dialog({
  title,
  children,
  close,
  compact = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  compact?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      className={'ct-dialog' + (compact ? ' ct-compact' : '')}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label={title}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button aria-label="关闭详情" className="icon-btn" onClick={close}>
            <X size={17} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
export function InspectPanel({
  which,
  open,
  close,
  data,
}: {
  which: Inspect;
  open: (d: Inspect) => void;
  close: () => void;
  data: Snapshot;
}) {
  const [info, setInfo] = useState<Details | null>(null);
  const [logs, setLogs] = useState<Log[]>([]);
  const [error, setError] = useState('');
  const { task, agent, call, event } = which;
  const callId = call || String(event?.metadata.call_id || '');
  const params = new URLSearchParams();
  if (task) params.set('task', task);
  if (agent) params.set('agent', agent);
  if (callId) params.set('call', callId);
  const query = params.toString();
  const last = logs[logs.length - 1]?.event_id;
  const [more, setMore] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!query && event) return;
    if (event && !event.event_type.startsWith('model.')) return;
    apiGet<Details>(base + '/detail?' + query)
      .then((d) => {
        if (alive) {
          setInfo(d);
          setLogs(d.events);
          setMore(d.events.length === 200);
        }
      })
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [query, event]);
  async function older() {
    try {
      const result = await apiGet<{ events: Log[] }>(
        base + '/events?' + query + '&before=' + last + '&limit=200',
      );
      setLogs((l) => [...l, ...result.events]);
      setMore(result.events.length === 200);
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <Dialog title={which.title} close={close}>
      <div className="ct-inspect">
        {error && <p className="ct-error">{error}</p>}
        {event && (
          <>
            <h3>
              事件 #{event.event_id} · {new Date(event.timestamp).toLocaleString()}
            </h3>
            <dl>
              {Object.entries({ ...event, ...event.metadata })
                .filter(([k]) => k !== 'metadata')
                .map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{String(v ?? '—')}</dd>
                  </div>
                ))}
            </dl>
          </>
        )}
        {info && (
          <>
            {info.error && (
              <p className="ct-error">
                <CircleAlert size={14} />
                {info.error}
              </p>
            )}
            {info.output && (
              <>
                <h3>最近公开输出与结果摘要</h3>
                <p>{info.output}</p>
              </>
            )}
            <h3>模型请求 · 最近 {info.calls.length} 次</h3>
            {info.calls.map((c) => (
              <div className="ct-call" key={c.id}>
                <div>
                  <b>
                    {data.providers.find((p) => p.id === c.provider_id)?.name ?? '未保存或已移除'} ·{' '}
                    {c.model_id}
                  </b>{' '}
                  <Status value={c.status} />
                </div>
                <p>
                  {clock(c.started)} · {duration((c.ended || data.now) - c.started)} · {label(c.stage)}{' '}
                  {c.error_code && ' · ' + label(c.error_code)}
                </p>
                <p>
                  输入 {num(c.prompt)} / 输出 {num(c.completion)} / 缓存 {num(c.cached)} ·{' '}
                  {c.usage_source === 'provider'
                    ? '供应商报告'
                    : c.usage_source === 'estimated'
                      ? '按字符数估算'
                      : '无用量报告'}
                </p>
                <p>
                  {c.cost == null
                    ? '费用未知'
                    : (c.cost_source === 'actual' ? '供应商账单 ' : '估算 ') + price(c.cost, c.currency)}
                  {c.cost_source === 'estimated' &&
                    ' · ' +
                      (c.pricing.source === 'model' ? '模型价格' : '供应商价格') +
                      ' · 每百万 Token 输入 ' +
                      c.pricing.input +
                      ' / 输出 ' +
                      c.pricing.output +
                      ' ' +
                      c.currency}
                </p>
              </div>
            ))}
            {!event && (
              <>
                <h3>事件时间线</h3>
                <EventList events={logs} open={open} />
                {more && (
                  <button className="ghost-btn" onClick={older}>
                    更早事件
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
