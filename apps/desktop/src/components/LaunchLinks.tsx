import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Pin, SlidersHorizontal, X } from 'lucide-react';
import WorkspaceIcon from './WorkspaceIcon';
import './shortcut-editor.css';
import { NAV_GROUPS, workspaceHints, workspaceShortcuts, type ViewKey } from '../lib/nav';

const destinations = NAV_GROUPS.flatMap(group => group.items);

type Props = {
  pins: ViewKey[];
  setPins: (keys: ViewKey[]) => void;
  navigate: (key: ViewKey) => void;
};

function ShortcutEditor({ pins, setPins, close }: Pick<Props, 'pins' | 'setPins'> & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [slots, setSlots] = useState(() => workspaceShortcuts(pins));
  const [selected, select] = useState(0);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  function choose(key: typeof slots[number]) {
    const next = [...slots];
    const previous = next.indexOf(key);
    if (previous >= 0) next[previous] = slots[selected];
    next[selected] = key;
    setSlots(next);
  }
  function apply() {
    const chosen = new Set<ViewKey>(slots);
    setPins([...slots, ...pins.filter(key => !chosen.has(key))]);
    close();
  }
  const label = (key: ViewKey) => destinations.find(item => item.key === key)!.label;
  return (
    <dialog ref={dialog} className="shortcut-editor" aria-labelledby="shortcut-title"
      onCancel={close} onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <section>
        <header>
          <h2 id="shortcut-title">编辑常用工作区</h2>
          <button type="button" className="icon-btn" aria-label="关闭编辑" onClick={close}><X size={18} /></button>
        </header>
        <p>先选快捷键，再选择要打开的页面。选择已有入口可交换位置。</p>
        <div className="shortcut-slots" role="group" aria-label="快捷键位置">
          {slots.map((key, i) => (
            <button type="button" key={i} aria-pressed={selected === i} onClick={() => select(i)}>
              <kbd>Alt {i + 1}</kbd>
              <WorkspaceIcon name={key} size={25} />
              {label(key)}
            </button>
          ))}
        </div>
        <strong aria-live="polite">Alt {selected + 1} · {label(slots[selected])}</strong>
        <div className="shortcut-options" role="group" aria-label="可选工作区">
          {destinations.map(({key, label}) => key !== 'recent' && (
            <button type="button" key={key} aria-pressed={key === slots[selected]} onClick={() => choose(key)}>
              <WorkspaceIcon name={key} size={18} />
              {label}
              {key === slots[selected] ? <Check size={15} /> : slots.includes(key) && <kbd>{slots.indexOf(key) + 1}</kbd>}
            </button>
          ))}
        </div>
        <p>保存后这四个页面会排在侧栏「已固定」的最前面，其余固定项保留。</p>
        <footer>
          <button className="shortcut-default" type="button" onClick={() => setSlots(workspaceShortcuts([]))}>使用默认顺序</button>
          <button type="button" className="ghost-btn" onClick={close}>取消</button>
          <button type="button" className="primary-btn" onClick={apply}>保存布局</button>
        </footer>
      </section>
    </dialog>
  );
}

export default function LaunchLinks({ pins, setPins, navigate }: Props) {
  const [editing, edit] = useState(false);
  const links = workspaceShortcuts(pins);
  return (
    <>
    <div className="launch-link-head">
      <h2>常用工作区</h2>
      <button type="button" onClick={() => edit(true)} aria-haspopup="dialog">
        <SlidersHorizontal size={14} />编辑入口
      </button>
    </div>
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
    {editing && <ShortcutEditor pins={pins} setPins={setPins} close={() => edit(false)} />}
    </>
  );
}
