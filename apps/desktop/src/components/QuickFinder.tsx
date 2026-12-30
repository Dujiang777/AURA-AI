import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CornerDownLeft, FolderKanban, ListChecks, Maximize, MessageCircle,
  Search, SearchX, Star, SunMoon, Workflow, X, type LucideIcon } from 'lucide-react';
import { NAV_GROUPS, type ViewKey } from '../lib/nav';
import { useLocalSearch, type Resource, type SearchScope } from '../lib/useLocalSearch';
import type { ConversationSummary } from '../lib/types';
import WorkspaceIcon from './WorkspaceIcon';
import './finder.css';

interface Props {
  conversations: ConversationSummary[];
  onNavigate: (key: ViewKey) => void;
  onConversation: (c: ConversationSummary, query: string) => void;
  onResource: (hit: Resource) => void;
  onTask: () => void;
  onTheme: () => void;
  onFocusMode: () => void;
  focusMode: boolean;
  onClose: () => void;
}

type Entry = {
  id: string;
  name: string;
  group: string;
  hint?: string;
  run: () => void;
} & ({ page: ViewKey } | { icon: LucideIcon });

const resources = {
  projects: ['项目', FolderKanban],
  history: ['任务', ListChecks],
  workflows: ['工作流', Workflow],
} as const;
const categories = {
  '': '全部', chats: '对话', projects: '项目', history: '任务', workflows: '工作流', local: '功能与操作',
};
type Category = SearchScope | 'local';
const categoryKeys = Object.keys(categories) as Category[];

export default function QuickFinder({ conversations, onNavigate, onConversation, onClose,
  onResource, onTask, onTheme, onFocusMode, focusMode }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [scope, setScope] = useState<Category>('');
  function selectScope(value: Category) {
    setScope(value);
    setIndex(0);
    input.current?.focus();
  }
  const needle = query.trim().toLowerCase();
  const search = scope !== 'local' && (!!needle || !!scope);
  const result = useLocalSearch(query, '', false, true, 0, conversations, search,
    scope === 'local' ? undefined : { scope });
  const pages: Entry[] = NAV_GROUPS.flatMap((g) => g.items
    .filter((p) => [p.label, g.label, p.key].join(' ').toLowerCase().includes(needle))
    .map((p) => ({ id: p.key, name: p.label, page: p.key, group: g.label, run: () => onNavigate(p.key) })));
  const actions: Entry[] = [
    { id: 'task', name: '新建多智能体任务', icon: ListChecks, group: '操作', run: onTask },
    { id: 'focus', name: focusMode ? '退出专注模式' : '开启专注模式', icon: Maximize, group: 'Ctrl Shift F', run: onFocusMode },
    { id: 'theme', name: '切换浅色 / 深色主题', icon: SunMoon, group: '操作', run: onTheme },
  ];
  const records: Entry[] = result.resources.map((hit) => ({
    id: hit.view + hit.id, name: hit.name, icon: resources[hit.view][1], group: resources[hit.view][0],
    run: () => onResource(hit),
  }));
  const chats: Entry[] = (search ? result.conversations : conversations.slice(0, 4)).map((c) => ({
    id: 'chat' + c.id, name: c.title, group: c.mode === 'debate' ? '讨论' : c.mode === 'task' ? '任务对话' : '对话',
    icon: c.pinned ? Star : MessageCircle, hint: needle ? c.last_message_preview : undefined,
    run: () => onConversation(c, query),
  }));
  const commands = actions.filter(a => (a.name + ' ' + a.group).toLowerCase().includes(needle));
  const entries = scope === 'local' ? [...commands, ...pages] : scope ? [...records, ...chats]
    : needle ? [...pages, ...commands, ...records, ...chats] : [...chats, ...commands, ...pages];
  const current = Math.min(index, entries.length - 1);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    input.current?.focus();
    return () => el.close();
  }, []);
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [current, query, scope]);
  const open = (item: Entry) => {
    onClose();
    item.run();
  };

  return (
    <dialog className="finder" aria-label="快速查找" ref={dialog} onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div>
        <header>
          <Search size={20} />
          <input ref={input} value={query} maxLength={200}
            onChange={(e) => { setQuery(e.target.value); setIndex(0); }}
            role="combobox" aria-label="查找功能或对话" aria-controls="finder-options" aria-expanded="true"
            aria-autocomplete="list" aria-activedescendant={current >= 0 ? 'found-' + current : undefined}
            placeholder={scope ? '搜索' + categories[scope] + '…' : '搜索对话正文、项目、任务、工作流或功能…'} autoComplete="off"
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.altKey && ['ArrowRight', 'ArrowLeft'].includes(e.key)) {
                e.preventDefault();
                const next = categoryKeys.indexOf(scope) + (e.key === 'ArrowRight' ? 1 : -1);
                selectScope(categoryKeys[(next + categoryKeys.length) % categoryKeys.length]);
                return;
              }
              if (!entries.length) return;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setIndex((current + (e.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length);
              }
              if (e.key === 'Enter') { e.preventDefault(); open(entries[current]); }
            }}
          />
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭快速查找"><X size={17} /></button>
        </header>
        <div className="finder-scopes" role="group" aria-label="搜索范围" title="Alt + 左右方向键切换范围">
          {categoryKeys.map(key => <button type="button" key={key} aria-pressed={scope === key}
            onClick={() => selectScope(key)}>{categories[key]}</button>)}
        </div>
        <section role="listbox" id="finder-options" aria-label="查找结果" aria-busy={result.loading}>
          {entries.map((item, i) => (
            <div role="option" key={item.id} id={'found-' + i} aria-selected={current === i}
              onMouseMove={() => setIndex(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => open(item)}>
              <i>{'page' in item ? <WorkspaceIcon name={item.page} size={19} /> : <item.icon size={17} />}</i>
              <span className="truncate">{item.name}
                {item.hint && <span className="finder-hint truncate">{item.hint}</span>}
              </span>
              <small>{item.group}</small>
              <CornerDownLeft size={15} />
            </div>
          ))}
        </section>
        {result.error ? <p role="status">{result.error}</p> : !entries.length && (
          <p role="status">{result.loading ? '查找本地记录…' : <><SearchX size={24} />{needle ? '没有匹配结果，换个关键词试试' : '暂无相关记录'}</>}</p>
        )}
        <footer>
          <kbd><ArrowUp size={13} /></kbd><kbd><ArrowDown size={13} /></kbd>
          选择 <kbd>Enter</kbd>打开 <kbd>Esc</kbd>关闭
          <span className="ml-auto">{result.loading ? '查找中…' : scope && scope !== 'local' ? '本机 · 最近 ' + entries.length + ' 项' : '仅搜索本机'}</span>
        </footer>
      </div>
    </dialog>
  );
}
