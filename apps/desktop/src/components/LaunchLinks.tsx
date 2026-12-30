import { ArrowUpRight, Pin } from 'lucide-react';
import WorkspaceIcon from './WorkspaceIcon';
import { NAV_GROUPS, workspaceHints, workspaceShortcuts, type ViewKey } from '../lib/nav';

const destinations = NAV_GROUPS.flatMap(group => group.items);

export default function LaunchLinks({ pins, navigate }: {
  pins: ViewKey[];
  navigate: (key: ViewKey) => void;
}) {
  const links = workspaceShortcuts(pins);
  return (
    <nav aria-label="常用工作区" className="launch-links">
      {links.map((key, index) => {
        const item = destinations.find(entry => entry.key === key)!;
        const description = workspaceHints[key];
        return (
          <button type="button" key={key} data-target={key} onClick={() => navigate(key)} aria-label={'打开' + item.label}
            aria-keyshortcuts={`Alt+${index + 1}`} title={`${description} · Alt + ${index + 1}` + (pins.includes(key) ? ' · 已固定' : ' · 在侧栏固定页面可替换此处入口')}>
            <i aria-hidden="true" className="link-symbol"><WorkspaceIcon name={key} size={31} /></i>
            <span><strong>{item.label}</strong><small>{description}</small></span>
            {pins.includes(key) ? <Pin size={13} /> : <ArrowUpRight size={15} />}
            <kbd aria-hidden="true">Alt {index + 1}</kbd>
          </button>
        );
      })}
    </nav>
  );
}
