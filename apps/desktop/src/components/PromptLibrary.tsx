import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownLeft, ArrowLeft, BookMarked, Braces, Check, ChevronRight, Copy, FilePlus2,
  Layers, LockKeyhole, Monitor, Pencil, Plus, Search, Star, Trash2, X } from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import { items, parts, slots, type Library, type Prompt, type Surface } from '../lib/prompts';
import './prompt-library.css';

type Props = {
  input: RefObject<HTMLTextAreaElement | null>;
  draft: string;
  onInsert: (value: string) => void;
  surface: Surface;
  disabled?: boolean;
  limit?: number;
};
type Edit = { source?: Prompt; title: string; body: string };
const url = '/api/v1/prompts';
const filters = ['全部', '收藏', '自建'] as const;
const surfaces = { chat: '对话', task: '任务', debate: '讨论议题' };
const empty: Library = { scope: '', custom: [], stars: [] };
const errorText = (e: unknown) => e instanceof Error ? e.message : '暂时无法读取提示词库';

export default function PromptLibrary(props: Props) {
  const [open, setOpen] = useState(false);
  const { input, disabled } = props;
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (disabled || e.isComposing || e.repeat || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey) ||
          e.key !== '/' || !input.current?.getClientRects().length ||
          document.querySelector('dialog[open],[aria-modal="true"],.acct-menu')) return;
      e.preventDefault();
      setOpen(true);
    }
    const clear = () => setOpen(false);
    window.addEventListener('keydown', key);
    window.addEventListener('aura-session-change', clear);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('aura-session-change', clear);
    };
  }, [disabled, input]);
  return <>
    <button type="button" className="prompt-open" aria-label="提示词库" aria-haspopup="dialog"
      title="提示词库 (Ctrl + /)" aria-keyshortcuts="Control+/ Meta+/" disabled={disabled} onClick={() => setOpen(true)}>
      <BookMarked size={15}/><span>提示词库</span>
    </button>
    {open && createPortal(<LibraryDialog {...props} close={() => setOpen(false)}/>, document.body)}
  </>;
}

function LibraryDialog({ input, draft, onInsert, surface, limit, close, disabled }: Props & {close: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [library, setLibrary] = useState<Library>(empty);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<typeof filters[number]>('全部');
  const [id, setId] = useState('');
  const [entries, setEntries] = useState(new Map<string, string>());
  const [replace, setReplace] = useState(false);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [confirm, setConfirm] = useState<'discard' | 'delete' | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [retry, setRetry] = useState(0);
  const all = items(library, surface);
  const term = query.trim().toLowerCase();
  const shown = all.filter(item => (filter === '全部' || (filter === '收藏' ? item.favorite : !item.icon))
    && [item.title, item.body, item.category].some(s => s?.toLowerCase().includes(term)));
  const selected = shown.find(item => item.id === id) ?? shown[0];
  const body = edit?.body ?? selected?.body ?? '';
  const keys = slots(body);
  const tokens = parts(body);
  const values = new Map(keys.map(k => [k, entries.get(k)?.trim() || '']));
  const filledCount = [...values.values()].filter(Boolean).length;
  const prefix = !replace && draft.trim() ? draft.trimEnd() + '\n\n' : '';
  // Check the expanded length before building a potentially huge repeated placeholder.
  const chunks = tokens.map((s, i) => i % 2 ? values.get(s)! : s);
  const length = chunks.reduce((n, c) => n + c.length, 0);
  const excess = prefix.length + length - (limit ?? 32000);
  const tooLong = excess > 0;
  const filled = length > 32000 ? '' : chunks.join('');
  const ready = filledCount === keys.length && !!filled.trim();
  const shared = library.scope === 'shared';
  const locked = busy || !library.scope;
  const dirty = edit && (edit.title !== (edit.source?.title ?? '') || edit.body !== (edit.source?.body ?? ''));

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('input')?.focus();
    return () => el.close();
  }, []);
  useEffect(() => {
    let alive = true;
    setBusy(true);
    setError('');
    apiGet<Library>(url).then(data => { if (alive) setLibrary(data); })
      .catch(e => { if (alive) setError(errorText(e)); })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [retry]);
  useEffect(() => {
    setEntries(new Map());
    setReplace(false);
    setCopied(false);
    setConfirm(null);
  }, [selected?.id]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  function back() {
    if (confirm) { setConfirm(null); return; }
    if (edit) {
      if (busy) return;
      if (dirty) { setConfirm('discard'); return; }
      setEdit(null);
      setError('');
    } else close();
  }
  function begin(item?: Prompt, from = '') {
    setError('');
    setEdit({ source: item, title: item?.title ?? '', body: item?.body ?? from });
  }
  async function mutate(action: 'star' | 'save' | 'delete') {
    if (locked) return;
    const target = action === 'save' ? edit?.source : selected;
    setBusy(true);
    setError('');
    try {
      const next = await apiPost<Library>(url + '/' + action, {
        scope: library.scope, id: target?.id, version: target?.version,
        ...(action === 'save' ? { title: edit?.title, body: edit?.body } :
          action === 'star' ? { favorite: !target?.favorite } : {}),
      });
      setLibrary(next);
      setConfirm(null);
      if (action === 'save') {
        setQuery('');
        setFilter('自建');
        setId(next.id!);
        setEdit(null);
        setEntries(new Map());
      }
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  function insertVariable() {
    const el = editor.current;
    if (!el || !edit) return;
    const { selectionStart: a, selectionEnd: b } = el;
    const name = edit.body.slice(a,b).trim() || '变量名';
    const token = '{{' + name + '}}';
    if (!slots(token).includes(name)) { setError('请选取 1–24 个字作为变量名，可用文字、数字和下划线。'); return; }
    setError('');
    setEdit({ ...edit, body: edit.body.slice(0,a) + token + edit.body.slice(b) });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a+2, a+2+name.length); });
  }
  function insert() {
    if (!ready || disabled || tooLong || edit || confirm) return;
    const output = prefix + filled;
    onInsert(output);
    close();
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(output.length, output.length);
    });
  }
  function step(delta: number) {
    if (!shown.length) return;
    const next = (shown.indexOf(selected) + delta + shown.length) % shown.length;
    setId(shown[next].id);
    requestAnimationFrame(() => dialog.current?.querySelector('.pl-row[aria-pressed=true]')?.scrollIntoView({block:'nearest'}));
  }

  return <dialog ref={dialog} aria-label="提示词库" className="pl-dialog"
    onCancel={e => { e.preventDefault(); back(); }}
    onClick={e => { if (e.target === dialog.current) back(); }}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); insert(); }
    }}>
    <div className="pl-shell">
      <header>
        <span className="pl-logo"><Layers size={19}/></span>
        <h2>提示词库</h2>
        {library.scope && <small>{shared ? <Monitor size={13}/> : <LockKeyhole size={12}/>}
          {shared ? '本机共享' : '个人模板'}</small>}
        {!edit && <button className="ghost-btn" type="button" disabled={locked} onClick={() => begin()}><Plus size={15}/>新建模板</button>}
        <button className="icon-btn" type="button" aria-label={edit ? '退出编辑' : '关闭提示词库'} onClick={back}><X size={18}/></button>
      </header>
      {error && <div className="pl-notice" role="alert">{error}
        {!library.scope && <button type="button" onClick={() => setRetry(r => r+1)}>重新连接</button>}
      </div>}
      <div className="pl-body">
        <aside inert={!!edit || !!confirm}>
          <label className="pl-search"><Search size={15}/><input type="search" value={query}
            onChange={e => { setQuery(e.target.value); setId(''); }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (['ArrowDown','ArrowUp'].includes(e.key)) { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); }
              if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                dialog.current?.querySelector<HTMLElement>('.pl-inputs textarea,.pl-insert')?.focus();
              }
            }}
            placeholder="搜索名称或内容" aria-label="搜索模板"/></label>
          <div className="pl-filters">{filters.map(name =>
            <button key={name} type="button" aria-pressed={name === filter}
              onClick={() => { setFilter(name); setId(''); }}>{name}</button>)}</div>
          <div className="pl-list">
            {shown.map(item => {
              const Icon = item.icon ?? FilePlus2;
              return <button type="button" key={item.id} className="pl-row" aria-pressed={item === selected}
                onClick={() => setId(item.id)}>
                <i data-tone={item.surface ?? 'mine'}><Icon size={17}/></i>
                <span><b>{item.title}</b><small>{item.category || '自建模板'} · {slots(item.body).length ? slots(item.body).length + ' 个变量' : '无变量'}</small></span>
                {!!item.favorite && <Star size={13} fill="currentColor"/>}
              </button>;
            })}
            {!shown.length && <p>{term ? '没有匹配的模板' : filter === '收藏' ? '点击右侧的星标收藏模板' : '从新建模板开始'}</p>}
          </div>
          {!!draft.trim() && <button className="pl-draft" type="button" disabled={locked} onClick={() => begin(undefined,draft)}>
            <FilePlus2 size={15}/>将当前输入存为模板<ChevronRight size={14}/></button>}
        </aside>
        {edit ? <section className="pl-main" aria-label="模板编辑">
          <div className="pl-scroll">
            <button className="pl-back" type="button" onClick={back}><ArrowLeft size={14}/>返回模板库</button>
            <h3>{edit.source ? '编辑模板' : '新建模板'}</h3>
            <label>名称<input autoFocus className="field" maxLength={60} disabled={busy} value={edit.title} placeholder="例如，每周项目简报"
              onChange={e => setEdit({...edit, title: e.target.value})}/></label>
            <div className="pl-line"><label htmlFor="pl-body">模板内容</label>
              <button className="pl-link" type="button" onClick={insertVariable}><Braces size={14}/>插入变量</button></div>
            <textarea className="field pl-editor" id="pl-body" ref={editor} disabled={busy} value={edit.body} maxLength={8000}
              onChange={e => setEdit({...edit, body:e.target.value})}
              placeholder="请将 {{本周进展}} 整理成适合 {{读者}} 阅读的周报。"/>
            <p>用 {'{{变量名}}'} 标记每次需要填写的内容。同名变量只需填写一次。</p>
            <div className="pl-tags">{keys.map(key => <b key={key}>{key}</b>)}</div>
            <p>{shared ? '未登录，保存后这台电脑上的访客都能查看和编辑。' : '保存到当前账户的本地模板库。'}请勿填写密码或密钥。</p>
          </div>
          {!confirm && <footer><small>{edit.body.length} / 8,000</small>
            <button className="ghost-btn" type="button" onClick={back}>取消</button>
            <button className="primary-btn" type="button" disabled={locked || !edit.body.trim() || !edit.title.trim() || edit.body.length>8000}
              onClick={() => void mutate('save')}>保存模板</button></footer>}
        </section> : selected ? <section className="pl-main">
          <div key={selected.id} className="pl-scroll">
            <div className="pl-line">
              <span className="pl-caption">{selected.category ? '内置模板' : '自建模板'}<ChevronRight size={13}/>{selected.category || (shared ? '本机共享' : '个人模板')}</span>
              <div className="pl-actions">
                <button className="icon-btn" type="button" title={selected.favorite ? '取消收藏' : '收藏模板'}
                  aria-label="收藏模板" aria-pressed={!!selected.favorite} disabled={locked || !!confirm} onClick={() => void mutate('star')}>
                  <Star size={16} fill={selected.favorite ? 'currentColor' : 'none'}/></button>
                <button className="icon-btn" type="button" title="另存为新模板" aria-label="另存为新模板" disabled={locked || !!confirm}
                  onClick={() => begin(undefined,selected.body)}><Copy size={15}/></button>
                {!selected.icon && <>
                  <button className="icon-btn" aria-label="编辑模板" title="编辑模板" disabled={locked || !!confirm} onClick={() => begin(selected)}><Pencil size={15}/></button>
                  <button className="icon-btn" aria-label="删除模板" title="删除模板" disabled={locked || !!confirm} onClick={() => setConfirm('delete')}><Trash2 size={15}/></button>
                </>}
              </div>
            </div>
            <h3>{selected.title}</h3>
            {keys.length > 0 && <div className="pl-inputs">{keys.map(k => <label key={k}>{k}
              <textarea className="field" rows={1} maxLength={32000} placeholder={'填写' + k} value={entries.get(k) ?? ''}
                onChange={e => { setEntries(new Map(entries).set(k,e.target.value)); setCopied(false); }}/>
            </label>)}</div>}
            <div className="pl-line"><strong>提示词预览</strong>
              <button className="pl-link" type="button" onClick={async () => {
                try { await navigator.clipboard.writeText(ready ? filled : body); setCopied(true); }
                catch { setError('无法写入剪贴板，请在预览中手动复制。'); }
              }}>{copied ? <Check size={13}/> : <Copy size={13}/>} {copied ? '已复制' : ready ? '复制内容' : '复制模板'}</button></div>
            <div className="pl-preview">{length > 32000 ? '展开后内容过长，请精简变量。' : tokens.map((s,i) => i % 2 ?
              <mark key={i} data-filled={!!values.get(s)}>{values.get(s) || s}</mark> : s)}</div>
          </div>
          {!confirm && <footer>
            {draft.trim() ? <div className="pl-filters">
              <button type="button" aria-pressed={!replace} onClick={() => setReplace(false)}>追加</button>
              <button type="button" aria-pressed={replace} onClick={() => setReplace(true)}>替换原文</button>
            </div> : <small>{ready ? '插入后可继续编辑' : '已填 ' + filledCount + ' / ' + keys.length}</small>}
            {tooLong && <small role="alert">超出 {excess} 字符</small>}
            <button type="button" className="primary-btn pl-insert" onClick={insert} disabled={!ready || tooLong || disabled}
              title="仅填入输入框，Ctrl + Enter">插入{surfaces[surface]}<ArrowDownLeft size={15}/></button>
          </footer>}
        </section> : <section className="pl-empty"><BookMarked size={28}/>
          <strong>{term ? '换个关键词试试' : filter === '收藏' ? '还没有收藏' : '还没有自建模板'}</strong>
          <button className="ghost-btn" onClick={() => {setFilter('全部');setQuery('');}}>查看全部模板</button></section>}
        {confirm && <div className="pl-confirm" role="alert">
          <strong>{confirm === 'delete' ? '确定删除此模板？' : '放弃未保存的更改？'}</strong>
          <button className="ghost-btn" type="button" disabled={busy} onClick={() => setConfirm(null)}>取消</button>
          <button className="ghost-btn" type="button" disabled={busy} onClick={() => {
            if (confirm === 'delete') void mutate('delete');
            else { setEdit(null); setConfirm(null); setError(''); }
          }}>{confirm === 'delete' ? '确认删除' : '放弃更改'}</button>
        </div>}
      </div>
    </div>
  </dialog>;
}
