import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, GitFork, List, Network } from 'lucide-react';
import { agentShortName } from '../lib/nav';
import type { WorkflowStepSpec } from '../lib/types';
import AgentIcon from './AgentIcon';
import './workflow-map.css';

type Step = WorkflowStepSpec;
const rowHeight = 106;

// Place independent steps in the same column, without assuming the API returns a sorted graph.
function layout(steps: Step[], available: number) {
  const gap = available >= 576 ? 60 : 36;
  const nodeWidth = Math.min(158, Math.max(117, Math.floor((available - 2 * gap) / 3)));
  const stride = nodeWidth + gap;
  const rank = new Map<string, number>();
  const columns: Step[][] = [];
  let pending = steps;
  while (pending.length) {
    const ready = pending.filter((s) => s.depends_on.every((k) => rank.has(k)));
    if (!ready.length) return null; // Preserve list access for malformed or incomplete graphs.
    columns.push(ready);
    for (const step of ready) rank.set(step.key, columns.length - 1);
    pending = pending.filter((s) => !rank.has(s.key));
  }
  const maxRows = Math.max(1, ...columns.map((c) => c.length));
  const nodes = columns.flatMap((col, x) =>
    col.map((step, i) => ({
      step,
      x: x * stride,
      y: 42 + rowHeight * ((maxRows - col.length) / 2 + i),
    })),
  );
  const byKey = new Map(nodes.map((n) => [n.step.key, n]));
  const edges = nodes.flatMap((to) =>
    to.step.depends_on.map((key) => {
      const from = byKey.get(key)!;
      const x1 = from.x + nodeWidth,
        x2 = to.x,
        y1 = from.y,
        y2 = to.y;
      const path =
        x2 - x1 > stride
          ? `M${x1},${y1} C${x1 + 44},${y1} ${x1 + 4},-16 ${x1 + 55},-16 H${x2 - 55} C${x2 - 4},-16 ${x2 - 44},${y2} ${x2},${y2}`
          : `M${x1},${y1} C${x1 + gap * 0.53},${y1} ${x2 - gap * 0.53},${y2} ${x2},${y2}`;
      return { from: key, to: to.step.key, path, x1, x2, y1, y2 };
    }),
  );
  return {
    nodes,
    edges,
    byKey,
    nodeWidth,
    width: (columns.length - 1) * stride + nodeWidth,
    height: (maxRows - 1) * rowHeight + 84,
  };
}

export default function WorkflowMap({ steps, children }: { steps: Step[]; children: ReactNode }) {
  const [available, setAvailable] = useState(600);
  const graph = useMemo(() => layout(steps, available), [steps, available]);
  const [selected, select] = useState('');
  const [list, showList] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const id = useId();
  const valid = !!graph && steps.length > 0;
  useLayoutEffect(() => {
    const scroll = container.current;
    if (!scroll) return;
    const resize = new ResizeObserver(([entry]) => setAvailable(Math.floor(entry.contentRect.width)));
    resize.observe(scroll);
    return () => resize.disconnect();
  }, [list, valid]);
  if (!graph || !steps.length) return <>{children}</>;
  const { nodes, edges, width, height, byKey, nodeWidth } = graph;
  const active = byKey.get(selected)?.step ?? nodes[0].step;
  const downstream = nodes.filter((n) => n.step.depends_on.includes(active.key));
  const choose = (key: string, focus = false) => {
    select(key);
    const i = nodes.findIndex((n) => n.step.key === key);
    const button = container.current?.querySelectorAll('button')[i];
    if (focus) button?.focus({ preventScroll: true });
    button?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };
  return (
    <div className="flow-visual">
      <div className="flow-view-bar">
        <div className="flow-switch" role="group" aria-label="工作流展示方式">
          <button type="button" aria-pressed={!list} onClick={() => showList(false)}>
            <Network size={14} />
            依赖图
          </button>
          <button type="button" aria-pressed={list} onClick={() => showList(true)}>
            <List size={15} />
            步骤列表
          </button>
        </div>
        <span>
          {steps.length} 个步骤 · {edges.length} 条依赖
        </span>
      </div>
      {list ? (
        children
      ) : (
        <div className="flow-board">
          <div className="flow-scroll" ref={container} role="group" aria-label="工作流步骤">
            <div className="flow-graph" style={{ width, height }}>
              <svg width={width} height={height} aria-hidden="true">
                {edges.map((e) => (
                  <g
                    key={JSON.stringify([e.from, e.to])}
                    className={e.from === active.key || e.to === active.key ? 'connected' : ''}
                  >
                    <path d={e.path} />
                    <path className="flow-trail" d={e.path} />
                    <circle cx={e.x1} cy={e.y1} r={2.6} />
                    <path d={`M${e.x2 - 6} ${e.y2 - 4}l5 4-5 4`} />
                  </g>
                ))}
              </svg>
              {nodes.map(({ step: s, x, y }, i) => (
                <button
                  type="button"
                  key={s.key}
                  className="flow-node"
                  aria-pressed={s === active}
                  aria-controls={id}
                  title={s.name + ' · ' + agentShortName(s.agent_key)}
                  style={{ left: x, top: y - 42, width: nodeWidth }}
                  onClick={() => choose(s.key)}
                  onKeyDown={(e) => {
                    const move: Record<string, number> = {
                      ArrowLeft: i - 1,
                      ArrowRight: i + 1,
                      ArrowUp: i - 1,
                      ArrowDown: i + 1,
                      Home: 0,
                      End: nodes.length - 1,
                    };
                    if (e.key in move) {
                      e.preventDefault();
                      const next = nodes[move[e.key]];
                      if (next) choose(next.step.key, true);
                    }
                  }}
                >
                  <span>
                    <AgentIcon name={s.agent_key} />
                    <small>{agentShortName(s.agent_key)}</small>
                    <b>{String(steps.indexOf(s) + 1).padStart(2, '0')}</b>
                  </span>
                  <strong>{s.name}</strong>
                </button>
              ))}
            </div>
          </div>
          <div id={id} className="flow-detail" aria-live="polite">
            <div key={active.key} className="fade-up">
              <header>
                <strong>{active.name}</strong>
                <code>{active.key}</code>
              </header>
              <p>
                {active.prompt
                  .split(/(\{(?:goal|output\.[^{}]+)\})/g)
                  .map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}
              </p>
              <div className="flow-links">
                {active.depends_on.map((key) => (
                  <button type="button" key={key} onClick={() => choose(key, true)}>
                    <GitFork size={13} />
                    依赖 {byKey.get(key)?.step.name}
                  </button>
                ))}
                {downstream.map(({ step: s }) => (
                  <button type="button" key={s.key} onClick={() => choose(s.key, true)}>
                    后续 {s.name}
                    <ArrowRight size={13} />
                  </button>
                ))}
                {!active.depends_on.length && !downstream.length && <span>独立步骤</span>}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
