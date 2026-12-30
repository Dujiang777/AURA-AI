import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, PanelLeftClose, PanelLeftOpen, Plus, Pin, PinOff, RefreshCw } from 'lucide-react';
import { NAV_GROUPS, workspaceHints, workspaceShortcuts, type NavItem, type ViewKey } from '../lib/nav';
import WorkspaceIcon from './WorkspaceIcon';
import { LogoMark } from './Logo';
import AccountEntry, { type AppearanceProps } from './AccountEntry';

const navigation = NAV_GROUPS.flatMap(group => group.items);
const pinKey = 'aura.navigation.pins';

export function readPins(): ViewKey[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(pinKey) || '[]');
    return Array.isArray(saved)
      ? [...new Set(saved)].filter((k): k is ViewKey => navigation.some(item => item.key === k))
      : [];
  } catch { return []; }
}

interface Props extends AppearanceProps {
  view: ViewKey;
  pins: ViewKey[];
  setPins: (keys: ViewKey[]) => void;
  collapsed: boolean;
  online: boolean;
  loading: boolean;
  creating: boolean;
  version?: string;
  onNavigate: (v: ViewKey) => void;
  onNewChat: () => void;
  onToggle: () => void;
}

export default function Sidebar({
  appearance,
  onAppearance,
  view,
  pins,
  setPins,
  collapsed,
  online,
  loading,
  creating,
  version,
  onNavigate,
  onNewChat,
  onToggle,
}: Props) {
  const newChatDisabled = !online || creating;
  const nav = useRef<HTMLElement>(null);
  const [hint, setHint] = useState<{ item: NavItem; left: number; top: number }>();
  const shortcuts = workspaceShortcuts(pins);
  const hintKey = hint ? shortcuts.findIndex(key => key === hint.item.key) + 1 : 0;
  function showHint(item: NavItem, button: HTMLElement) {
    if (!collapsed || !nav.current) return;
    const bounds = button.getBoundingClientRect();
    const left = nav.current.getBoundingClientRect().right + 9;
    const top = Math.max(50, Math.min(innerHeight - 50, bounds.top + bounds.height / 2));
    setHint({ item, left, top });
  }
  function step(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !nav.current) return;
    const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!direction && event.key !== 'Home' && event.key !== 'End') return;
    const items = Array.from(nav.current.querySelectorAll<HTMLButtonElement>('.nav-item'))
      .filter(button => !button.closest('[hidden]'));
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
      (items.indexOf(event.currentTarget) + direction + items.length) % items.length;
    event.preventDefault();
    items[index]?.scrollIntoView({ block: 'nearest' });
    items[index]?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!hint) return;
    const hide = () => setHint(undefined);
    const dismiss = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') hide(); };
    window.addEventListener('keydown', dismiss);
    window.addEventListener('resize', hide);
    window.addEventListener('blur', hide);
    return () => {
      window.removeEventListener('keydown', dismiss);
      window.removeEventListener('resize', hide);
      window.removeEventListener('blur', hide);
    };
  }, [hint]);
  useLayoutEffect(() => { setHint(undefined); }, [collapsed, view]);
  const moved = useRef<ViewKey | undefined>(undefined);
  const groups = pins.length ? [
    { label: '已固定', items: pins.map(key => navigation.find(item => item.key === key)!) },
    ...NAV_GROUPS.map(g => ({ ...g, items: g.items.filter(item => !pins.includes(item.key)) })),
  ].filter(g => g.items.length) : NAV_GROUPS;
  const [folded, setFolded] = useState<string[]>(() => {
    try {
      const list = JSON.parse(localStorage.getItem('aura.folds') || '[]');
      return Array.isArray(list) ? list : [];
    } catch { return []; }
  });
  function fold(name: string) {
    const next = folded.includes(name) ? folded.filter((f) => f !== name) : [...folded, name];
    setFolded(next);
    localStorage.setItem('aura.folds', JSON.stringify(next));
  }
  function togglePin(key: ViewKey) {
    const removing = pins.includes(key);
    const next = removing ? pins.filter(k => k !== key) : [...pins, key];
    const target = removing ? NAV_GROUPS.find(g => g.items.some(item => item.key === key))?.label : '已固定';
    if (target && folded.includes(target)) fold(target);
    moved.current = key;
    setPins(next);
    try { localStorage.setItem(pinKey, JSON.stringify(next)); } catch { /* Session only. */ }
  }
  useLayoutEffect(() => {
    if (!moved.current) return;
    const button = nav.current?.querySelector<HTMLButtonElement>(`[data-place="${moved.current}"] .nav-pin`);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest' });
    moved.current = undefined;
  }, [pins]);
  useLayoutEffect(() => {
    const parent = groups.find((g) => g.items.some((item) => item.key === view));
    if (parent && folded.includes(parent.label)) fold(parent.label);
  }, [view]);
  const previous = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const next = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    next?.scrollIntoView({ block: 'nearest' });
    const last = previous.current;
    previous.current = next ?? null;
    if (
      !next ||
      !last?.isConnected ||
      last === next ||
      document.documentElement.dataset.motion === 'still' ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    const dy = last.getBoundingClientRect().top - next.getBoundingClientRect().top;
    if (typeof KeyframeEffect === 'undefined' || !('pseudoElement' in KeyframeEffect.prototype)) return;
    const animation = next.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
      duration: 240,
      easing: 'cubic-bezier(.2,.85,.2,1)',
      pseudoElement: '::before',
    });
    return () => animation.cancel();
  }, [view, folded, collapsed]);
  return (
    <aside
      className={`side-rail relative z-20 flex h-full shrink-0 flex-col border-r border-line ${collapsed ? 'is-collapsed' : ''}`}
    >
      <div className="side-brand">
        {!collapsed && (
          <>
            <LogoMark size={32} />
            <strong>
              AURA <span>AI</span>
            </strong>
          </>
        )}
        <button
          type="button"
          onClick={onToggle}
          className="icon-btn"
          title={collapsed ? '展开侧栏' : '收起侧栏'}
          aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
        >
          {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
      </div>

      {/* 新建对话 */}
      <div className={`mt-3 ${collapsed ? 'px-3' : 'px-4'}`}>
        <button
          type="button"
          onClick={onNewChat}
          disabled={newChatDisabled}
          title={online ? '新建对话' : '本地服务离线，暂不能新建对话'}
          className="primary-btn w-full side-new"
          aria-label="新建对话"
          style={{ padding: collapsed ? 0 : '0 12px', opacity: newChatDisabled ? 0.55 : 1 }}
        >
          {creating ? <RefreshCw size={15} className="animate-spin" /> : <Plus size={18} />}
          {!collapsed && <span>{creating ? '创建中…' : '新建对话'}</span>}
        </button>
      </div>

      {/* 导航 */}
      <nav ref={nav} className="side-nav min-h-0 flex-1 overflow-y-auto" aria-label="工作台导航"
        onWheel={() => setHint(undefined)}>
        {groups.map((group, index) => (
          <div key={group.label} className="nav-group">
            {!collapsed && group.label !== '系统' ? (
              <button type="button" className="nav-label" onClick={() => fold(group.label)}
                aria-expanded={!folded.includes(group.label)} aria-controls={'nav-group-' + index}>
                {group.label}<ChevronDown size={13} />
              </button>
            ) : (
              <div className="mx-auto mb-2 h-px w-6 bg-line" />
            )}
            <div
              id={'nav-group-' + index}
              hidden={!collapsed && folded.includes(group.label)}
              className={collapsed ? 'flex flex-col items-center gap-1 px-3' : 'flex flex-col gap-0.5 px-3'}
            >
              {group.items.map((item) => {
                const shortcut = shortcuts.findIndex(key => key === item.key) + 1;
                const active = view === item.key;
                const pinned = pins.includes(item.key);
                const label = (pinned ? '取消固定' : '固定') + item.label;
                return (
                  <div className="nav-row" key={item.key} data-place={item.key}>
                    <button
                      type="button"
                      title={collapsed ? undefined : item.label}
                      aria-keyshortcuts={shortcut ? `Alt+${shortcut}` : undefined}
                      aria-describedby={collapsed && hint?.item === item ? 'nav-hint' : undefined}
                      onPointerEnter={e => { if (e.pointerType !== 'touch') showHint(item, e.currentTarget); }}
                      onPointerLeave={() => setHint(undefined)}
                      onFocus={e => { if (e.currentTarget.matches(':focus-visible')) showHint(item, e.currentTarget); }}
                      onBlur={() => setHint(undefined)}
                      onKeyDown={step}
                      aria-label={item.label}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => { setHint(undefined); onNavigate(item.key); }}
                      className={`nav-item ${active ? 'active' : ''} ${collapsed ? 'justify-center px-0' : ''}`}
                    >
                      <span className="nav-glyph"><WorkspaceIcon name={item.key} /></span>
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </button>
                    {!collapsed && (
                      <button className="nav-pin" type="button" title={label} aria-label={label}
                        aria-pressed={pinned} onClick={() => togglePin(item.key)}>
                        {pinned ? <PinOff size={13} /> : <Pin size={13} />}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {!collapsed && (
        <button className="local-state" type="button" onClick={() => onNavigate('settings')} title="查看本机运行信息">
          <span
            className={`pulse-dot h-1.5 w-1.5 shrink-0 rounded-full ${online ? 'bg-ok text-ok' : loading ? 'bg-warn text-warn' : 'bg-danger text-danger'}`}
          />
          <span>{loading ? '正在连接本地服务…' : online ? '本地服务在线' : '本地服务离线'}</span>
          <span className="mono ml-auto text-[10px] text-faint">v{version || '0.8.13'}</span>
        </button>
      )}
      {collapsed && hint && createPortal(
        <div className="nav-hint" id="nav-hint" role="tooltip" style={{ left: hint.left, top: hint.top }}>
          <strong>{hint.item.label}</strong>
          {hintKey > 0 && <kbd>Alt {hintKey}</kbd>}
          <small>{workspaceHints[hint.item.key]}</small>
        </div>, document.body,
      )}
      <AccountEntry {...{ collapsed, online, version, appearance, onAppearance }} />
    </aside>
  );
}
