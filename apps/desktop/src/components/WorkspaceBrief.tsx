import { useEffect, useState } from 'react';
import { ArrowUpRight, ChartNoAxesColumn, ChevronDown, ChevronRight, CirclePause, Download, ListChecks, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiGet } from '../lib/api';
import type { ActivityFilter } from '../lib/useLocalSearch';
import type { PanelItem, TaskFeed } from '../lib/useTaskPanel';
import { TASK_STATUS_LABELS, type ConversationSummary } from '../lib/types';
import './workspace-brief.css';

type Day = { day: string; messages: number; created: number };
export type BriefProps = {
  feed: TaskFeed;
  online: boolean;
  activity?: ActivityFilter;
  conversations: ConversationSummary[];
  onOpenTask: (item: PanelItem) => void;
  onHistory: () => void;
  onFilter: (value?: ActivityFilter) => void;
};

const metrics = { messages: '消息', created: '新对话' };
const buckets = [
  { id: 'waiting', name: '待审批', icon: ShieldCheck },
  { id: 'active', name: '进行中', icon: LoaderCircle },
  { id: 'paused', name: '已暂停', icon: CirclePause },
] as const;

function saveReport(days: Day[]) {
  const csv = ['日期,消息数（不含系统消息）,新建对话数', ...days.map(row =>
    [row.day, row.messages, row.created].join(','))].join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  link.download = 'AURA-Activity-' + days[0].day + '_' + days[days.length - 1].day + '.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function Activity({ online, conversations, activity, onFilter }: BriefProps) {
  const [period, setPeriod] = useState(7);
  const [metric, setMetric] = useState<ActivityFilter['metric']>('messages');
  const [hover, highlight] = useState('');
  const [data, setData] = useState<Day[]>([]);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!online) { setData([]); return; }
    let disposed = false;
    let serial = 0;
    let timer: number;
    let midnight: number;
    function refresh() {
      clearTimeout(timer);
      clearTimeout(midnight);
      const now = new Date();
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      midnight = window.setTimeout(refresh, next.getTime() - now.getTime());
      const request = ++serial;
      timer = window.setTimeout(async () => {
        try {
          const result = await apiGet<{ days: Day[] }>('/api/v1/task-panel/activity?period=30');
          if (disposed || serial !== request) return;
          setData(result.days);
          setError(false);
        } catch {
          if (disposed || serial !== request) return;
          setData([]);
          setError(true);
        }
      }, 120);
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      disposed = true;
      window.removeEventListener('focus', refresh);
      clearTimeout(timer);
      clearTimeout(midnight);
    };
  }, [online, conversations, retry]);

  const days = data.slice(-period);
  const peak = Math.max(1, ...days.map(d => d[metric]));
  const total = (m: keyof typeof metrics) => days.reduce((sum, d) => sum + d[m], 0);
  const focus = days.find(d => d.day === hover) ?? days.find(d => d.day === activity?.day);
  return <section className="activity-stats" aria-label="工作台活动">
    <header>
      <h2>工作概览</h2>
      <div className="periods" role="group" aria-label="统计周期">
        {[7, 30].map(n => <button type="button" key={n} aria-pressed={period === n}
          onClick={() => {
            setPeriod(n);
            if (activity && !data.slice(-n).some(d => d.day === activity.day)) onFilter();
          }}>{n} 天</button>)}
      </div>
      <button type="button" disabled={!online || !days.length} className="icon-btn" onClick={() => saveReport(days)}
        aria-label="导出活动统计" title="导出当前周期每日统计 CSV（不含对话内容）"><Download size={15} /></button>
    </header>
    <div className="activity-card">
      {!online || error || !days.length ? <div className="brief-error" role="status">
        {!online ? '本地服务离线' : error ? <>暂时无法获取统计
          <button type="button" onClick={() => { setError(false); setRetry(n => n + 1); }}>重试</button></> : '正在读取活动…'}
      </div> : <>
        <div className="activity-totals" role="group" aria-label="活动指标">
          {(['messages', 'created'] as const).map(m =>
            <button key={m} type="button" aria-pressed={metric === m} onClick={() => {
              setMetric(m);
              if (activity && activity.metric !== m) onFilter({ day: activity.day, metric: m });
            }} title={m === 'messages' ? '按消息发送时间统计，不含系统消息' : '按对话创建时间统计，包含空对话'}>
              <span>{metrics[m]}</span><b>{total(m).toLocaleString()}</b>
            </button>)}
          <small aria-live="polite">{focus ? <>{focus.day.slice(5).replace('-', '/')}<br />
            {focus[metric].toLocaleString()} 条</> : <>活跃天数<br />{days.filter(d => d.messages).length} 天</>}</small>
        </div>
        <div className="activity-bars" data-period={period} role="group" aria-label="按日期筛选对话">
          {days.map(({ day, ...counts }, i) => {
            const count = counts[metric];
            const selected = activity?.day === day && activity.metric === metric;
            return <button type="button" key={day} aria-pressed={selected} aria-label={day + ' ' + metrics[metric] + ' ' + count + ' 条'}
              onPointerEnter={() => highlight(day)} onPointerLeave={() => highlight('')}
              onFocus={() => highlight(day)} onBlur={() => highlight('')}
              onClick={() => { highlight(''); onFilter(selected ? undefined : { day, metric }); }}>
              <i style={{ height: (count / peak) * 100 + '%' }} data-empty={!count} />
              {(period === 7 || i % 6 === 0 || i === period - 1) &&
                <span>{i === period - 1 ? '今天' : day.slice(5).replace('-', '/')}</span>}
            </button>;
          })}
        </div>
      </>}
    </div>
  </section>;
}

function Jobs({ feed, onOpenTask, onHistory }: BriefProps) {
  const [tab, setTab] = useState<PanelItem['bucket']>();
  const groups = buckets.map(bucket => ({ ...bucket, records: feed.items.filter(item => item.bucket === bucket.id) }));
  const jobs = groups.flatMap(group => group.records);
  const items = tab ? jobs.filter(job => job.bucket === tab) : jobs;
  const live = feed.connection === 'live';
  return <section className="brief-jobs" aria-label="任务动态">
    <header><h2>任务动态</h2><button type="button" onClick={onHistory}>查看历史 <ArrowUpRight size={13} /></button></header>
    <div className="brief-queue">
      {!live ? <div className="brief-error" role="status">
        {feed.connection === 'connecting' ? '正在同步任务…' : feed.connection === 'retry' ? '正在重新连接' : '请重新登录'}
        {feed.connection === 'retry' && <button onClick={feed.refresh} aria-label="重新连接任务流"><RefreshCw size={14} /></button>}
      </div> : <>
        <div className="brief-buckets">
          {groups.map(({ id, name, icon: Icon, records }) =>
            <button type="button" key={id} data-bucket={id} aria-pressed={id === tab}
              onClick={() => setTab(tab === id ? undefined : id)}>
              <Icon size={15} />{name}<b>{records.length}</b>
            </button>)}
        </div>
        {items.length > 0 ? <div className="brief-items">
          {items.map(job => <button type="button" key={job.kind + job.id}
            title={job.goal} onClick={() => onOpenTask(job)}>
            <strong className="truncate">{job.goal}</strong><ChevronRight size={15} />
            <small className="truncate">{TASK_STATUS_LABELS[job.status] || job.status}{job.step && ' · ' + job.step}</small>
          </button>)}
        </div> : <p><ListChecks size={16} />{tab ? '该状态下暂无任务' : '当前没有进行中的任务'}</p>}
      </>}
    </div>
  </section>;
}

export default function WorkspaceBrief(props: BriefProps) {
  const [expanded, setExpanded] = useState(false);
  const open = props.feed.items.filter(job => job.bucket !== 'recent').length;
  const waiting = props.feed.connection === 'live' && props.feed.items.some(job => job.bucket === 'waiting');
  return <aside className="workspace-brief fade-up" data-priority={waiting} data-expanded={expanded || waiting}>
    {!waiting && <button type="button" className="brief-toggle" aria-expanded={expanded}
      onClick={() => setExpanded(v => !v)}>
      <ChartNoAxesColumn size={16} />工作概览与任务动态
      {props.feed.connection === 'live' && open > 0 && <b>{open} 项未结束</b>}
      <ChevronDown size={15} />
    </button>}
    {waiting && <Jobs key="jobs" {...props} />}
    <Activity key="activity" {...props} />
    {!waiting && <Jobs key="jobs" {...props} />}
  </aside>;
}
