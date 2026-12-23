import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Bookmark, Bot, Check, ChevronLeft, ChevronRight, Copy, Download, FileText,
  LibraryBig, MessageSquareText, MessagesSquare, NotebookPen, RefreshCw, Search, Trash2, X } from 'lucide-react';
import ModuleHeader from '../components/ModuleHeader';
import Markdown from '../components/Markdown';
import { downloadMarkdown, reading } from '../components/ExcerptButton';
import { apiGet, apiPost } from '../lib/api';
import './reading.css';

const kinds = { chat: '对话', task: '任务', debate: '讨论' };
const icons = { chat: MessageSquareText, task: Bot, debate: MessagesSquare };
type Kind = keyof typeof kinds;
type Filter = 'all' | Kind;
type Entry = { id: string; conversation_id: string; title: string; source: string; kind: Kind;
  created: number; version: string; note: string };
type Book = { items: (Entry & {preview: string})[]; counts: Partial<Record<Kind, number>>; personal: boolean };
type Page = Entry & { body: string };
type Props = { open: (id: string, source: string, debate: boolean) => void; back: () => void };
const stamp = (ms: number) => new Date(ms).toLocaleString('zh-CN',
  { month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit' });
const failure = (e: unknown) => e instanceof Error ? e.message : '无法读取摘录';
const preview = (text: string) => text.replace(/[#*>`|]/g,'').replace(/\s+/g,' ').trim();

export default function ReadingView(props: Props) {
  const [key, setKey] = useState(0);
  useEffect(() => {
    const clear = () => setKey(i => i+1);
    window.addEventListener('aura-session-change',clear);
    return () => window.removeEventListener('aura-session-change',clear);
  }, []);
  return <Library key={key} {...props}/>;
}

function Library({open,back}: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(0);
  const [revision, update] = useState(0);
  const [book, setBook] = useState<Book>();
  const [id, choose] = useState('');
  const [entry, read] = useState<Page>();
  const [error, fail] = useState('');
  const [confirm, ask] = useState(false);
  const [editing, edit] = useState(false);
  const [note, change] = useState('');
  const [busy, wait] = useState(false);
  const [copied, copy] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const selected = book?.items.find(item => item.id === id) ?? book?.items[0];
  const total = Object.values(book?.counts ?? {}).reduce((n,v) => n+v,0);
  const count = filter === 'all' ? total : book?.counts[filter] ?? 0;
  const active = selected?.id;
  const locked = busy || editing || confirm;
  const refresh = () => update(n => n+1);
  const reset = () => {setPage(0); choose('');};
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ q:query, kind:filter, offset:String(page*30) });
      try {
        const result = await apiGet<Book>(reading + '?' + params);
        if (!live) return;
        if (!result.items.length && page) { setPage(page-1); return; }
        setBook(result);
        fail('');
      } catch (e) { if (live) { setBook(undefined); fail(failure(e)); } }
    }, query ? 180 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [query, filter, page, revision]);
  useEffect(() => {
    let live = true;
    read(undefined);
    ask(false);
    edit(false);
    copy(false);
    if (!active) return;
    apiGet<Page>(reading + '/' + active).then(result => {
      if (live) { read(result); fail(''); body.current?.scrollTo(0,0); }
    }).catch(e => { if (live) fail(failure(e)); });
    return () => { live = false; };
  }, [active, revision]);

  async function mutate(action: 'note' | 'remove') {
    if (busy || !entry) return;
    wait(true);
    try {
      await apiPost(reading + '/' + entry.id + '/' + action, { note, version: entry.version });
      if (action === 'remove') {
        setBook(undefined);
        choose('');
        read(undefined);
      }
      ask(false);
      edit(false);
      refresh();
    } catch (e) { fail(failure(e)); }
    finally { wait(false); }
  }

  return <div className="reading-root fade-up">
    <ModuleHeader title="摘录库" icon={LibraryBig}
      description={book?.personal ? '个人摘录 · 仅保存在当前账户的本地数据库中' : book ? '本机共享 · 登录后可使用个人摘录库' : '保存对话回复、智能体发言和讨论结论'}>
      <button className="ghost-btn" disabled={locked} title="刷新摘录" aria-label="刷新摘录" onClick={refresh}><RefreshCw size={15}/></button>
    </ModuleHeader>
    {error && <p className="read-error" role="alert">{error}</p>}
    {book && !total && !query && filter==='all' ?
      <div className="read-empty">
        <div className="read-illustration" aria-hidden="true">
          <i><FileText size={21}/></i><i><MessagesSquare size={21}/></i><i><Bookmark size={25} fill="currentColor"/></i>
        </div>
        <h2>把值得再读的答案留在这里</h2>
        <p>在回复或讨论结论下点击「摘录」，就能在这里查找、写备注和导出。删除源对话也会移除对应摘录。</p>
        <button type="button" className="primary-btn" onClick={back}>查看最近对话<ArrowUpRight size={14}/></button>
      </div> :
      <div className="read-sheet">
        <aside>
          <label className="read-search"><Search size={15}/><input aria-label="搜索摘录" type="search" placeholder="搜索标题、原文或备注"
            maxLength={160} disabled={locked} value={query} onChange={e => {setQuery(e.target.value);reset();}}/></label>
          <div className="read-filters">{(['all','chat','task','debate'] as const).map(k =>
            <button key={k} aria-pressed={filter===k} disabled={locked} onClick={() => {setFilter(k);reset();}}>
              {k==='all'?'全部':kinds[k]} <span>{k==='all'?total:book?.counts[k] ?? 0}</span></button>)}</div>
          <div className="read-list">
            {book?.items.map(item => {
              const Icon = icons[item.kind];
              return <button className="read-item" type="button" key={item.id} disabled={locked}
                aria-pressed={active===item.id} onClick={() => choose(item.id)}>
                <span data-kind={item.kind}><Icon size={14}/>{kinds[item.kind]}{item.note && <NotebookPen size={12}/>}<time>{stamp(item.created)}</time></span>
                <strong>{item.title}</strong><p>{preview(item.note || item.preview)}</p>
              </button>;
            })}
          </div>
          {count>30 && <div className="read-pages"><button className="icon-btn" disabled={!page || locked} aria-label="上一页" onClick={() => setPage(page-1)}><ChevronLeft size={15}/></button>
            {page+1} / {Math.ceil(count/30)}
            <button className="icon-btn" disabled={(page+1)*30>=count || locked} aria-label="下一页" onClick={() => setPage(page+1)}><ChevronRight size={15}/></button></div>}
        </aside>
        {entry && entry.id === active ? <article>
          <div className="read-actions">
            <span><Bookmark size={14} fill="currentColor"/>{kinds[entry.kind]}摘录</span>
            <button className="icon-btn" aria-label="复制摘录" title={copied?'已复制':'复制摘录'} onClick={async () => {
              try { await navigator.clipboard.writeText(entry.body); copy(true); setTimeout(() => copy(false),1500); }
              catch { fail('无法写入剪贴板，请手动复制。'); }
            }}>{copied ? <Check size={15}/> : <Copy size={15}/>}</button>
            <button className="icon-btn" aria-label="导出摘录" title="导出 Markdown，包含备注" disabled={locked}
              onClick={() => downloadMarkdown(entry.title, '# '+entry.title+'\n\n'+entry.body + (entry.note ? '\n\n---\n\n我的备注\n\n'+entry.note : ''))}><Download size={15}/></button>
            <button className="icon-btn" aria-label="移除摘录" title="移除摘录" disabled={locked} onClick={() => ask(true)}><Trash2 size={15}/></button>
            <button className="ghost-btn" disabled={locked} onClick={() => open(entry.conversation_id,entry.source,entry.kind==='debate')}>回到原文<ArrowUpRight size={14}/></button>
          </div>
          {confirm && <div className="read-confirm" role="alert">移除摘录和备注？原对话会保留。
            <button className="ghost-btn" disabled={busy} onClick={() => ask(false)}>取消</button>
            <button className="ghost-btn" disabled={busy} onClick={() => void mutate('remove')}>确认移除</button></div>}
          <div className="read-page" ref={body}>
            <h2>{entry.title}</h2>
            <small>{new Date(entry.created).toLocaleString('zh-CN')} 保存 · {entry.body.length.toLocaleString()} 字符</small>
            <div className="read-note">{editing ? <>
              <textarea autoFocus className="field" value={note} disabled={busy} maxLength={1000} onChange={e => change(e.target.value)}
                placeholder="记录这条回答为什么有用…" aria-label="摘录备注" />
              <div>{note.length} / 1,000<button className="icon-btn" aria-label="取消编辑" disabled={busy} onClick={() => edit(false)}><X size={15}/></button>
                <button className="primary-btn" disabled={busy} onClick={() => void mutate('note')}>保存备注</button></div>
            </> : <button disabled={locked} onClick={() => {change(entry.note);edit(true);}}>
              <NotebookPen size={14}/>{entry.note || '添加备注'}</button>}</div>
            <Markdown content={entry.body}/>
          </div>
        </article> : <div className="read-empty"><Bookmark size={26}/>
          <h2>{error ? '摘录暂不可用' : !book || active ? '读取摘录中…' : '没有匹配的摘录'}</h2>
          {book && !active && <button className="ghost-btn" onClick={() => {setFilter('all');setQuery('');reset();}}>清除筛选</button>}</div>}
      </div>}
  </div>;
}
