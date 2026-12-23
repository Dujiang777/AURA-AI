import { useEffect, useState } from 'react';
import { Bookmark, BookmarkCheck, LoaderCircle } from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';

export const reading = '/api/v1/reading';

export function useSaved(conversation?: string | null, visible = true) {
  const [ids, set] = useState<string[]>([]);
  useEffect(() => {
    if (!conversation || !visible) return;
    let alive = true;
    const reset = () => { alive = false; set([]); };
    window.addEventListener('aura-session-change', reset);
    apiGet<{saved: string[]}>(reading + '/sources/' + conversation)
      .then(result => { if (alive) set(result.saved); }).catch(() => {});
    return () => { alive = false; window.removeEventListener('aura-session-change', reset); };
  }, [conversation, visible]);
  return ids;
}

export function ExcerptButton({ source, saved, debate = false }: {
  source: string; saved: boolean; debate?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const exists = saved || !!done;
  async function save() {
    if (busy || exists) return;
    setBusy(true);
    setError('');
    try {
      const result = await apiPost<{personal: boolean}>(reading + '/save', { source, debate });
      setDone(result.personal ? '已存入个人摘录库' : '已存入本机共享摘录库');
    } catch (e) { setError(e instanceof Error ? e.message : '保存失败'); }
    finally { setBusy(false); }
  }
  return <>
    <button className={debate ? 'ghost-btn h-8' : 'msg-action'} type="button" disabled={busy || exists}
      data-excerpt={exists} title={exists ? '在左侧摘录库中查看、备注或移除' : '保存当前答案，未登录时访客共享'}
      aria-label={exists ? '已存入摘录库' : '存入摘录库'} onClick={() => void save()}>
      {busy ? <LoaderCircle className="animate-spin" size={13}/> :
        exists ? <BookmarkCheck size={14}/> : <Bookmark size={13}/>}
      {done || (exists ? '已摘录' : '摘录')}
    </button>
    {error && <small role="alert" className="text-danger">{error}</small>}
  </>;
}

export function downloadMarkdown(title: string, content: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
  link.href = url;
  link.download = 'AURA-' + title.replace(/[^\p{L}\p{N}_ -]/gu,'').trim().slice(0,60) + '.md';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}
