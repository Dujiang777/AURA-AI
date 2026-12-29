import { apiGet, apiPost } from './api';
export const api = '/api/v1/skills';
export type Input = Record<string, unknown>;
export type Sample = { input: Input; expected: string; contains: string[] };
export type Skill = {
  name: string;
  title: string;
  version: string;
  category: string;
  description: string;
  author: string;
  source: string;
  instructions: string;
  workflow: string[];
  keywords: string[];
  models: string[];
  tools: string[];
  permissions: string[];
  dependencies: string[];
  changelog: string;
  input_schema: Input;
  output_schema: Input;
  examples: Sample[];
  tests: Sample[];
  resources: Record<string, string>;
  transform: string[];
  artifact: string;
  analysis: string;
  frontmatter: Input;
};
export type Config = {
  agents: string[];
  modes: string[];
  projects: string[];
  grants: string[];
  note: string;
};
export type Entry = {
  name: string;
  version: string;
  bundle: Skill;
  enabled: boolean;
  origin: string;
  uses: number;
  last: number | null;
  settings: Config;
  versions: { version: string; created: number; changelog: string; origin: string }[];
};
export type Store = {
  categories: string[];
  featured?: string[];
  catalog: Skill[];
  installed: Entry[];
  projects: { id: string; name: string }[];
  agents: { key: string; name: string }[];
  logs: {
    name: string;
    version: string;
    id: string;
    mode: string;
    status: string;
    started: number;
    ended: number;
    task_id: string;
    agent_id: string;
    code: string;
  }[];
};
export type Review = {
  bundle: Skill;
  digest: string;
  previous?: string;
  issues: string[];
  changes: { file: string; diff: string }[];
  markdown: string;
  origin: string;
};
export type FileData = { base64: string; filename: string };
export type Usage = {
  prompt: number | null;
  completion: number | null;
  usage_source: string;
  cost: number | null;
  currency: string;
  cost_source: string;
  model_id: string;
};
export type Result = {
  usage: Usage[];
  steps: {
    name: string;
    version: string;
    output: Input;
    file?: FileData;
    assertions: { ok: boolean; contains: string }[];
  }[];
  pending?: string;
  arguments?: Input;
  tool?: string;
};
export type Choice = { provider_id?: string; model?: string };
export const json = (v: unknown) => JSON.stringify(v, null, 2);
export const review = (s: unknown) => apiPost<Review>(api + '/review', s);
export const when = (v: number | null) =>
  v
    ? new Date(v).toLocaleString('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '尚未使用';
export const save = (file: FileData) => {
  const a = document.createElement('a');
  const url = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(file.base64), (s) => s.charCodeAt(0))], {
      type: 'application/octet-stream',
    }),
  );
  a.href = url;
  a.download = file.filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};
export const backup = async (name = '') =>
  save(
    await apiGet<FileData>(
      api + '/export?' + (name ? 'name=' + encodeURIComponent(name) : 'custom=true'),
      60000,
    ),
  );
export async function encode(file: File) {
  if (file.size > 8 * 1024 * 1024) throw Error('文件不能超过 8 MB');
  return new Promise<string>((ok, fail) => {
    const reader = new FileReader();
    reader.onload = () => ok(String(reader.result).split(',')[1]);
    reader.onerror = () => fail(Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}
export async function loadPackages(list: File[]) {
  if (!list.length || list.length > 1024 || list.reduce((n, f) => n + f.size, 0) > 8 * 1024 * 1024)
    throw Error('请选择 8 MB 以内的技能包');
  const file = list[0];
  let body: unknown;
  if (file.webkitRelativePath) {
    const files: Record<string, string> = {};
    for (const f of list)
      files[f.webkitRelativePath] = new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer());
    body = { files };
  } else if (file.name.toLowerCase().endsWith('.zip')) body = { zip: await encode(file) };
  else body = { json: JSON.parse(await file.text()) };
  return (await apiPost<{ bundles: Skill[] }>(api + '/import', body)).bundles;
}
export const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0;
export const toggle = (values: string[], v: string) =>
  values.includes(v) ? values.filter((x) => x !== v) : [...values, v];
export const permit = (x: string) =>
  (({ 'workspace.read': '读取工作区文件', mcp: '调用指定 MCP 工具，逐次审批' }) as Record<string, string>)[
    x
  ] || x;
export const blank = {
  name: 'my-skill',
  title: '我的技能',
  description: '填写适用的任务和条件',
  instructions: '请在这里编写专业指令',
  category: '自定义技能',
  version: '1.0.0',
  author: '本地用户',
  workflow: ['核对输入', '完成任务', '复核结果'],
  keywords: [],
  tools: [],
  permissions: [],
  dependencies: [],
  tests: [{ input: { text: '测试任务' }, expected: '填写预期结果', contains: [] }],
};
