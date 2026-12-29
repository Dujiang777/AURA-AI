import { useCallback, useEffect, useState, type SetStateAction } from 'react';

// Session memory only. Do not write prompts, file contents or credentials to browser storage.
const drafts = new Map<string, string>();
window.addEventListener('aura-session-change', () => drafts.clear());
export function forgetDraft(key: string) {
  drafts.delete(key);
}
export function prepareStudio(kind: 'arena' | 'employee', id: string, staff?: string | null) {
  drafts.set('studio-' + kind + '-job', id);
  if (staff) drafts.set('studio-staff', staff);
}
export function prepareTask(text:string) {
  const current = drafts.get('home');
  if (current && !window.confirm('工作台已有未发送的草稿。用本次结果替换它？')) return false;
  drafts.set('home',text.slice(0,4000));
  drafts.set('home-mode','task');
  return true;
}
export function useDraft(key: string) {
  const [value, update] = useState(() => drafts.get(key) ?? '');
  useEffect(() => {
    const reset = () => update('');
    window.addEventListener('aura-session-change', reset);
    return () => window.removeEventListener('aura-session-change', reset);
  }, []);
  const setValue = useCallback((next: SetStateAction<string>) => {
    const text = typeof next === 'function' ? next(drafts.get(key) ?? '') : next;
    drafts.delete(key);
    if (text) drafts.set(key, text);
    if (drafts.size > 32) drafts.delete(drafts.keys().next().value!);
    update(text);
  }, [key]);
  return [value, setValue] as const;
}
