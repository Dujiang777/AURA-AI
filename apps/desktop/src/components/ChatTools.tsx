import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, GitBranch, ListOrdered, Search, X } from 'lucide-react';
import { apiPost } from '../lib/api';
import type { ChatMessage } from '../lib/types';
import { downloadMarkdown, reading } from './ExcerptButton';
import './chat-tools.css';

const names: Record<string, string> = { user:'我', assistant:'AURA AI', agent:'智能体' };
export function exportChat(title: string, messages: ChatMessage[]) {
  const sections = messages.filter(m => names[m.role] && !m.id.startsWith('temp-'))
    .map(m => '## ' + names[m.role] + ' · ' + new Date(m.created_at).toLocaleString('zh-CN') + '\n\n' + m.content);
  downloadMarkdown(title, ['# ' + title, ...sections].join('\n\n'));
}

export function ChatIndex({ messages, query, setQuery, go, close, scroll, directory }: {
  messages: ChatMessage[]; query: string; setQuery: (value: string) => void;
  go: (target: string) => void; close: () => void;
  scroll: RefObject<HTMLDivElement | null>; directory: boolean;
}) {
  const [step, setStep] = useState(-1);
  const [list, setList] = useState(directory);
  const needle = query.trim().toLowerCase();
  const results = messages.filter(m => needle ? m.content.toLowerCase().includes(needle) : m.role === 'user');
  const index = Math.min(needle && step < 0 ? 0 : step, results.length-1);
  const target = results[index]?.id;
  const selected = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);

  function advance(delta: number) {
    if (!results.length) return;
    setStep(index < 0 ? (delta > 0 ? 0 : results.length-1) : (index+results.length+delta)%results.length);
  }
  useEffect(() => {
    if (!target) return;
    go(target);
    selected.current?.scrollIntoView({block:'nearest'});
    const registry = window.CSS?.highlights;
    if (!needle || !registry || !window.Highlight) return;
    const row = scroll.current?.querySelector<HTMLElement>('[data-message="' + CSS.escape(target) + '"]');
    const bubble = row?.querySelector('.ai-bubble,.user-bubble');
    if (!bubble || !scroll.current) return;
    const nodes = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT);
    const highlight = new Highlight();
    let node: Node | null;
    while ((node = nodes.nextNode())) {
      const text = node.textContent ?? '';
      const lower = text.toLowerCase();
      let pos = lower.indexOf(needle);
      while (pos !== -1 && pos+needle.length<=text.length && highlight.size < 500) {
        const range = new Range();
        range.setStart(node,pos);
        range.setEnd(node,pos+needle.length);
        if (!highlight.size) {
          const box = scroll.current.getBoundingClientRect();
          const hit = range.getBoundingClientRect();
          if (hit.bottom > box.bottom || hit.top < box.top) {
            scroll.current.scrollTop += hit.top - box.top - box.height / 3;
          }
        }
        highlight.add(range);
        pos = lower.indexOf(needle,pos+needle.length);
      }
    }
    registry.set('chat-hit',highlight);
    return () => { registry.delete('chat-hit'); };
  }, [target, needle, step, list, scroll, go]);

  return <div className="chat-index" onKeyDown={e => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  }}>
    <div className="index-head">
      <Search size={15}/>
      <input autoFocus type="text" ref={search} placeholder="搜索关键词，按 Enter 跳到下一条" aria-label="搜索关键词"
        value={query} onChange={e => { setStep(-1);setQuery(e.target.value); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            advance(e.shiftKey || e.key === 'ArrowUp' ? -1 : 1);
          }
        }}/>
      <small role="status">{needle ? results.length ? (index+1)+' / '+results.length : '无匹配' : results.length+' 个问题'}</small>
      <button type="button" className="icon-btn" disabled={!results.length} onClick={() => advance(-1)} aria-label="上一个匹配"><ArrowUp size={15}/></button>
      <button type="button" className="icon-btn" disabled={!results.length} onClick={() => advance(1)} aria-label="下一个匹配"><ArrowDown size={15}/></button>
      <button type="button" className="icon-btn" aria-label="显示目录" aria-pressed={list} onClick={() => setList(!list)}><ListOrdered size={16}/></button>
      <button type="button" className="icon-btn" aria-label="关闭搜索" onClick={close}><X size={15}/></button>
    </div>
    {list && <div className="index-rows">
      {results.map((msg,i) => {
        const offset = needle ? Math.max(0,msg.content.toLowerCase().indexOf(needle)-20) : 0;
        return <button type="button" key={msg.id} ref={target===msg.id ? selected : undefined} aria-current={target===msg.id}
          onClick={() => {close();go(msg.id);}}>
          <b>{needle ? names[msg.role] : String(i+1).padStart(2,'0')}</b>
          <span>{offset ? '…':''}{msg.content.slice(offset,offset+160)}</span>
          <time>{new Date(msg.created_at).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}</time>
        </button>;
      })}
      {!results.length && <p>{needle?'未找到匹配消息':'暂无提问'}</p>}
    </div>}
  </div>;
}

export function BranchDialog({ conversation, title, anchor, count, close, visit }: {
  conversation: string; title: string; anchor: ChatMessage; count: number;
  close: () => void; visit: (id:string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState((title.replace(/ · 分支$/, '').slice(0,190) + ' · 分支'));
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  async function create() {
    if (!name.trim() || busy) return;
    wait(true);
    try {
      const result = await apiPost<{id:string}>(reading + '/branch',
        {title:name,conversation,message:anchor.id});
      if (ref.current?.open) { close(); visit(result.id); }
    } catch (e) { fail(e instanceof Error ? e.message : '创建失败'); }
    finally { wait(false); }
  }
  return createPortal(<dialog ref={ref} className="branch-dialog" aria-label="创建对话分支"
    onCancel={e => {e.preventDefault(); if (!busy) close();}}>
    <form onSubmit={e => {e.preventDefault(); void create();}}>
      <header><i><GitBranch size={19}/></i><h2>从这里创建分支</h2>
        <button type="button" className="icon-btn" aria-label="关闭分支窗口" onClick={close} disabled={busy}><X size={17}/></button></header>
      <label>新对话标题<input className="field" autoFocus value={name} maxLength={200} onChange={e => setName(e.target.value)}/></label>
      <div className="branch-line"><span>起点</span><i/><b>第 {count} 条</b><i/><span>后续内容</span></div>
      <blockquote>{anchor.content.slice(0,300).replace(/^#{1,6}\s+/gm, '').replace(/\*\*|__|\x60/g, '').replace(/\n+/g, '　')}</blockquote>
      <p>复制前 {count} 条消息（含此回复）到独立对话。保留原项目和模型，新对话使用默认工作区。现在不会调用模型。</p>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" className="ghost-btn" disabled={busy} onClick={close}>取消</button>
        <button type="submit" className="primary-btn" disabled={!name.trim() || busy}><Check size={14}/>创建并打开</button></footer>
    </form>
  </dialog>, document.body);
}
