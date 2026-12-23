import { useCallback, useEffect, useState, type SetStateAction } from 'react';

// Session memory only. Do not write prompts, file contents or credentials to browser storage.
const drafts = new Map<string, string>();
window.addEventListener('aura-session-change', () => drafts.clear());
export function forgetDraft(key: string) {
  drafts.delete(key);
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
