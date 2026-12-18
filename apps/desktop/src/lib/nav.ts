import {
  BookOpen,
  Bot,
  Cpu,
  FolderKanban,
  History,
  Layers,
  MessagesSquare,
  Plug,
  Settings,
  Swords,
  Workflow,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

export type ViewKey =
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
  icon: LucideIcon;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: '工作台',
    items: [
      { key: 'recent', label: '最近对话', icon: MessagesSquare },
      { key: 'workspace', label: '工作空间', icon: Layers },
      { key: 'projects', label: '项目管理', icon: FolderKanban },
      { key: 'history', label: '任务历史', icon: History },
    ],
  },
  {
    label: '智能协作',
    items: [
      { key: 'agents', label: '智能体团队', icon: Bot },
      { key: 'debate', label: '模型讨论室', icon: Swords },
      { key: 'workflows', label: '工作流', icon: Workflow },
      { key: 'knowledge', label: '知识库', icon: BookOpen },
    ],
  },
  {
    label: '能力',
    items: [
      { key: 'tools', label: '工具中心', icon: Wrench },
      { key: 'mcp', label: 'MCP 管理', icon: Plug },
      { key: 'models', label: '模型中心', icon: Cpu },
    ],
  },
  {
    label: '系统',
    items: [{ key: 'settings', label: '系统设置', icon: Settings }],
  },
];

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
  { code: '05', name: '阶段五', title: '任务执行中心', desc: '任务计划、实时进度、暂停 / 继续 / 取消 / 恢复与验收交付。', status: 'planned' },
  { code: '06', name: '阶段六', title: '测试与打包', desc: '自动化测试矩阵、Windows 安装包与首次启动向导。', status: 'planned' },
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

/** 尚未实现的模块：如实描述规划内容，不伪装成可用功能 */
export const MODULES: Partial<Record<ViewKey, ModuleInfo>> = {
  workspace: {
    title: '工作空间',
    phase: '阶段四',
    tagline: '授权目录 · 文件安全边界',
    intro: '管理被 AURA 授权访问的本地目录。所有文件工具只能在这些目录内工作，路径穿越与符号链接越权会被后端直接拒绝。',
    capabilities: ['授权 / 撤销工作目录', '目录树与文件预览', '写入前备份与覆盖确认', '文件操作审计记录'],
    icon: Layers,
  },
  projects: {
    title: '项目管理',
    phase: '阶段五',
    tagline: '项目目标 · 专属对话 · 知识库',
    intro: '每个项目是独立的数据隔离边界：拥有自己的目标、文件、专属对话、项目记忆与历史决策记录。',
    capabilities: ['创建项目并设定目标', '项目专属对话与文件', '项目级记忆与决策记录', '不同项目之间数据隔离'],
    icon: FolderKanban,
  },
  history: {
    title: '任务历史',
    phase: '阶段五',
    tagline: '任务状态 · 执行回放',
    intro: '按时间查看每个任务的状态、方案、审批单、工具调用与交付物，支持回放完整执行过程。',
    capabilities: ['任务列表与状态筛选', '事件流回放', '执行耗时与成本统计', '失败重试与中断恢复记录'],
    icon: History,
  },
  workflows: {
    title: '工作流',
    phase: '阶段五',
    tagline: '状态图可视化 · 检查点回放',
    intro:
      '阶段三已用 LangGraph 状态图编排「分析 → 独立分析 → 交叉质询 → 收敛表态 → 裁决 → 审批」，并用 SQLite 检查点持久化每个节点状态；' +
      '本页将在阶段五提供状态图可视化、检查点回放与自定义工作流编辑。',
    capabilities: ['讨论室状态图可视化', '检查点回放与恢复', '自定义席位 / 轮次模板', '工作流级预算与超时策略'],
    icon: Workflow,
  },
  knowledge: {
    title: '知识库',
    phase: '阶段五',
    tagline: '文档导入 · 切片 · 检索',
    intro: '导入 PDF、TXT、Markdown、DOCX 等文档，切片后供 Agent 检索；向量检索模块可插拔，所有文档内容按不可信数据处理。',
    capabilities: ['常见文档格式导入', '文本切片与检索', '向量索引可插拔', '项目级知识隔离'],
    icon: BookOpen,
  },
  tools: {
    title: '工具中心',
    phase: '阶段四',
    tagline: 'Tool Gateway · 文件 / 终端',
    intro: '所有工具经统一网关注册与执行：风险分级、权限判定、审批拦截与审计都在后端完成，前端不执行任何系统命令。',
    capabilities: [
      '文件工具：读 / 写 / 列目录 / 删（高风险审批）',
      '终端工具：命令策略、无 shell、超时、审计',
      '网关统一审计与结果脱敏',
      '浏览器 / 网络 / MCP 仍为规划中，网关明确拒绝',
    ],
    icon: Wrench,
  },
  mcp: {
    title: 'MCP 管理',
    phase: '阶段四',
    tagline: 'MCP Server · 工具与资源',
    intro: '接入 Model Context Protocol 服务：配置连接方式、启停、查看工具与资源列表，并逐项设置工具权限。',
    capabilities: ['添加 / 删除 MCP Server', 'stdio 与 HTTP 连接配置', '工具与资源列表查看', '连接错误隔离与权限设置'],
    icon: Plug,
  },
};

export const PRESET_AGENTS: { key: string; name: string; role: string }[] = [
  { key: 'supervisor', name: 'Supervisor · 总指挥', role: '分析需求、决定复杂度、组队、裁决是否继续讨论' },
  { key: 'researcher', name: 'Researcher · 研究员', role: '检索资料与文件，提供事实与参照' },
  { key: 'planner', name: 'Planner · 策划师', role: '拆解目标，产出可执行方案与步骤' },
  { key: 'analyst', name: 'Analyst · 分析师', role: '数据与逻辑分析，识别风险与约束' },
  { key: 'executor', name: 'Executor · 执行者', role: '经 Tool Gateway 调用工具完成子任务' },
  { key: 'reviewer', name: 'Reviewer · 审核员', role: '验收结果、质询方案、给出结论' },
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
