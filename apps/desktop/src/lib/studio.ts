export const studio = '/api/v1/studio';
export interface Target {
  provider: string;
  model: string;
  endpoint: string;
}
export interface Option extends Target {
  name: string;
  host: string;
  local: boolean;
  reasons?: string[];
}
export const target = ({ provider, model, endpoint }: Target): Target => ({ provider, model, endpoint });
export const keyOf = (m: Target) => JSON.stringify([m.provider, m.model, m.endpoint]);
export interface Profile {
  name: string;
  role: string;
  instructions: string;
  memory: string;
  skills: string[];
  daily: number;
  target: Target;
  max_tokens: number;
  enabled: boolean;
}
export interface Employee {
  id: string;
  updated: number;
  used: number;
  profile: Profile;
}
export interface Destination {
  id: string;
  kind: 'employee' | 'arena' | 'debate';
  staff?: string | null;
}
export type Visit = (destination: Destination) => void;
export type Source = Omit<Destination, 'id'> & { id: string | null; seat: number; excerpt: string };
export type Standing = { provider: string; model: string; score: number; votes: number };
export interface Dashboard {
  scope: string;
  models: Option[];
  employees: Employee[];
  skills: { title: string; name: string }[];
  ranking: Standing[];
  categories: Record<string, Standing[]>;
}
export interface Entry {
  id: string;
  title: string;
  staff: string;
  status: string;
  created: number;
  blind: number;
  rated: number;
}
export interface Metrics {
  ttft: number | null;
  duration: number | null;
  prompt: number | null;
  completion: number | null;
  usage_source: string | null;
  cost: number | null;
  currency: string | null;
  cost_source: string;
}
export interface Output {
  answer: string;
  provider?: string;
  model?: string;
  error: string;
  status: string;
  metrics?: Metrics | null;
}
export interface Job extends Omit<Entry, 'title' | 'rated'> {
  category: string;
  source: Source | null;
  children: (Destination & { title: string; status: string; seat: number })[];
  prompt: string;
  items: Output[];
  hidden: boolean;
  scores: number[] | null;
  kind: 'arena' | 'employee';
}
export const pending = (s?: string) => s === 'running' || s === 'queued' || s === 'streaming';
export const statusText: Record<string, string> = {
  queued: '排队中',
  running: '生成中',
  streaming: '输出中',
  failed: '失败',
  cancelled: '已取消',
  completed: '已完成',
  partial: '部分完成',
};
export function time(ms: number) {
  return new Date(ms).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
