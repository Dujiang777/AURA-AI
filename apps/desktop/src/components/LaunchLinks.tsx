import { ArrowUpRight, Pin } from 'lucide-react';
import { NAV_GROUPS, type ViewKey } from '../lib/nav';

const labels: Record<ViewKey, string> = {
  recent: '回到对话',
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
const destinations = NAV_GROUPS.flatMap(group => group.items);
const defaults: ViewKey[] = ['debate', 'skills', 'employees', 'tower'];

export default function LaunchLinks({ pins, navigate }: {
  pins: ViewKey[];
  navigate: (key: ViewKey) => void;
}) {
  const links = Array.from(new Set([...pins, ...defaults])).filter(key => key !== 'recent').slice(0, 4);
  return (
    <nav aria-label="常用工作区" className="launch-links">
      {links.map(key => {
        const item = destinations.find(entry => entry.key === key)!;
        const description = labels[key];
        return (
          <button type="button" key={key} data-target={key} onClick={() => navigate(key)} aria-label={'打开' + item.label}
            title={description + (pins.includes(key) ? ' · 已固定' : ' · 在侧栏固定页面可替换此处入口')}>
            <i aria-hidden="true" className="link-symbol"><item.icon size={23} strokeWidth={1.8} /></i>
            <span><strong>{item.label}</strong><small>{description}</small></span>
            {pins.includes(key) ? <Pin size={13} /> : <ArrowUpRight size={15} />}
          </button>
        );
      })}
    </nav>
  );
}
