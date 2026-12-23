import { Braces, ChartColumn, Code2, Compass, FileText, Languages, ListChecks, MessagesSquare,
  PanelsTopLeft, PenLine, Scale, type LucideIcon } from 'lucide-react';

export type Surface = 'chat' | 'task' | 'debate';
export type Prompt = {
  id: string; title: string; body: string; favorite: boolean | number; version?: string;
  icon?: LucideIcon; category?: string; surface?: Surface;
};
export type Library = { scope: string; custom: Prompt[]; stars: string[]; id?: string };
type Recipe = [string, string, string, LucideIcon, Surface, string];
const recipes: Recipe[] = [
  ['brief', '写一份产品方案', '产品设计', PanelsTopLeft, 'chat',
    '为 {{目标用户}} 设计「{{产品或功能}}」的首个可用版本。\n\n先用一句话说明它解决的具体问题，再写出用户从进入到完成任务的最短路径。\n\n列出核心功能、明确不做的范围、两种异常情况和可验证的验收标准。没有依据的判断请标为假设。'],
  ['plan', '拆解执行计划', '项目管理', ListChecks, 'task',
    '我要在 {{期限}} 内完成 {{目标}}。\n\n从交付物倒推里程碑，用表格列出步骤、依赖、适合的执行角色和验收条件。标出可以并行的工作、最可能阻塞的环节，以及今天就能开始的第一步。'],
  ['choice', '比较不同方案', '决策分析', Scale, 'debate',
    '需要做出的决策是 {{决策问题}}。备选方案有 {{备选方案}}。\n\n请在相同约束下比较收益、成本、可逆性和最坏后果。为每个方案提出最有力的反例，指出需要补证的信息。最后给出推荐方案和足以改变结论的具体条件。'],
  ['polish', '精简与润色', '内容创作', PenLine, 'chat',
    '请把以下材料改写给 {{读者}} 阅读，语气 {{语气}}。\n保留原意、数字和必要限定，删去重复、套话与没有依据的承诺。先给可直接使用的成稿，再列出需要我确认的歧义。\n\n{{原文}}'],
  ['review', '审查代码改动', '开发', Code2, 'chat',
    '请审查这段 {{编程语言}} 改动，优先检查行为回归、边界条件和资源释放。\n\n每个问题说明对应位置、触发条件、实际影响、最小修改建议以及应补充的回归测试。区分已确认的问题和需要运行验证的推测。\n\n{{代码或差异}}'],
  ['market', '制定调研提纲', '研究', Compass, 'task',
    '围绕 {{研究问题}} 制定一份调研计划，重点关注 {{目标市场}}。\n\n拆分出三个可被证伪的假设。逐项给出优先信息源、最小采样方式和判断标准，说明如何避免选择偏差。缺少资料时明确列出待查证项。'],
  ['minutes', '整理会议纪要', '办公', FileText, 'chat',
    '将以下记录整理成会议纪要。区分已达成的决定、仍有争议的问题与后续行动。\n\n行动项按负责人、事项、截止时间和验收方式列成表格，缺失信息标为待确认。\n\n{{会议记录}}'],
  ['risk', '上线前风险评审', '风险评审', MessagesSquare, 'debate',
    '即将上线 {{改动内容}}，影响范围为 {{影响范围}}。\n\n分别从用户体验、数据完整性和运行稳定性检查失败场景。为每项风险给出可观察信号、上线前验证步骤和回退条件。最后区分必须阻止上线的问题与可接受的遗留项。'],
  ['table', '解读数据变化', '数据分析', ChartColumn, 'chat',
    '根据下面的表格回答「{{分析问题}}」。先核对样本范围、指标口径和缺失值，再列出最重要的三处变化及计算过程。区分相关性与因果推测，指出还需收集哪些证据。\n\n{{表格数据}}'],
  ['translate', '专业翻译', '语言', Languages, 'chat',
    '将以下内容翻译成 {{目标语言}}，用于 {{使用场景}}。保留段落结构、品牌名、代码和数字。术语保持一致，对无法从上下文确认的歧义在译文后单列说明。\n\n{{待翻译内容}}'],
  ['api', '设计接口契约', '开发', Braces, 'task',
    '为 {{业务场景}} 设计最小可用的接口契约。\n\n按操作列出调用方、鉴权要求、输入约束、正常响应与错误响应，给出请求示例和幂等策略。最后从客户端角度列出集成测试清单。'],
];

export function items(library: Library, surface: Surface): Prompt[] {
  const builtin = recipes.map(([key, title, category, icon, mode, body]) => ({
    id: 'base-' + key, title, category, icon, surface: mode, body,
    favorite: library.stars.includes('base-' + key),
  })).sort((a, b) => Number(b.surface === surface) - Number(a.surface === surface));
  return [...library.custom, ...builtin];
}

// The same name is one field. Substitutions are literal, never evaluated or expanded again.
export function parts(body: string) {
  return body.split(/\{\{([\p{L}\p{N}_][\p{L}\p{N}_ ·-]{0,23})\}\}/gu);
}

export function slots(body: string) {
  return [...new Set(parts(body).filter((_, i) => i % 2))];
}
