import { useState } from 'react';
import {
  MessageCirclePlus,
  Send,
  ArrowRight,
  Check,
  Network,
  Trophy,
  EyeOff,
  Vote,
  Lightbulb,
  Swords,
  ShieldHalf,
} from 'lucide-react';
import { apiPost } from '../lib/api';
import type { DebateSession, DebateParticipant, DebateOpinion, DebateOptions } from '../lib/types';

export const formats = [
  {
    id: 'sides',
    label: '正反辩论',
    icon: Swords,
    hint: '立场交替',
    guide: '奇数席正方，偶数席反方。评审比较前提和反例。',
    example: '小团队应先做桌面应用，再考虑云端协作吗？',
  },
  {
    id: 'experts',
    label: '专家委员会',
    icon: Network,
    hint: '分工会审',
    guide: '依次从产品、技术、成本、质量等专业视角评估。',
    example: '为团队引入本地知识库，哪些问题必须在试点前解决？',
  },
  {
    id: 'blind',
    label: '匿名互评',
    icon: EyeOff,
    hint: '按编号互评',
    guide: '发给模型的方案标签只有编号，界面仍显示身份。正文可能包含身份信息。',
    example: '给出最适合独立开发者的版本发布流程。',
  },
  {
    id: 'vote',
    label: '投票决策',
    icon: Vote,
    hint: '记录有效票',
    guide: '互评时每席可选一个其他方案。自投、弃权和无效编号不计票。',
    example: '为开源桌面工具提出最值得优先开发的一个能力，兼顾开发成本与用户收益。',
  },
  {
    id: 'tournament',
    label: '淘汰赛',
    icon: Trophy,
    hint: '逐轮筛选',
    guide: '建议至少三席。有效票过半才淘汰最低票方案，全部同票保留。定稿人从晋级者中选。',
    example: '提出低成本获取第一批种子用户的方案，按可执行性和周期评选。',
  },
  {
    id: 'redblue',
    label: '红蓝评审',
    icon: ShieldHalf,
    hint: '压力测试',
    guide: '红队寻找业务失败情景，蓝队提出可验证的防范和恢复措施。',
    example: '审查一次跨地区新品发布计划，重点关注供应链和客服压力。',
  },
  {
    id: 'ideas',
    label: '头脑风暴',
    icon: Lightbulb,
    hint: '先发散再收敛',
    guide: '从不同角度发散，用低成本实验验证创意。',
    example: '设计一种让用户更快找回上周工作进度的交互。',
  },
].map((f) => ({
  ...f,
  template: '议题与背景：\n判断标准：\n限制条件：',
  placeholder: '写下要讨论的议题、判断标准和关键限制…',
}));

export function DebateDesk({
  session,
  active,
  onNotes,
}: {
  session: DebateSession;
  active: boolean;
  onNotes: (notes: DebateOptions['notes']) => void;
}) {
  const [text, set] = useState(''),
    [busy, lock] = useState(false),
    [err, fail] = useState('');
  const { notes = [], tallies = [] } = session.options;
  const can = active && session.stage !== 'review' && notes.length < 6;
  async function submit() {
    lock(true);
    fail('');
    try {
      const res = await apiPost<{ notes: DebateOptions['notes'] }>(
        '/api/v1/debates/' + session.id + '/intervene',
        { text },
      );
      set('');
      onNotes(res.notes);
    } catch (e) {
      fail(e instanceof Error ? e.message : '补充失败');
    } finally {
      lock(false);
    }
  }
  if (!can && !notes.length && !tallies.length) return null;
  return (
    <div className="db-inputs">
      {can && (
        <div className="db-add">
          <MessageCirclePlus size={18} />
          <input
            aria-label="中途补充"
            maxLength={800}
            value={text}
            onChange={(e) => set(e.target.value)}
            placeholder="给后续阶段补充要求，与参会模型共享…"
            onKeyDown={(e) => {
              if (!e.nativeEvent.isComposing && e.key === 'Enter' && text.trim() && !busy) void submit();
            }}
          />
          <button className="primary-btn" onClick={submit} disabled={!text.trim() || busy}>
            <Send size={14} />
            补充
          </button>
        </div>
      )}
      {err && (
        <p role="alert" className="text-danger">
          {err}
        </p>
      )}
      {notes.length > 0 && (
        <details>
          <summary>用户补充 · {notes.length} 条 · 已开始的调用不变</summary>
          {notes.map((n, i) => (
            <p key={i}>
              {i + 1}. {n.text}
            </p>
          ))}
        </details>
      )}
      {tallies.map((t) => (
        <div className="db-tally" key={t.round}>
          <b>
            第 {t.round} 轮 · {Object.keys(t.votes).length} 票
          </b>
          {Object.entries(t.totals).map(([ref, count]) => (
            <span key={ref} data-out={t.out.includes(ref)}>
              {ref} <strong>{count}</strong> {t.out.includes(ref) && '淘汰'}
            </span>
          ))}
          <details>
            <summary>查看票向</summary>
            {Object.entries(t.votes).map(([a, b]) => (
              <p key={a}>
                {a} → {b}
              </p>
            ))}
            票数只表示方案偏好，不代表事实正确。
          </details>
        </div>
      ))}
    </div>
  );
}

export function OpinionMap({
  people,
  opinions,
  select,
  current,
}: {
  people: DebateParticipant[];
  opinions: DebateOpinion[];
  current: string;
  select: (s: string) => void;
}) {
  const points = people.map((p, i) => ({
    p,
    x: 200 + 138 * Math.cos((i * Math.PI * 2) / people.length),
    y: 110 + 76 * Math.sin((i * Math.PI * 2) / people.length),
  }));
  return (
    <div className="db-network">
      <svg viewBox="0 0 400 220" role="img" aria-label="模型间的意见流向">
        <defs>
          <marker
            id="dbArrow"
            viewBox="0 0 10 10"
            markerWidth="5"
            markerHeight="5"
            refX="8"
            refY="5"
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10Z" fill="var(--accent)" />
          </marker>
        </defs>
        {points.flatMap((a) =>
          points.map((b) => {
            const n = opinions.filter(
              (o) => o.from_participant_id === a.p.id && o.target_participant_id === b.p.id,
            ).length;
            if (!n || a === b) return null;
            const dx = b.x - a.x,
              dy = b.y - a.y,
              d = Math.hypot(dx, dy),
              u = dx / d,
              v = dy / d;
            return (
              <path
                key={a.p.id + b.p.id}
                d={
                  'M' +
                  (a.x + u * 19 - v * 6) +
                  ' ' +
                  (a.y + v * 19 + u * 6) +
                  ' q' +
                  (dx / 2 - u * 21 - v * 30) +
                  ' ' +
                  (dy / 2 - v * 21 + u * 30) +
                  ' ' +
                  (dx - 42 * u) +
                  ' ' +
                  (dy - 42 * v)
                }
                markerEnd="url(#dbArrow)"
                stroke="var(--accent)"
                strokeWidth={Math.min(4, 1 + n * 0.45)}
                fill="none"
                opacity={!current || a.p.id === current || b.p.id === current ? 0.72 : 0.1}
              >
                <title>
                  {a.p.model} → {b.p.model} · {n} 条
                </title>
              </path>
            );
          }),
        )}
        {points.map(({ p, x, y }) => (
          <g
            key={p.id}
            transform={'translate(' + x + ',' + y + ')'}
            onClick={() => select(current === p.id ? '' : p.id)}
            style={{ cursor: 'pointer' }}
          >
            <circle
              r={18}
              fill={p.id === current ? 'var(--accent)' : 'var(--bg-elev)'}
              stroke="var(--accent)"
            />
            <text
              fontSize="12"
              textAnchor="middle"
              y={4}
              fill={p.id === current ? 'white' : 'var(--accent)'}
            >
              P{p.position + 1}
            </text>
          </g>
        ))}
      </svg>
      <div>
        <b>按模型查看往来意见</b>
        {people.map((p) => (
          <button
            key={p.id}
            aria-pressed={current === p.id}
            onClick={() => select(current === p.id ? '' : p.id)}
          >
            P{p.position + 1}
            <ArrowRight size={13} />
            <span>{p.model}</span>
            {p.id === current && <Check size={14} />}
          </button>
        ))}
      </div>
    </div>
  );
}
