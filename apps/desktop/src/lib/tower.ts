import { useEffect, useState } from 'react';
import { apiGet, ApiError, streamTower } from './api';

export type Usage = {
  label: string | null;
  provider_id?: string;
  tokens: number;
  input: number;
  output: number;
  cached: number | null;
  calls: number;
  estimates: number;
  unknown: number;
  missing: number;
  actual: Record<string, number>;
  estimated: Record<string, number>;
};
export type Job = {
  id: string;
  mode: 'task' | 'debate' | 'workflow';
  goal: string;
  status: string;
  project_id: string | null;
  conversation_id: string | null;
  agents: string[];
  created_at: number;
  updated_at: number;
  usage: Usage | null;
  running: boolean;
  waiting: boolean;
  step: string | null;
  done: number;
  total: number;
  stage: string;
  round_no: number;
  rounds: number;
};
export type Log = {
  event_id: number;
  event_type: string;
  timestamp: number;
  task_id: string | null;
  agent_id: string | null;
  provider_id: string | null;
  model_id: string | null;
  duration: number | null;
  status: string;
  metadata: Record<string, string | number>;
};
export type Trace = {
  id: string;
  agent_id?: string;
  stage: string;
  mode: string;
  task_id?: string;
  provider_id: string;
  model_id: string;
  status: string;
  started: number;
  ended: number | null;
  output_chars: number;
  error_code?: string;
  first_delta: number | null;
  usage_source: string | null;
  prompt: number | null;
  completion: number | null;
  cached: number | null;
  cost: number | null;
  currency: string;
  cost_source: string;
  pricing: { source: string; input?: number; output?: number };
};
export type Agent = {
  id: string;
  role: string;
  name: string;
  status: string;
  running: boolean;
  usage: Usage | null;
  task_id?: string;
  stage?: string;
  provider_id?: string;
  model_id?: string;
  started?: number;
  ended?: number;
  output_chars?: number;
  summary?: string | null;
  error_code?: string;
  call_id?: string;
  enabled?: boolean;
};
export type Model = {
  model_id: string;
  label: string;
  provider_id: string;
  enabled: boolean;
  blocked: boolean;
  active?: number;
  successes?: number;
  failures?: number;
  requests?: number;
  latency?: number;
  last_call?: number;
  probe?: { status: string; ended: number };
  usage: Usage | null;
};
export type Rule = {
  id: string;
  scope: string;
  provider_id: string;
  target: string;
  cost_limit: number;
  currency: string;
  token_limit: number;
  cost: number;
  tokens: number;
  warning: number;
  state: string;
  ratio: number;
  unknown: number;
};
export type Inspect = { task?: string; agent?: string; call?: string; event?: Log; title: string };
export type Details = { calls: Trace[]; events: Log[]; output?: string; error?: string };
export type Snapshot = {
  cursor: number;
  now: number;
  control: boolean;
  counts: Record<string, number>;
  agents: Agent[];
  calls: Trace[];
  tasks: Job[];
  models: Model[];
  providers: {
    id: string;
    name: string;
    vendor: string;
    kind: string;
    enabled: boolean;
    default_model: string;
  }[];
  today: Usage | null;
  month: Usage | null;
  budgets: Rule[];
  trend: { date: string; usage: Usage | null }[];
  projects: Record<string, string>;
  events: Log[];
  system: Log[];
  approvals: {
    id: string;
    task_id: string;
    action: string;
    status: string;
    risk_level: string;
    created_at: number;
  }[];
  errors: (Log & { code: string; category: string })[];
  tools: {
    id: string;
    tool_name: string;
    status: string;
    task_id: string;
    agent_id: string;
    risk_level: string;
    duration_ms: number;
    created_at: number;
  }[];
  health: {
    disk_free: number;
    disk_total: number;
    database: boolean;
    runtime: boolean;
    sse_clients: number;
    skill_ready: boolean;
    extensions: Record<string, { status: string; timestamp: number }>;
    mcp: {
      id: string;
      name: string;
      enabled: boolean;
      transport: string;
      last_status: string;
      last_checked_at: number;
    }[];
  };
};
export const base = '/api/v1/tower';
type Frame = { type: 'heartbeat' | 'ready' | 'events' | 'revoked'; cursor?: number };

export function useTower() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [state, setState] = useState('连接中');
  const [problem, setProblem] = useState('');
  const [key, refresh] = useState(0);
  useEffect(() => {
    setState('连接中');
    let revoked = false;
    let closed = false,
      scheduled = 0,
      backoff = 800,
      stream: AbortController | undefined,
      cursor = 0,
      watchdog = 0;
    let updating = false,
      dirty = false;
    function revoke() {
      revoked = true;
      stream?.abort();
      setData(null);
      setState('未授权');
      setProblem('请在左下角登录拥有控制塔权限的账户。');
    }
    async function sync() {
      if (closed || revoked) return false;
      if (updating) {
        dirty = true;
        return true;
      }
      updating = true;
      try {
        const result = await apiGet<Snapshot>(base + '/snapshot');
        if (closed || revoked) return false;
        cursor = result.cursor;
        setData(result);
        setProblem('');
        return true;
      } catch (e) {
        if (closed) return false;
        if (e instanceof ApiError && e.status === 403) {
          revoke();
          return false;
        }
        setProblem('无法获取最新快照，正在重新连接。');
        return false;
      } finally {
        updating = false;
        if (dirty && !closed) {
          dirty = false;
          queue();
        }
      }
    }
    function queue() {
      if (!scheduled && !closed)
        scheduled = window.setTimeout(() => {
          scheduled = 0;
          void sync();
        }, 145);
    }
    const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
    async function connect() {
      while (!closed && !revoked) {
        const previous = cursor;
        if (!(await sync())) {
          if (closed) return;
          setState((state) => (state === '未授权' ? state : '重连中'));
          await sleep(backoff);
          backoff = Math.min(backoff * 2, 10000);
          continue;
        }
        const controller = new AbortController();
        stream = controller;
        const reset = () => {
          clearTimeout(watchdog);
          watchdog = window.setTimeout(() => controller.abort(), 15000);
        };
        reset();
        try {
          await streamTower<Frame>(
            previous && previous <= cursor ? previous : cursor,
            (event) => {
              if (closed) return;
              reset();
              if (event.type === 'revoked') {
                revoked = true;
                revoke();
                return;
              }
              setState('实时连接');
              backoff = 800;
              if (event.type === 'events' || event.type === 'heartbeat') queue();
            },
            controller.signal,
          );
        } catch (e) {
          if (!closed && e instanceof ApiError && e.status === 403) {
            revoked = true;
            revoke();
          }
        } finally {
          clearTimeout(watchdog);
        }
        if (!closed && !revoked) {
          setState('重连中');
          await sleep(backoff);
          backoff = Math.min(backoff * 2, 10000);
        }
      }
    }
    function changed() {
      closed = true;
      stream?.abort();
      setData(null);
      refresh((n) => n + 1);
    }
    window.addEventListener('aura-session-change', changed);
    void connect();
    return () => {
      closed = true;
      stream?.abort();
      clearTimeout(watchdog);
      clearTimeout(scheduled);
      window.removeEventListener('aura-session-change', changed);
    };
  }, [key]);
  return { data, state, problem, refresh: () => refresh((n) => n + 1) };
}
