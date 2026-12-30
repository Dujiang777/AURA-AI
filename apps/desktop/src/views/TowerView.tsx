import { useEffect, useState, type ReactNode } from 'react';
import WorkspaceAccess from '../components/WorkspaceAccess';
import WorkspaceIcon from '../components/WorkspaceIcon';
import {
  RefreshCw,
  Bot,
  Activity,
  ShieldCheck,
  CircleCheck,
  TriangleAlert,
  Coins,
  Layers,
  Play,
  ChevronRight,
  Cpu,
  Plus,
  Trash2,
  ArrowUpRight,
  Wallet,
  PanelsTopLeft,
  ScrollText,
} from 'lucide-react';
import {
  useTower,
  base,
  type Snapshot,
  type Usage,
  type Job,
  type Inspect,
  type Log,
  type Agent,
  type Rule,
} from '../lib/tower';
import { apiGet, apiPost, probeHost } from '../lib/api';
import type { ViewKey } from '../lib/nav';
import {
  Dialog,
  Empty,
  EventList,
  InspectPanel,
  More,
  Panel,
  Status,
  Trend,
  clock,
  duration,
  label,
  money,
  num,
  price,
  tokens,
} from '../components/TowerParts';
import { ProviderMark } from '../components/ModuleArt';
import AgentIcon from '../components/AgentIcon';
import { FilterBox } from '../components/SectionTabs';
import './tower.css';

const tabs = [
  ['overview', '总览', PanelsTopLeft],
  ['agents', 'Agent 监控', Bot],
  ['models', '模型监控', Cpu],
  ['tasks', '任务', Layers],
  ['cost', '用量与预算', Wallet],
  ['events', '实时事件', ScrollText],
  ['health', '系统健康', Activity],
] as const;
type Tab = (typeof tabs)[number][0];
type Props = { onNavigate: (key: ViewKey) => void; openConversation: (id: string) => void };
type Prompt = { title: string; message: string; path: string; body: object };
type Ask = (p: Prompt) => void;
type Open = (i: Inspect) => void;
const jobGroups = ['全部', '运行中', '待审批', '已完成', '失败', '已取消', '已暂停'];
function matches(t: Job, group: string) {
  return (
    group === '全部' ||
    (group === '运行中' ? t.running : group === '待审批' ? t.waiting : group === label(t.status))
  );
}
const byId = (data: Snapshot, id?: string) => data.tasks.find((t) => t.id === id);
const short = (text: string) => text.split(' · ').at(-1) || text;
const active = (d: Snapshot) => d.agents.filter((a) => a.running).length;

function Actions({ job, ask, agent }: { job: Job; ask: Ask; agent?: Agent }) {
  const choices =
    job.status === 'paused'
      ? ['resume', 'cancel']
      : job.running && job.status !== 'cancelling'
        ? ['pause', 'cancel']
        : ['failed', 'cancelled'].includes(job.status)
          ? ['retry']
          : [];
  if (agent?.running && job.running) choices.push('terminate');
  const actionText: Record<string, string> = {
    pause: '暂停',
    resume: '恢复',
    cancel: '取消任务',
    terminate: '终止 Agent',
    retry: '重试',
  };
  return (
    <>
      {choices.map((name) => (
        <button
          key={name}
          className="ghost-btn"
          onClick={() =>
            ask({
              title: actionText[name],
              path: '/action',
              body: {
                task_id: job.id,
                mode: job.mode,
                action: name,
                ...(name === 'terminate' ? { agent_id: agent?.id } : {}),
              },
              message:
                job.goal +
                '。' +
                ({
                  terminate:
                    job.mode === 'debate'
                      ? '将停止当前模型请求并将此参与者移出讨论。其他参与者继续运行。'
                      : '将中断此 Agent 所在的整个运行。已完成的文件操作不会回滚。',
                  retry: '将重新运行并可能产生费用。协作任务会重新规划，并重新请求审批。',
                  pause: '执行器会在下一个安全暂停点等待，已发送的模型请求可能继续计费。',
                  resume: '恢复后续步骤，可能产生费用。',
                  cancel: '会中断本次运行，已完成的操作不会回滚。',
                }[name] || ''),
            })
          }
        >
          {actionText[name]}
        </button>
      ))}
    </>
  );
}

function Meter({ data, select }: { data: Snapshot; select: (tab: Tab, group?: string) => void }) {
  const { agents, running_agents: active } = data.counts;
  const share = agents > 0 ? Math.min(active / agents, 1) : null;
  const cards = [
    ['等待审批', data.counts.waiting, ShieldCheck, 'tasks', '待审批'],
    ['运行任务', data.counts.running, Play, 'tasks', '运行中'],
    ['已完成', data.counts.completed, CircleCheck, 'tasks', '已完成'],
    ['失败任务', data.counts.failed, TriangleAlert, 'tasks', '失败'],
    ['今日 Token', data.today ? tokens(data.today) : '0', Layers, 'cost', ''],
    ['今日 API 费用', data.today ? money(data.today) : '—', Coins, 'cost', ''],
  ] as const;
  return (
    <div className="ct-counters">
      <section className="ct-utilization" aria-label="Agent 活跃占比">
        <div className="ct-gauge">
          <svg viewBox="0 0 110 110" aria-hidden="true">
            <circle cx="55" cy="55" r="52" strokeDasharray="1 4.445" strokeWidth="4" />
            <circle cx="55" cy="55" r="44" strokeWidth="8" />
            {share !== null && share > 0 && (
              <circle className="ct-share" cx="55" cy="55" r="44" strokeWidth="8"
                pathLength="1" strokeDasharray={share + ' 1'} transform="rotate(-90 55 55)" />
            )}
          </svg>
          <strong>{share === null ? '—' : Math.round(share * 100) + '%'}</strong>
          <span>活跃占比</span>
        </div>
        <div className="ct-agent-counts">
          <button type="button" onClick={() => select('agents')}>
            <span>Agent 总数</span><strong>{agents}</strong><ArrowUpRight size={15}/>
          </button>
          <button type="button" onClick={() => select('agents')}>
            <span>活跃 Agent</span><strong>{active}</strong><ArrowUpRight size={15}/>
          </button>
        </div>
      </section>
      {cards.map(([title, value, Icon, key, group]) => (
        <button key={title} type="button" className="ct-metric" data-attention={group && Number(value) > 0 ? group : undefined} onClick={() => select(key, group)}>
          <span>{title}</span>
          <Icon className="ct-metric-icon" aria-hidden="true" />
          <strong title={String(value)}>{value}</strong>
        </button>
      ))}
    </div>
  );
}

function Team({ data, open, ask, mini = false }: { data: Snapshot; open: Open; ask: Ask; mini?: boolean }) {
  return (
    <div className={mini ? 'ct-squad' : 'ct-team'}>
      {data.agents.map((a) => {
        const job = byId(data, a.task_id);
        const p = data.providers.find((p) => p.id === a.provider_id);
        const title = short(a.name);
        return (
          <article key={a.id + (a.call_id || a.task_id || '')} data-live={a.running}>
            <button
              className="ct-member"
              onClick={() => open({ title, task: a.task_id, agent: a.id })}
              title={a.name + ' · ' + a.role}
            >
              <div className="ct-avatar" data-agent={a.id}>
                {a.role === '讨论参与者' ? (
                  <ProviderMark vendor={p?.vendor || p?.kind || ''} />
                ) : (
                  <AgentIcon name={a.id} />
                )}
              </div>
              <div>
                <b>{title}</b>
                <Status value={a.status} />
              </div>
              {!mini && <ChevronRight size={15} />}
            </button>
            {!mini && (
              <>
                <small>
                  {a.role}
                  {a.enabled === false ? ' · 已停用' : ''}
                </small>
                <dl>
                  <div>
                    <dt>任务</dt>
                    <dd title={job?.goal}>{job?.goal || '—'}</dd>
                  </div>
                  <div>
                    <dt>供应商</dt>
                    <dd>{p?.name || '—'}</dd>
                  </div>
                  <div>
                    <dt>模型</dt>
                    <dd>{a.model_id || '—'}</dd>
                  </div>
                  <div>
                    <dt>阶段 / 耗时</dt>
                    <dd>
                      {label(a.stage)} · {a.started ? duration((a.ended ?? data.now) - a.started) : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt>累计用量</dt>
                    <dd>{tokens(a.usage)} Token</dd>
                  </div>
                  <div>
                    <dt>累计费用</dt>
                    <dd>{money(a.usage)}</dd>
                  </div>
                </dl>
                <small title={a.summary || undefined}>
                  {a.error_code
                    ? label(a.error_code)
                    : a.summary ||
                      (a.output_chars ? '公开输出 ' + num(a.output_chars) + ' 字符' : '暂无公开输出')}
                </small>
                <footer>
                  <button className="ct-link" onClick={() => open({ title, agent: a.id, task: a.task_id })}>
                    事件与详情 <ChevronRight size={13} />
                  </button>
                  {job && data.control && <Actions job={job} ask={ask} agent={a} />}
                </footer>
              </>
            )}
          </article>
        );
      })}
    </div>
  );
}

function Models({ data, ask, mini = false }: { data: Snapshot; ask: Ask; mini?: boolean }) {
  const [term, setTerm] = useState('');
  const list = data.models.filter((m) =>
    [m.label, m.model_id, data.providers.find((p) => p.id === m.provider_id)?.name]
      .join(' ')
      .toLowerCase()
      .includes(term.trim().toLowerCase()),
  );
  const sorted = list.sort(
    (a, b) => (b.active || 0) - (a.active || 0) || (b.last_call || 0) - (a.last_call || 0),
  );
  return (
    <>
      {!mini && (
        <div className="ct-tools">
          <FilterBox label="查找供应商或模型 ID" value={term} onChange={setTerm} />
          <small>连接结果仅代表该模型上次探测。成功率按已结束的成功与失败请求统计。</small>
        </div>
      )}
      {!sorted.length && <Empty>{term ? '没有匹配模型' : '尚未配置模型服务'}</Empty>}
      {mini ? (
        sorted.slice(0, 4).map((m) => {
          const p = data.providers.find((p) => p.id === m.provider_id);
          return (
            <div className="ct-row" key={m.provider_id + m.model_id}>
              <ProviderMark vendor={p?.vendor || p?.kind || ''} />
              <b>{m.model_id}</b>
              <small>{p?.name}</small>
              <span>{m.active || 0} 调用中</span>
            </div>
          );
        })
      ) : (
        <div className="ct-models">
          {sorted.map((m) => {
            const p = data.providers.find((p) => p.id === m.provider_id);
            const ended = (m.successes || 0) + (m.failures || 0);
            const ratio = (n?: number) => (ended ? (((n || 0) * 100) / ended).toFixed(1) + '%' : '—');
            return (
              <section key={m.provider_id + m.model_id} className="ct-panel">
                <header>
                  <ProviderMark vendor={p?.vendor || p?.kind || ''} />
                  <div>
                    <h2>{m.label || m.model_id}</h2>
                    <small>
                      {p?.name} · {m.model_id}
                    </small>
                  </div>
                  {data.control && (
                    <button
                      className="ghost-btn"
                      onClick={() =>
                        ask({
                          title: m.blocked ? '解除禁用' : '禁用模型',
                          message: m.model_id + ' · 只影响后续请求，不会为正在运行的任务自动换模型。',
                          path: '/model',
                          body: { provider_id: m.provider_id, model_id: m.model_id, disabled: !m.blocked },
                        })
                      }
                    >
                      {m.blocked ? '解除禁用' : '禁用'}
                    </button>
                  )}
                </header>
                <p>
                  {!m.enabled || !p?.enabled || m.blocked ? '已禁用 · ' : ''}
                  {m.probe
                    ? '上次探测' +
                      (m.probe.status === 'completed' ? '成功' : '失败') +
                      ' · ' +
                      clock(m.probe.ended)
                    : '尚未探测'}
                </p>
                <dl>
                  {[
                    ['调用中', m.active || 0],
                    ['成功率 / 错误率', ratio(m.successes) + ' / ' + ratio(m.failures)],
                    ['平均响应耗时', duration(m.latency)],
                    ['最近请求', clock(m.last_call)],
                    ['Token', tokens(m.usage)],
                    ['费用', money(m.usage)],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
function TaskList({
  jobs,
  data,
  ask,
  open,
  mini = false,
  go,
}: {
  jobs: Job[];
  data: Snapshot;
  ask: Ask;
  open: Open;
  mini?: boolean;
  go: Props['openConversation'];
}) {
  return (
    <>
      {!jobs.length && <Empty>暂无任务记录</Empty>}
      {jobs.map((t) => (
        <article className="ct-job" key={t.id}>
          <button className="ct-row" onClick={() => open({ task: t.id, title: t.goal })}>
            <Status value={t.status} />
            <b>{t.goal}</b>
            <small>
              {label(t.mode)} · {clock(t.created_at)}
            </small>
            <ChevronRight size={14} />
          </button>
          {!mini && (
            <>
              <div className="ct-meta">
                <span>{t.project_id ? data.projects[t.project_id] || '项目已移除' : '未关联项目'}</span>
                <span>Agent　{t.agents.map(short).join('、') || '—'}</span>
                <span>
                  {t.step || label(t.stage || t.status)}
                  {t.total
                    ? ' · ' + t.done + ' / ' + t.total + ' 步'
                    : t.rounds
                      ? ' · 第 ' + t.round_no + ' / ' + t.rounds + ' 轮'
                      : ''}
                </span>
                <span>
                  历时{' '}
                  {duration(
                    (t.running || t.waiting || t.status === 'paused' ? data.now : t.updated_at) -
                      t.created_at,
                  )}
                </span>
                <span>
                  {tokens(t.usage)} Token · {money(t.usage)}
                </span>
              </div>
              <footer>
                <button className="ct-link" onClick={() => open({ task: t.id, title: t.goal })}>
                  执行轨迹与结果
                </button>
                {t.conversation_id && (
                  <button className="ct-link" onClick={() => go(t.conversation_id!)}>
                    打开会话 <ArrowUpRight size={13} />
                  </button>
                )}
                {data.control && <Actions job={t} ask={ask} />}
              </footer>
            </>
          )}
        </article>
      ))}
    </>
  );
}

function Events({ data, open, ask }: { data: Snapshot; open: Open; ask: Ask }) {
  const [q, query] = useState(''),
    [kind, filter] = useState('');
  const [items, set] = useState<Log[]>([]),
    [before, page] = useState<number[]>([]);
  const [error, fail] = useState('');
  const tail = before.at(-1);
  useEffect(() => {
    let alive = true;
    const params = new URLSearchParams({ q, kind, limit: '80' });
    if (tail) params.set('before', String(tail));
    const timer = window.setTimeout(
      () =>
        apiGet<{ events: Log[] }>(base + '/events?' + params)
          .then((r) => {
            if (alive) {
              set(r.events);
              fail('');
            }
          })
          .catch((e) => alive && fail(e.message)),
      80,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [kind, q, tail, data.cursor]);
  return (
    <Panel
      title="全局事件"
      extra={
        data.control && (
          <button
            className="ct-link"
            onClick={() =>
              ask({
                title: '清理控制塔事件',
                message:
                  '清理至事件 #' +
                  data.cursor +
                  ' 的全局索引，保留原任务、审批审计与费用台账。此操作无法撤销。',
                path: '/clear',
                body: { through: data.cursor },
              })
            }
          >
            <Trash2 size={14} />
            清理历史
          </button>
        )
      }
    >
      <div className="ct-tools">
        <FilterBox
          label="搜索事件、模型、任务 ID"
          value={q}
          onChange={(v) => {
            query(v);
            page([]);
          }}
        />
        <select
          aria-label="事件类型"
          value={kind}
          onChange={(e) => {
            filter(e.target.value);
            page([]);
          }}
        >
          <option value="">全部类型</option>
          {Object.entries({
            agent: 'Agent',
            model: '模型',
            task: '任务',
            tool: '工具',
            debate: '讨论',
            workflow: '工作流',
            approval: '审批',
            mcp: 'MCP',
            budget: '预算',
            control: '控制',
            system: '系统',
            project: '项目',
            computer_use: '电脑操作',
            skill: '技能',
          }).map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
        {!!before.length && (
          <button className="ghost-btn" onClick={() => page(before.slice(0, -1))}>
            上一页
          </button>
        )}
        {items.length === 80 && (
          <button className="ghost-btn" onClick={() => page([...before, items.at(-1)!.event_id])}>
            更早事件
          </button>
        )}
      </div>
      {error && <p className="ct-error">{error}</p>}
      <EventList events={items} open={open} />
    </Panel>
  );
}

const scopes: Record<string, string> = {
  daily: '每日',
  monthly: '每月',
  task: '单任务',
  model: '单模型 · 每月',
};
function BudgetForm({
  data,
  close,
  ask,
  rule,
}: {
  data: Snapshot;
  close: () => void;
  ask: Ask;
  rule?: Rule;
}) {
  const [scope, change] = useState(rule?.scope || 'daily');
  return (
    <Dialog compact title="预算规则" close={close}>
      <form
        className="ct-budget"
        onSubmit={(e) => {
          e.preventDefault();
          const values = new FormData(e.currentTarget);
          const body: Record<string, unknown> = {
            scope,
            token_limit: Number(values.get('tokens')),
            cost_limit: Number(values.get('cost')),
            currency: values.get('currency'),
            warning: Number(values.get('warn')),
          };
          if (scope === 'task') body.target = values.get('target');
          if (scope === 'model') {
            const m = data.models[Number(values.get('model'))];
            body.target = m.model_id;
            body.provider_id = m.provider_id;
          }
          ask({
            title: '保存预算',
            message: '将覆盖同范围的规则。达到任一上限后暂停新请求，金额限额也会拦截无同币种价格的调用。',
            path: '/budgets',
            body,
          });
        }}
      >
        <label>
          范围
          <select value={scope} disabled={!!rule} onChange={(e) => change(e.target.value)}>
            {Object.entries(scopes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {scope === 'task' && (
          <label>
            任务
            <select name="target" required defaultValue={rule?.target}>
              <option value="">选择任务</option>
              {data.tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {label(t.mode)} · {t.goal}
                </option>
              ))}
            </select>
          </label>
        )}
        {scope === 'model' && (
          <label>
            模型
            <select
              name="model"
              required
              defaultValue={
                rule
                  ? data.models.findIndex(
                      (m) => m.model_id === rule.target && m.provider_id === rule.provider_id,
                    )
                  : ''
              }
            >
              <option value="">选择模型</option>
              {data.models.map((m, i) => (
                <option key={i} value={i}>
                  {data.providers.find((p) => p.id === m.provider_id)?.name} · {m.model_id}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Token 上限
          <input
            type="number"
            name="tokens"
            min={0}
            max={1e12}
            defaultValue={rule?.token_limit || ''}
            placeholder="留空不限"
          />
        </label>
        <label>
          金额上限
          <input
            type="number"
            name="cost"
            min={0}
            step="any"
            defaultValue={rule?.cost_limit || ''}
            placeholder="留空不限"
          />
        </label>
        <label>
          币种
          <input
            name="currency"
            required
            maxLength={3}
            pattern="[A-Z]{3}"
            defaultValue={rule?.currency || 'CNY'}
          />
        </label>
        <label>
          预警阈值 %
          <input name="warn" required type="number" min={1} max={100} defaultValue={rule?.warning || 80} />
        </label>
        <p>按本地日历统计已结算用量，已发出的请求不会中断，可能超过上限。至少设置一个正数限额。</p>
        <button className="primary-btn">检查并保存</button>
      </form>
    </Dialog>
  );
}

function Spending({
  data,
  ask,
  edit,
  open,
}: {
  data: Snapshot;
  ask: Ask;
  edit: (rule?: Rule) => void;
  open: Open;
}) {
  const [group, switchGroup] = useState('provider'),
    [period, change] = useState('monthly');
  const [items, setItems] = useState<Usage[]>([]),
    [err, error] = useState('');
  useEffect(() => {
    let alive = true;
    apiGet<{ items: Usage[] }>(base + '/usage?group=' + group + '&period=' + period)
      .then((r) => {
        if (alive) {
          setItems(r.items);
          error('');
        }
      })
      .catch((e) => alive && error(e.message));
    return () => {
      alive = false;
    };
  }, [group, period, data.cursor]);
  function name(r: Usage) {
    const p = (id: string | null | undefined) => data.providers.find((p) => p.id === id)?.name;
    return (
      {
        agent: data.agents.find((a) => a.id === r.label)?.name,
        provider: p(r.label),
        model: [p(r.provider_id), r.label].filter(Boolean).join(' · '),
        task: byId(data, r.label || '')?.goal,
        project: data.projects[r.label || ''],
      }[group] ||
      r.label ||
      '未关联'
    );
  }
  return (
    <>
      <div className="ct-two">
        {(['today', 'month'] as const).map((k, i) => (
          <Panel key={k} title={i ? '本月' : '今日'}>
            <h3>{tokens(data[k])} Token</h3>
            <p>{money(data[k])}</p>
            <small>
              输入 {num(data[k]?.input)}　输出 {num(data[k]?.output)}　缓存 {num(data[k]?.cached)}
            </small>
          </Panel>
        ))}
      </div>
      <Panel
        title="预算规则"
        extra={
          data.control && (
            <button className="ghost-btn" onClick={() => edit()}>
              <Plus size={14} />
              添加预算
            </button>
          )
        }
      >
        {!data.budgets.length && <p>尚未设置全局限额，原有任务和讨论预算仍然生效。</p>}
        {data.budgets.map((b) => (
          <div key={b.id} className="ct-rule">
            <div>
              <b>
                {scopes[b.scope]} {byId(data, b.target)?.goal || b.target}
              </b>
              <small>
                {b.token_limit ? num(b.tokens) + ' / ' + num(b.token_limit) + ' Token　' : ''}
                {b.cost_limit ? price(b.cost, b.currency) + ' / ' + b.cost_limit : ''} · {b.warning}% 预警
              </small>
              <progress max={1} value={Math.min(b.ratio, 1)} data-level={b.state} />
            </div>
            <span>
              {b.state === 'blocked'
                ? '已拦截'
                : b.state === 'warning'
                  ? '已预警'
                  : Math.round(b.ratio * 100) + '%'}
            </span>
            {data.control && (
              <>
                <button className="ct-link" onClick={() => edit(b)}>
                  调整
                </button>
                <button
                  className="icon-btn"
                  aria-label="删除预算"
                  onClick={() =>
                    ask({
                      title: '删除预算',
                      message: '删除后不再执行这条限制。',
                      path: '/budgets/' + b.id + '/remove',
                      body: {},
                    })
                  }
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </div>
        ))}
      </Panel>
      <Panel
        title="用量明细"
        extra={
          <button className="ct-link" onClick={() => open({ title: '计费依据' })}>
            逐笔核对 <ChevronRight size={13} />
          </button>
        }
      >
        <div className="ct-tools">
          <select aria-label="费用分组" value={group} onChange={(e) => switchGroup(e.target.value)}>
            {Object.entries({
              provider: '供应商',
              model: '模型',
              agent: 'Agent',
              project: '项目',
              task: '任务',
              day: '日期',
            }).map(([k, v]) => (
              <option key={k} value={k}>
                按{v}
              </option>
            ))}
          </select>
          <select aria-label="统计周期" value={period} onChange={(e) => change(e.target.value)}>
            <option value="daily">今日</option>
            <option value="monthly">本月</option>
            <option value="all">全部</option>
          </select>
        </div>
        {err && <p className="ct-error">{err}</p>}
        {!!items.length ? (
          <div className="ct-table">
            <table>
              <thead>
                <tr>
                  {['归属', '请求', '输入', '输出', '缓存', '实际费用', '估算费用', '未知费用'].map((x) => (
                    <th key={x}>{x}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((r, i) => (
                  <tr key={i}>
                    <td>
                      {name(r)}
                      {r.estimates ? ' ≈' : ''}
                    </td>
                    <td>{r.calls}</td>
                    <td>{num(r.input)}</td>
                    <td>{num(r.output)}</td>
                    <td>{num(r.cached)}</td>
                    <td>{money(r, 'actual')}</td>
                    <td>{money(r, 'estimated')}</td>
                    <td>{r.unknown} 笔</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>本周期暂无模型调用记录</Empty>
        )}
        <small>
          仅统计接入控制塔后的调用。≈ 表示含估算，*
          表示部分用量未返回。缓存已包含在输入中。估算按调用时的模型或供应商单价计算，未单列缓存折扣。
        </small>
      </Panel>
    </>
  );
}

function Health({ data, state }: { data: Snapshot; state: string }) {
  const [host, setHost] = useState('检测中');
  useEffect(() => {
    void probeHost().then(setHost);
  }, []);
  const h = data.health;
  return (
    <>
      <Panel title="本机运行环境">
        <dl className="ct-health">
          {[
            ['Rust Host', host],
            ['Python Sidecar', '本地 API 已响应'],
            ['Agent Runtime', h.runtime ? '已初始化' : '未初始化'],
            ['SQLite', h.database ? '读取成功' : '读取异常'],
            ['SSE 事件流', state],
            ['执行器', data.tools.filter((t) => t.status === 'running').length + ' 个工具执行中'],
            ['电脑操作', label(h.extensions.computer_use?.status || '未接入')],
            ['技能运行时', label(h.extensions.skill?.status || (h.skill_ready ? 'ready' : '未接入'))],
            ['运行任务', data.counts.running],
            [
              '本地存储',
              (h.disk_free / 2 ** 30).toFixed(1) + ' / ' + (h.disk_total / 2 ** 30).toFixed(1) + ' GB 可用',
            ],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </Panel>
      <Panel title="MCP 服务">
        <small>显示最后一次检测记录</small>
        {!h.mcp.length && <Empty>暂无 MCP 服务</Empty>}
        {h.mcp.map((m) => (
          <div key={m.id} className="ct-row">
            <b>{m.name}</b>
            <span>{m.transport}</span>
            <small>
              {m.enabled ? label(m.last_status || '未探测') : '已禁用'} · {clock(m.last_checked_at)}
            </small>
          </div>
        ))}
      </Panel>
    </>
  );
}

export default function TowerView({ onNavigate, openConversation }: Props) {
  const { data, state, problem, refresh } = useTower();
  const [tab, setTab] = useState<Tab>('overview'),
    [group, setGroup] = useState('全部'),
    [filter, search] = useState('');
  const [stack, inspect] = useState<Inspect[]>([]),
    [prompt, confirm] = useState<Prompt | null>(null);
  const [budget, edit] = useState<Rule | null | undefined>(null);
  const [busy, working] = useState(false),
    [error, fail] = useState('');
  const open: Open = (i) => inspect((old) => [...old, i]);
  const select = (key: Tab, g?: string) => {
    setTab(key);
    setGroup(g || '全部');
    search('');
  };
  useEffect(() => {
    if (!data) {
      inspect([]);
      confirm(null);
      edit(null);
    }
  }, [data === null]);
  async function submit() {
    if (!prompt || busy) return;
    working(true);
    fail('');
    try {
      await apiPost(base + prompt.path, { ...prompt.body, confirm: true });
      confirm(null);
      edit(null);
      refresh();
    } catch (e) {
      fail(e instanceof Error ? e.message : '操作失败');
    } finally {
      working(false);
    }
  }
  const ask: Ask = (p) => {
    fail('');
    confirm(p);
  };
  const button = (k: Tab) => <More onClick={() => select(k)} />;
  const detail = stack.at(-1);
  let content: ReactNode = null;
  if (data) {
    const d = data;
    const jobs = d.tasks.filter(
      (t) => matches(t, group) && t.goal.toLowerCase().includes(filter.trim().toLowerCase()),
    );
    const recent = (
      <Panel title="最近执行记录" extra={button('tasks')}>
        <TaskList jobs={d.tasks.slice(0, 5)} data={d} open={open} ask={ask} mini go={openConversation} />
      </Panel>
    );
    const tools = (
      <Panel
        title="最近工具调用"
        extra={
          <button className="ct-link" onClick={() => onNavigate('tools')}>
            工具中心 <ArrowUpRight size={13} />
          </button>
        }
      >
        {!d.tools.length && <Empty>暂无工具调用</Empty>}
        {d.tools.slice(0, 5).map((t) => (
          <div key={t.id} className="ct-row">
            <Status value={t.status} />
            <b>{t.tool_name}</b>
            <small>{t.status === 'running' ? duration(d.now - t.created_at) : duration(t.duration_ms)}</small>
          </div>
        ))}
      </Panel>
    );
    const errors = (
      <Panel title="最近异常" extra={button('events')}>
        {!d.errors.length && <Empty>暂无异常记录</Empty>}
        {d.errors.slice(0, 5).map((e) => (
          <button
            key={e.event_id}
            className="ct-row"
            onClick={() =>
              open({
                title: e.category,
                task: e.task_id || undefined,
                event: { ...e, metadata: { error: e.code } },
              })
            }
          >
            <TriangleAlert size={14} />
            <b>
              {e.category} · {label(e.code || e.event_type)}
            </b>
            <small>{clock(e.timestamp)}</small>
          </button>
        ))}
      </Panel>
    );
    const timeline = (
      <Panel title="系统事件" extra={button('events')}>
        <EventList events={d.system.slice(0, 4)} open={open} />
      </Panel>
    );
    switch (tab) {
      case 'overview':
        content = (
          <>
            <Meter data={d} select={select} />
            <div className="ct-two">
              <Panel title="Agent 实时状态" extra={button('agents')}>
                <Team data={d} mini open={open} ask={ask} />
              </Panel>
              <Trend data={d} />
              <Panel
                title="模型调用"
                extra={
                  <button className="ct-link" onClick={() => onNavigate('models')}>
                    模型中心
                    <ArrowUpRight size={13} />
                  </button>
                }
              >
                {d.calls.map((c) => (
                  <button
                    key={c.id}
                    className="ct-row"
                    onClick={() => open({ title: c.model_id, call: c.id })}
                  >
                    <Status value={c.status} />
                    <b>{c.model_id}</b>
                    <small>
                      {label(c.stage)} · {duration(d.now - c.started)}
                    </small>
                  </button>
                ))}
                <Models data={d} mini ask={ask} />
              </Panel>
              <Panel title="任务时间线" extra={button('events')}>
                <EventList events={d.events.filter((e) => e.task_id).slice(0, 5)} open={open} />
              </Panel>
              {errors}
              {recent}
              {tools}
              {timeline}
            </div>
          </>
        );
        break;
      case 'agents':
        content = (
          <>
            <small>{active(d)} 个执行实例活跃 · 点击卡片查看公开输出与调用记录</small>
            <Team data={d} open={open} ask={ask} />
          </>
        );
        break;
      case 'models':
        content = (
          <>
            <button className="ct-link" onClick={() => onNavigate('models')}>
              在模型中心配置服务和价格 <ArrowUpRight size={14} />
            </button>
            <Models data={d} ask={ask} />
          </>
        );
        break;
      case 'tasks':
        content = (
          <>
            {!!d.approvals.length && (
              <Panel title="等待审批">
                {d.approvals.map((a) => {
                  const t = byId(d, a.task_id);
                  return (
                    <div key={a.id} className="ct-row">
                      <b>{t?.goal || a.action}</b>
                      <small>
                        {a.risk_level} · {clock(a.created_at)}
                      </small>
                      <button
                        className="ct-link"
                        onClick={() =>
                          t?.status === 'awaiting_approval' && t.conversation_id
                            ? openConversation(t.conversation_id)
                            : onNavigate('tools')
                        }
                      >
                        查看审批
                        <ArrowUpRight size={14} />
                      </button>
                    </div>
                  );
                })}
              </Panel>
            )}
            <Panel
              title="全部任务"
              extra={<FilterBox label="搜索任务名称" value={filter} onChange={search} />}
            >
              <div className="ct-pills">
                {jobGroups.map((x) => (
                  <button key={x} aria-pressed={group === x} onClick={() => setGroup(x)}>
                    {x} {d.tasks.filter((t) => matches(t, x)).length}
                  </button>
                ))}
              </div>
              <TaskList jobs={jobs} data={d} ask={ask} open={open} go={openConversation} />
            </Panel>
          </>
        );
        break;
      case 'cost':
        content = <Spending data={d} ask={ask} open={open} edit={edit} />;
        break;
      case 'events':
        content = <Events data={d} open={open} ask={ask} />;
        break;
      case 'health':
        content = (
          <>
            <Health data={d} state={state} />
            <div className="ct-two">
              {errors}
              {timeline}
            </div>
          </>
        );
        break;
    }
  }
  return (
    <div className="ct-root fade-up">
      <div className="ct-head">
        <span className="ct-logo">
          <WorkspaceIcon name="tower" size={26} />
        </span>
        <div>
          <h1>AI 控制塔</h1>
          <span>全局运行监控</span>
        </div>
        <div className="ct-live">
          <Status value={state === '实时连接' ? 'ready' : 'idle'} />
          <span>{state}</span>
          <time>{clock(data?.now, true)}</time>
        </div>
        <button className="ghost-btn" aria-label="刷新控制塔" onClick={refresh}>
          <RefreshCw size={14} />
        </button>
      </div>
      {!data && state === '未授权' ? <WorkspaceAccess tower retry={refresh}/> : problem && (
        <div className="ct-error">
          {problem} {data && '下方为上次快照。'}
        </div>
      )}
      {!data && !problem && <Empty>正在读取运行快照…</Empty>}
      {data && (
        <>
          <nav aria-label="控制塔分区">
            {tabs.map(([k, title, Icon]) => (
              <button key={k} aria-pressed={tab === k} onClick={() => select(k)}>
                <Icon size={15} />
                {title}
              </button>
            ))}
          </nav>
          {data.budgets.some((b) => b.state !== 'normal') && (
            <button className="ct-warning" onClick={() => select('cost')}>
              <TriangleAlert size={14} />
              {data.budgets.some((b) => b.state === 'blocked')
                ? '已达到预算上限，相关新请求已暂停'
                : '预算即将用尽'}{' '}
              · 查看预算
            </button>
          )}
          {!data.control && <small>当前身份仅可查看监控数据。</small>}
          {content}
          {detail && (
            <InspectPanel
              key={stack.length}
              which={detail}
              data={data}
              open={open}
              close={() => inspect(stack.slice(0, -1))}
            />
          )}
          {budget !== null && <BudgetForm data={data} close={() => edit(null)} ask={ask} rule={budget} />}
          {prompt && (
            <Dialog
              compact
              title={prompt.title}
              close={() => {
                if (!busy) confirm(null);
              }}
            >
              <div className="ct-confirm">
                <p>{prompt.message}</p>
                {error && <p className="ct-error">{error}</p>}
                <footer>
                  <button className="ghost-btn" disabled={busy} onClick={() => confirm(null)}>
                    返回
                  </button>
                  <button disabled={busy} className="primary-btn" onClick={submit}>
                    {busy ? '正在提交…' : '确认操作'}
                  </button>
                </footer>
              </div>
            </Dialog>
          )}
        </>
      )}
    </div>
  );
}
