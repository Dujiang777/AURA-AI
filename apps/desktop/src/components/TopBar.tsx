import { ThemeButton } from './Themes';
import { flushSync } from 'react-dom';
import {
  ChevronLeft,
  Minimize,
  Maximize,
  ChevronRight,
  Network,
  Moon,
  Search,
  PanelRight,
  RefreshCw,
  Sun,
  MessagesSquare,
} from 'lucide-react';

export type AppMode = 'collab' | 'debate';

interface Props {
  title: string;
  group: string;
  mode: AppMode;
  quest?: string;
  online: boolean;
  loading: boolean;
  port: number | null;
  theme: 'dark' | 'light';
  panelOpen: boolean;
  taskCounts: { waiting:number; open:number };
  onModeChange: (mode: AppMode) => void;
  onToggleTheme: () => void;
  onTogglePanel: () => void;
  onRefresh: () => void;
  onFind: () => void;
  focusMode: boolean;
  onFocusMode: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
}

export default function TopBar({
  title,
  group,
  mode,
  quest,
  online,
  loading,
  port,
  theme,
  panelOpen,
  taskCounts,
  onModeChange,
  onToggleTheme,
  onTogglePanel,
  onRefresh,
  onFind,
  focusMode,
  onFocusMode,
  onPrevious,
  onNext,
}: Props) {
  const switchTheme = (button: HTMLButtonElement) => {
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onToggleTheme();
      return;
    }
    const root = document.documentElement;
    const rect = button.getBoundingClientRect();
    root.style.setProperty('--theme-origin', `${rect.x + rect.width / 2}px ${rect.y + rect.height / 2}px`);
    const transition = document.startViewTransition(() => flushSync(onToggleTheme));
    // A second toggle can skip an in-progress transition.
    void transition.ready.catch(() => {});
  };

  return (
    <header className="app-bar relative z-10 flex shrink-0 items-center">
      <div className="trail-buttons">
        <button type="button" aria-label="后退" title="后退 (Alt + ←)" disabled={!onPrevious} onClick={onPrevious}><ChevronLeft size={16}/></button>
        <button type="button" aria-label="前进" title="前进 (Alt + →)" disabled={!onNext} onClick={onNext}><ChevronRight size={16}/></button>
      </div>
      <div className="view-path">
        <span>{group}</span>
        <ChevronRight size={13} />
        <strong className="truncate" title={quest || title}>
          {title}
        </strong>
        {quest && (
          <span className="view-detail truncate" title={quest}>
            {quest}
          </span>
        )}
      </div>
      {/* 当前模式 / 模式切换（切换不丢失当前对话与任务状态） */}
      <div
        className="segmented workspace-mode shrink-0"
        role="group"
        aria-label="工作模式切换"
        title="切换模式不会丢失当前对话与任务状态"
      >
        <button
          type="button"
          className={`segmented-item ${mode === 'collab' ? 'active' : ''}`}
          onClick={() => onModeChange('collab')}
          aria-pressed={mode === 'collab'}
        >
          <Network size={15} className="mr-1.5" />
          智能体协作
        </button>
        <button
          type="button"
          className={`segmented-item ${mode === 'debate' ? 'active' : ''}`}
          onClick={() => onModeChange('debate')}
          aria-pressed={mode === 'debate'}
        >
          <MessagesSquare size={15} className="mr-1.5" />
          多模型讨论
        </button>
      </div>

      <button
        className="open-finder"
        type="button"
        onClick={onFind}
        title="查找对话、项目、任务和工作流 (Ctrl + K)"
        aria-keyshortcuts="Control+k Meta+k"
        aria-label="快速查找"
      >
        <Search size={16} />
        <span>搜索</span>
        <kbd>Ctrl K</kbd>
      </button>
      <button
        type="button"
        onClick={onRefresh}
        className={`service-check icon-btn ${!online && !loading ? 'offline' : ''}`}
        aria-label="重新检测本地服务"
        title={`重新检测本地服务${port ? ' · 127.0.0.1:' + port : ''}`}
      >
        <span className={loading || online ? 'sr-only' : 'text-danger'}>
          {loading ? '检测中…' : online ? '本地服务在线' : '本地服务离线'}
        </span>
        <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
      </button>

      <div className="flex items-center gap-1 top-actions">
        <button type="button" className="icon-btn focus-toggle" aria-label={focusMode ? '退出专注模式' : '专注模式'}
          title={(focusMode ? '退出专注模式' : '专注模式') + ' (Ctrl + Shift + F)'} onClick={onFocusMode}>
          {focusMode ? <Minimize size={16} /> : <Maximize size={15} />}
        </button>
        <ThemeButton />
        <button
          type="button"
          className="icon-btn"
          onClick={(e) => switchTheme(e.currentTarget)}
          title={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
          aria-label="切换主题"
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button
          type="button"
          aria-pressed={panelOpen}
          className={`icon-btn relative ${panelOpen ? 'border-line bg-panel-strong text-ink' : ''}`}
          onClick={onTogglePanel}
          title={taskCounts.open ? `当前 ${taskCounts.open} 项，待审批 ${taskCounts.waiting} 项` : panelOpen ? '收起任务面板' : '展开任务面板'}
          aria-label="任务面板"
        >
          <PanelRight size={16} />
          <span>任务面板</span>
          {taskCounts.open>0 && <b className="tq-badge" data-waiting={!!taskCounts.waiting}>{taskCounts.waiting || taskCounts.open}</b>}
        </button>
      </div>
    </header>
  );
}
