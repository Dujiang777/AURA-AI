import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CornerDownLeft, MessageCircle, Search, SearchX, Star, X } from 'lucide-react';
import { NAV_GROUPS, type ViewKey } from '../lib/nav';
import type { ConversationSummary } from '../lib/types';
import './finder.css';

interface Props {
  conversations: ConversationSummary[];
  onNavigate: (key: ViewKey) => void;
  onConversation: (id: string) => void;
  onClose: () => void;
}

const pages = NAV_GROUPS.flatMap((group) =>
  group.items.map((item) => ({
    type: 'page' as const,
    id: item.key,
    name: item.label,
    group: group.label,
    icon: item.icon,
    search: [item.label, group.label, item.key].join(' ').toLowerCase(),
  })),
);

export default function QuickFinder({ conversations, onNavigate, onConversation, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const entries = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const chats = conversations
      .filter((c) => !needle || [c.title, c.last_message_preview].join(' ').toLowerCase().includes(needle))
      .map((c) => ({
        type: 'chat' as const,
        id: c.id,
        name: c.title,
        group: '对话',
        icon: c.pinned ? Star : MessageCircle,
      }));
    const matches = pages.filter((m) => m.search.includes(needle));
    return needle ? [...matches, ...chats] : [...chats.slice(0, 4), ...matches];
  }, [query, conversations]);
  const current = Math.min(index, entries.length - 1);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [current, query]);

  const open = (item: (typeof entries)[number]) => {
    if (!item) return;
    onClose();
    if (item.type === 'page') onNavigate(item.id);
    else onConversation(item.id);
  };

  return (
    <dialog
      className="finder"
      aria-label="快速查找"
      ref={dialog}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div>
        <header>
          <Search size={21} />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            role="combobox"
            aria-label="查找功能或对话"
            aria-controls="finder-options"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-activedescendant={current >= 0 ? 'found-' + current : undefined}
            placeholder="查找功能或最近对话…"
            autoComplete="off"
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !entries.length) return;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setIndex((current + (e.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length);
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                open(entries[current]);
              }
            }}
          />
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭快速查找">
            <X size={17} />
          </button>
        </header>
        <section role="listbox" id="finder-options" aria-label="查找结果">
          {entries.map((item, i) => (
            <div
              role="option"
              key={item.type + item.id}
              id={'found-' + i}
              aria-selected={current === i}
              onMouseMove={() => setIndex(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => open(item)}
            >
              <i>
                <item.icon size={17} />
              </i>
              <span className="truncate">{item.name}</span>
              <small>{item.group}</small>
              <CornerDownLeft size={15} />
            </div>
          ))}
        </section>
        {!entries.length && (
          <p role="status">
            <SearchX size={25} />
            没有匹配结果，换个关键词试试
          </p>
        )}
        <footer>
          <kbd>
            <ArrowUp size={13} />
          </kbd>
          <kbd>
            <ArrowDown size={13} />
          </kbd>
          选择 <kbd>Enter</kbd>打开 <kbd>Esc</kbd>关闭
        </footer>
      </div>
    </dialog>
  );
}
