import { useState } from 'react';
import {
  ArrowUpRight, BookmarkCheck, CheckCircle2, CircleDashed, GitFork, ListTree,
  MessagesSquare, Network, Pause, RefreshCw, ShieldAlert, XCircle,
} from 'lucide-react';
import type { PanelItem, TaskFeed } from '../lib/useTaskPanel';
import { TASK_STATUS_LABELS } from '../lib/types';
import './task-queue.css';

const kinds = {
  task: { label:'智能体协作', icon:Network },
  debate: { label:'多模型讨论', icon:MessagesSquare },
  workflow: { label:'工作流', icon:GitFork },
};
const stages: Record<string,string> = {
  independent:'独立作答', cross_review:'交叉评审', revise:'修订', review:'终审', done:'已完成',
};
const labels: Record<string,string> = {
  ...TASK_STATUS_LABELS, planning:'规划中', running:'运行中', cancelling:'取消中',
};
const time = (stamp: number) => new Date(stamp).toLocaleString('zh-CN',
  {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});

export function SyncLabel({feed, error}: {feed:TaskFeed; error?:boolean}) {
  const state = error ? 'retry' : feed.connection;
  return <div className="tq-sync" data-state={state}>
    <span role="status"><i/>{({connecting:'正在同步',retry:'同步中断 · 重连中',live:'实时同步',revoked:'请重新登录'})[state]}</span>
    <button type="button" aria-label="重新同步任务" title="重新同步任务" onClick={feed.refresh}><RefreshCw size={13}/></button>
  </div>;
}

function Job({item, open}: {item:PanelItem; open:(item:PanelItem)=>void}) {
  const {label,icon:Icon} = kinds[item.kind];
  const failed = item.status === 'failed' || item.status === 'rejected';
  const Mark = item.bucket === 'waiting' ? ShieldAlert : item.bucket === 'paused' ? Pause :
    item.status === 'completed' ? CheckCircle2 : failed ? XCircle : CircleDashed;
  const stage = item.kind === 'debate' ? [
    item.round_no ? '第 '+item.round_no+' / '+item.rounds+' 轮' : '', stages[item.stage || ''],
  ].filter(Boolean).join(' · ') : item.step;
  return <button type="button" className="tq-job" data-type={item.bucket} data-failed={failed}
      data-id={item.id} onClick={() => open(item)} title={item.goal}>
    <span><Icon size={13}/>{label}<time>{time(item.updated_at)}</time></span>
    <strong>{item.goal || label}</strong>
    {stage && <small>{stage}</small>}
    {!!item.total && <span className="tq-progress">
      <progress max={item.total} value={item.done} aria-label="已处理步骤"/>
      {item.done} / {item.total} 步
    </span>}
    <span className="tq-status"><Mark size={13}/>{labels[item.status] ?? item.status}
      <ArrowUpRight size={14}/>
    </span>
  </button>;
}

export default function TaskQueue({feed, open, history}: {
  feed:TaskFeed; open:(item:PanelItem)=>void; history:()=>void;
}) {
  const [tab, select] = useState<'all'|'waiting'|'recent'>('all');
  const waiting = feed.items.filter(t => t.bucket === 'waiting');
  const active = feed.items.filter(t => t.bucket === 'active');
  const paused = feed.items.filter(t => t.bucket === 'paused');
  const recent = feed.items.filter(t => t.bucket === 'recent').slice(0,5);
  const jobs = [...waiting,...active,...paused];
  const shown = tab === 'all' ? jobs : tab === 'waiting' ? waiting : recent;
  const ready = feed.connection === 'live';
  return <section className="tq" aria-label="本机任务">
    <div className="tq-top">
      <button type="button" onClick={history}><ListTree size={15}/>任务历史<ArrowUpRight size={12}/></button>
      <SyncLabel feed={feed}/>
    </div>
    <div className="tq-tabs">
      {([['all','当前',jobs.length],['waiting','待审批',waiting.length],['recent','最近',recent.length]] as const)
        .map(([id,label,n]) => <button type="button" key={id} aria-pressed={tab===id} onClick={() => select(id)}>
          {label}{ready && <b>{n}</b>}</button>)}
    </div>
    {!ready && <p className="tq-alert">{feed.connection === 'revoked' ? '账户已失效，重新登录后再查看。' :
      feed.connection === 'retry' ? '本地服务暂时不可用。已显示的记录可能不是最新状态。' : '正在获取本机任务…'}</p>}
    {ready && !shown.length && <div className="waiting-task">
      <BookmarkCheck size={19} aria-hidden="true"/>
      <strong>{tab==='all' ? '暂无进行中的任务' : tab==='recent' ? '暂无结束的任务' : '没有待审批的任务'}</strong>
      <p>{tab==='all' ? '协作任务、讨论和工作流的进度会在这里同步。' : tab==='recent' ? '这里保留最近结束的五条记录。' : '方案和工具需要你确认时会在这里显示。'}</p>
    </div>}
    {shown.length>0 && <div className="tq-list">
      {shown.map(item => <Job key={item.kind+item.id} item={item} open={open}/>)}
    </div>}
  </section>;
}
