import { useState } from 'react';
import {
  Check,
  Copy,
  Star,
  Square,
  Trash2,
  ArrowUpRight,
  RotateCcw,
  Eye,
  Download,
  CornerDownRight,
  GitBranch,
} from 'lucide-react';
import Markdown from '../components/Markdown';
import { ProviderMark } from '../components/ModuleArt';
import {
  pending,
  statusText,
  time,
  type Job,
  type Metrics,
  type Visit,
  type Employee,
} from '../lib/studio';
import RelayButton, { sourceName } from './RelayButton';
import type { Provider } from '../lib/types';

function Stats({ data: m }: { data: Metrics }) {
  const cost =
    m.cost == null
      ? '未知'
      : (m.cost_source === 'actual' ? '实付 ' : '估算 ') + Number(m.cost.toPrecision(4)) + ' ' + m.currency;
  return (
    <div className="st-metrics">
      <span>
        首字<b>{m.ttft == null ? '—' : m.ttft + ' ms'}</b>
      </span>
      <span>
        总耗时<b>{m.duration == null ? '—' : (m.duration / 1000).toFixed(2) + ' s'}</b>
      </span>
      <span>
        Token / 秒
        <b>
          {!m.duration || m.completion == null || m.ttft == null || m.duration <= m.ttft
            ? '—'
            : '≈ ' + ((m.completion * 1000) / (m.duration - m.ttft)).toFixed(1)}
        </b>
      </span>
      <span>
        输入 / 输出
        <b>
          {m.prompt == null
            ? '—'
            : (m.usage_source === 'estimated' ? '≈ ' : '') + m.prompt + ' / ' + m.completion}
        </b>
      </span>
      <span>
        费用<b>{cost}</b>
      </span>
    </div>
  );
}
function download(job: Job, index: number) {
  const item = job.items[index];
  const url = URL.createObjectURL(new Blob([item.answer], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'AURA-' + job.kind + '-' + job.id.slice(0, 8) + '-' + 'ABCD'[index] + '.md';
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export default function StudioResult({
  visit,
  employees,
  job,
  providers,
  busy,
  act,
  again,
  handoff,
}: {
  job: Job;
  visit: Visit;
  employees: Employee[];
  providers: Provider[];
  busy: boolean;
  act: (what: 'cancel' | 'erase' | 'score', scores?: number[]) => void;
  again: () => void;
  handoff: (s: string) => void;
}) {
  const [scores, set] = useState(() => job.items.map(() => 0));
  const [copied, mark] = useState(-1);
  const ready = !pending(job.status);
  const source = job.source;
  const recipient = (id?: string | null) => employees.find((s) => s.id === id)?.profile.name;
  const rating = job.kind === 'arena' && ['completed', 'partial'].includes(job.status) && !job.scores;
  const chosen = job.items.every((o, i) => o.status !== 'completed' || scores[i] > 0);
  return (
    <section className="st-review">
      <div className="st-card">
        <header>
          <h3>
            <span className="st-tag">{statusText[job.status]}</span>
            {job.kind === 'arena' ? job.category : recipient(job.staff)}
            <small>{time(job.created)}</small>
          </h3>
          <div className="st-row">
            {ready ? (
              <>
                <button onClick={again}>
                  <RotateCcw size={14} />
                  {source ? '仅复用要求' : '复用题目'}
                </button>
                <button disabled={busy} onClick={() => act('erase')} title="删除记录" aria-label="删除记录">
                  <Trash2 size={14} />
                </button>
              </>
            ) : (
              <button disabled={busy} onClick={() => act('cancel')}>
                <Square size={13} />
                取消运行
              </button>
            )}
          </div>
        </header>
        {source && (
          <div className="st-origin">
            <header>
              <h3>
                <GitBranch size={15} />
                {recipient(source.staff) || sourceName(source)}
                <ArrowUpRight size={14} />
                {recipient(job.staff)}
              </h3>
              {source.id ? (
                <button onClick={() => visit({ ...source, id: source.id! })}>
                  查看来源
                  <ArrowUpRight size={13} />
                </button>
              ) : (
                <small>来源已删除</small>
              )}
            </header>
            <details>
              <summary>随单资料 · {source.excerpt.length.toLocaleString()} 字</summary>
              <div className="st-question">{source.excerpt}</div>
            </details>
          </div>
        )}
        <div className="st-question">{job.prompt}</div>
        {job.children.length > 0 && (
          <div className="st-children">
            {job.children.map((c) => (
              <button key={c.id} onClick={() => visit(c)}>
                <CornerDownRight size={14} />
                <b>
                  {job.kind === 'arena' ? '回答 ' + 'ABCD'[c.seat] + ' → ' : ''}
                  {recipient(c.staff)}
                </b>
                <span>{c.title}</span>
                <small>{statusText[c.status]}</small>
              </button>
            ))}
          </div>
        )}
        {job.hidden && (
          <p className="st-note">
            盲评期间隐藏身份和用量。模型可能在正文中透露身份。每个有效回答可评 1 到 5 星。
          </p>
        )}
      </div>
      <div className={job.items.length === 1 ? '' : 'st-outputs'}>
        {job.items.map((item, i) => {
          const p = providers.find((p) => p.id === item.provider);
          const score = job.scores?.[i] || scores[i];
          return (
            <article className="st-card st-result" key={i} data-seat={i}>
              <header>
                <h3>
                  {job.kind === 'arena' && <span className="st-letter">{'ABCD'[i]}</span>}
                  {item.model && <ProviderMark vendor={p?.vendor || p?.kind || ''} />}
                  <span>
                    {item.model || '匿名回答'}
                    <small>{item.model ? p?.name || '原服务已移除' : ''}</small>
                  </span>
                </h3>
                <span className={'st-state ' + item.status}>{statusText[item.status]}</span>
              </header>
              {item.metrics && <Stats data={item.metrics} />}
              <div className="st-answer">
                {item.error && <p role="alert">{item.error}</p>}
                {item.answer ? (
                  <Markdown content={item.answer} />
                ) : pending(item.status) ? (
                  <span className="st-note">等待可见输出…</span>
                ) : null}
              </div>
              {item.status === 'completed' && (
                <footer>
                  {job.kind === 'arena' && (rating || !!job.scores?.length) && (
                    <div className="st-stars">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          className={n <= score ? 'lit' : ''}
                          disabled={!rating || busy}
                          aria-label={'回答 ' + 'ABCD'[i] + ' ' + n + ' 星'}
                          onClick={() => set(scores.map((v, j) => (j === i ? n : v)))}
                        >
                          <Star size={17} fill={n <= score ? 'currentColor' : 'none'} />
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    className="ghost-btn"
                    aria-label="复制回答"
                    onClick={() =>
                      navigator.clipboard
                        .writeText(item.answer)
                        .then(() => mark(i))
                        .catch(() => mark(-2))
                    }
                  >
                    {copied === i ? <Check size={15} /> : <Copy size={15} />}
                    {copied === -2 ? '请手动复制' : ''}
                  </button>
                  {!job.hidden && (
                    <button
                      className="ghost-btn"
                      onClick={() => download(job, i)}
                      title="下载 Markdown"
                      aria-label="下载 Markdown"
                    >
                      <Download size={15} />
                    </button>
                  )}
                  {!job.hidden && (
                    <button className="ghost-btn" onClick={() => handoff(item.answer)}>
                      <ArrowUpRight size={14} />
                      转任务
                    </button>
                  )}
                  {!job.hidden && ready && ['completed', 'partial'].includes(job.status) && (
                    <RelayButton
                      visit={visit}
                      source={{
                        kind: job.kind,
                        id: job.id,
                        staff: job.staff,
                        seat: i,
                        excerpt: item.answer,
                      }}
                    />
                  )}
                </footer>
              )}
            </article>
          );
        })}
      </div>
      {rating && (
        <div className="st-card">
          <footer>
            <span className="st-note">评分计入个人榜单和「{job.category}」路由推荐，提交后不可更改。</span>
            <button className="ghost-btn" disabled={busy} onClick={() => act('score', [])}>
              <Eye size={15} />
              {job.hidden ? '跳过评分并揭晓' : '不评分'}
            </button>
            <button className="primary-btn" disabled={!chosen || busy} onClick={() => act('score', scores)}>
              {job.hidden ? '评分并揭晓' : '提交评分'}
            </button>
          </footer>
        </div>
      )}
    </section>
  );
}
