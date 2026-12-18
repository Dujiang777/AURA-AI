import { Moon, PanelRight, RefreshCw, Sun } from 'lucide-react';

interface Props {
  title: string;
  group: string;
  online: boolean;
  loading: boolean;
  port: number | null;
  theme: 'dark' | 'light';
  panelOpen: boolean;
  onToggleTheme: () => void;
  onTogglePanel: () => void;
  onRefresh: () => void;
}

export default function TopBar({
  title,
  group,
  online,
  loading,
  port,
  theme,
  panelOpen,
  onToggleTheme,
  onTogglePanel,
  onRefresh,
}: Props) {
  return (
    <header className="relative z-10 flex h-[58px] shrink-0 items-center gap-4 px-7">
      <div className="min-w-0 flex-1">
        <div className="mono text-[9.5px] tracking-[0.2em] text-faint">
          AURA <span className="mx-1 opacity-50">/</span> {group.toUpperCase()}
        </div>
        <div className="mt-0.5 truncate text-[15px] font-medium text-ink">{title}</div>
      </div>

      <button
        type="button"
        onClick={onRefresh}
        className="chip mono-chip h-8 gap-2 px-3 transition-colors hover:border-line-strong"
        title="重新检测本地服务"
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${online ? 'bg-ok' : loading ? 'bg-warn' : 'bg-danger'}`}
        />
        {loading ? '检测中…' : online ? `本地服务在线${port ? ` · :${port}` : ''}` : '本地服务离线'}
        <RefreshCw size={11} className={loading ? 'animate-spin' : ''} />
      </button>

      <div className="flex items-center gap-1">
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleTheme}
          title={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
          aria-label="切换主题"
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button
          type="button"
          className={`icon-btn ${panelOpen ? 'border-line bg-panel-strong text-ink' : ''}`}
          onClick={onTogglePanel}
          title={panelOpen ? '收起任务面板' : '展开任务面板'}
          aria-label="任务面板"
        >
          <PanelRight size={16} />
        </button>
      </div>
    </header>
  );
}
