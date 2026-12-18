import { PanelLeftClose, PanelLeftOpen, Plus, RefreshCw } from 'lucide-react';
import { NAV_GROUPS, type ViewKey } from '../lib/nav';
import { LogoMark } from './Logo';

interface Props {
  view: ViewKey;
  collapsed: boolean;
  online: boolean;
  loading: boolean;
  creating: boolean;
  version?: string;
  onNavigate: (v: ViewKey) => void;
  onNewChat: () => void;
  onToggle: () => void;
}

export default function Sidebar({ view, collapsed, online, loading, creating, version, onNavigate, onNewChat, onToggle }: Props) {
  const newChatDisabled = !online || creating;
  return (
    <aside
      className="relative z-20 flex h-full shrink-0 flex-col border-r border-line transition-[width] duration-200"
      style={{
        width: collapsed ? 68 : 258,
        background: 'linear-gradient(180deg, color-mix(in srgb, var(--bg-elev) 55%, transparent), transparent 46%)',
      }}
    >
      {/* 品牌 */}
      <div className={`flex items-center gap-3 pt-5 ${collapsed ? 'justify-center px-0' : 'px-5'}`}>
        <LogoMark size={32} />
        {!collapsed && (
          <div className="min-w-0">
            <div className="flex items-baseline gap-1.5">
              <span className="text-[15px] font-semibold tracking-[0.14em] text-ink">AURA</span>
              <span className="mono text-[10px] font-medium tracking-[0.1em] text-accent">AI</span>
            </div>
            <div className="mono mt-0.5 text-[9px] tracking-[0.2em] text-faint">LOCAL-FIRST AGENT OS</div>
          </div>
        )}
      </div>

      {/* 新建对话 */}
      <div className={`mt-5 ${collapsed ? 'px-3' : 'px-4'}`}>
        <button
          type="button"
          onClick={onNewChat}
          disabled={newChatDisabled}
          title={online ? '新建对话' : '本地服务离线，暂不能新建对话'}
          className="primary-btn w-full"
          style={{ height: 40, padding: collapsed ? 0 : '0 12px', opacity: newChatDisabled ? 0.55 : 1 }}
        >
          {creating ? <RefreshCw size={15} className="animate-spin" /> : <Plus size={15} />}
          {!collapsed && <span>{creating ? '创建中…' : '新建对话'}</span>}
        </button>
      </div>

      {/* 导航 */}
      <nav className="mt-5 min-h-0 flex-1 overflow-y-auto pb-3">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="mb-3">
            {!collapsed ? (
              <div className="mono px-5 pb-1.5 pt-2 text-[9.5px] tracking-[0.2em] text-faint">{group.label}</div>
            ) : (
              <div className="mx-auto mb-2 h-px w-6 bg-line" />
            )}
            <div className={collapsed ? 'flex flex-col items-center gap-1 px-3' : 'flex flex-col gap-0.5 px-3'}>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = view === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    title={item.label}
                    onClick={() => onNavigate(item.key)}
                    className={`nav-item ${active ? 'active' : ''} ${collapsed ? 'justify-center px-0' : ''}`}
                  >
                    <Icon size={16} strokeWidth={1.9} className="shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                    {!collapsed && active && (
                      <span className="ml-auto h-1.5 w-1.5 rounded-full grad-bar" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* 底部状态 + 折叠 */}
      <div className={`border-t border-line py-3 ${collapsed ? 'px-3' : 'px-4'}`}>
        {!collapsed && (
          <div className="mb-2 flex items-center gap-2 px-1.5">
            <span
              className={`pulse-dot h-1.5 w-1.5 shrink-0 rounded-full ${online ? 'bg-ok text-ok' : loading ? 'bg-warn text-warn' : 'bg-danger text-danger'}`}
            />
            <span className="text-[11.5px] text-muted">{loading ? '正在连接本地服务…' : online ? '本地服务在线' : '本地服务离线'}</span>
            <span className="mono ml-auto text-[9.5px] text-faint">v{version || '0.5.0'}</span>
          </div>
        )}
        <button
          type="button"
          onClick={onToggle}
          className={`icon-btn ${collapsed ? 'mx-auto' : ''}`}
          title={collapsed ? '展开侧栏' : '收起侧栏'}
          aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
        >
          {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
        </button>
      </div>
    </aside>
  );
}
