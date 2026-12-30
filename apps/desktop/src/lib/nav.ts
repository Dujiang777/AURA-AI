import type { LucideIcon } from 'lucide-react';

export type ViewKey =
  | 'arena'
  | 'employees'
  | 'reading'
  | 'tower'
  | 'skills'
  | 'recent'
  | 'workspace'
  | 'projects'
  | 'history'
  | 'agents'
  | 'debate'
  | 'workflows'
  | 'knowledge'
  | 'tools'
  | 'mcp'
  | 'models'
  | 'settings';

export interface NavItem {
  key: ViewKey;
  label: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: '工作台',
    items: [
      { key: 'recent', label: '最近对话' },
      { key: 'reading', label: '摘录库' },
      { key: 'tower', label: 'AI 控制塔' },
      { key: 'workspace', label: '工作空间' },
      { key: 'projects', label: '项目管理' },
      { key: 'history', label: '任务历史' },
    ],
  },
  {
    label: '智能协作',
    items: [
      { key: 'skills', label: 'AI 技能中心' },
      { key: 'agents', label: '智能体团队' },
      { key: 'employees', label: 'AI 数字员工' },
      { key: 'debate', label: '模型讨论室' },
      { key: 'arena', label: 'AI 模型竞技场' },
      { key: 'workflows', label: '工作流' },
      { key: 'knowledge', label: '知识库' },
    ],
  },
  {
    label: '能力',
    items: [
      { key: 'tools', label: '工具中心' },
      { key: 'mcp', label: 'MCP 管理' },
      { key: 'models', label: '模型中心' },
    ],
  },
  {
    label: '系统',
    items: [{ key: 'settings', label: '系统设置' }],
  },
];

export const workspaceHints: Record<ViewKey, string> = {
  recent: '发起对话，浏览历史记录',
  reading: '重温收藏的回答',
  projects: '组织项目与资料',
  workspace: '浏览本地文件',
  history: '追踪执行与审批',
  agents: '管理角色与分工',
  debate: '让多个模型交叉评审',
  arena: '匿名对比模型回答',
  employees: '向数字员工派单',
  skills: '发现和试用专业技能',
  tower: '查看用量、费用与运行状态',
  workflows: '编排自动化步骤',
  knowledge: '查找工作区知识',
  tools: '查看能力和执行权限',
  mcp: '连接外部工具服务',
  models: '配置模型与供应商',
  settings: '查看服务与运行环境',
};

const defaults: ViewKey[] = ['debate', 'skills', 'employees', 'tower'];

export function workspaceShortcuts(pins: ViewKey[]) {
  return [...new Set([...pins, ...defaults])].filter(key => key !== 'recent').slice(0, 4);
}

export interface PhaseInfo {
  code: string;
  name: string;
  title: string;
  desc: string;
  status: 'done' | 'planned';
}

export const PHASES: PhaseInfo[] = [
  { code: '01', name: '阶段一', title: '产品骨架', desc: '桌面壳、本地后端、SQLite 初始化与鉴权边界。', status: 'done' },
  { code: '02', name: '阶段二', title: '基础 AI 能力', desc: '模型中心、系统凭据库、流式对话、Markdown 与多轮历史。', status: 'done' },
  { code: '03', name: '阶段三', title: '多智能体', desc: 'Supervisor 编排、六席预置智能体、AI 讨论室与结构化方案审批。', status: 'done' },
  {
    code: '04',
    name: '阶段四',
    title: '工具执行',
    desc: 'Tool Gateway、文件 / 终端工具、风险策略、工具级审批与方案执行器。',
    status: 'done',
  },
  {
    code: '05',
    name: '阶段五',
    title: '任务执行中心',
    desc: '任务树视图、项目与知识库、四层记忆、数据备份 / 导出 / 清除。',
    status: 'done',
  },
  { code: '06', name: '阶段六', title: '测试与打包', desc: 'sidecar、启动向导、CI 与安装包编排已交付；NSIS / MSI 编译需 Rust + MSVC 环境。', status: 'done' },
  {
    code: '07',
    name: '阶段七',
    title: '内容导入与任务闭环',
    desc: 'PDF / DOCX / Markdown 导入、BM25 检索、任务树编辑、导出数据可恢复、工作流 DAG 与运行可视化。',
    status: 'done',
  },
  {
    code: 'U1',
    name: '升级',
    title: '多模型讨论模式',
    desc: '独立的多模型讨论引擎、模型讨论室实时状态、供应商管理中心与模型目录 / 费用统计。',
    status: 'done',
  },
];

export interface ModuleInfo {
  title: string;
  phase: string;
  tagline: string;
  intro: string;
  capabilities: string[];
  icon: LucideIcon;
}

/** 尚未实现的模块：如实描述规划内容，不伪装成可用功能（当前已无整页规划模块） */
export const MODULES: Partial<Record<ViewKey, ModuleInfo>> = {};

export const PRESET_AGENTS: { key: string; name: string; role: string }[] = [
  { key: 'supervisor', name: 'Supervisor · 总指挥', role: '分析需求、组队并主持讨论' },
  { key: 'researcher', name: 'Researcher · 研究员', role: '检索资料，整理事实与依据' },
  { key: 'planner', name: 'Planner · 策划师', role: '拆解目标，规划执行步骤' },
  { key: 'analyst', name: 'Analyst · 分析师', role: '分析数据，识别风险与约束' },
  { key: 'executor', name: 'Executor · 执行者', role: '按方案调用工具并执行任务' },
  { key: 'reviewer', name: 'Reviewer · 审核员', role: '质询方案，验收执行结果' },
];

/** 席位 key → 简称（界面徽标使用） */
export const AGENT_SHORT: Record<string, string> = {
  supervisor: '总指挥',
  researcher: '研究员',
  planner: '策划师',
  analyst: '分析师',
  executor: '执行者',
  reviewer: '审核员',
};

export function agentShortName(key?: string | null): string {
  if (!key) return '智能体';
  return AGENT_SHORT[key] ?? key;
}
