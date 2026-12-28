import { useEffect, useState } from 'react';
import { apiPost } from './api';
import type { ConversationSummary } from './types';

export type Resource = { view: 'projects' | 'workflows' | 'history'; id: string; name: string };
export type ActivityFilter = { day: string; metric: 'messages' | 'created' };
export type SearchScope = Resource['view'] | 'chats' | '';
export type SearchResult = { conversations: ConversationSummary[]; total: number; resources: Resource[] };
const empty: SearchResult = { conversations: [], total: 0, resources: [] };

// Keep the query out of the URL. Ignore late answers, including during IME input and navigation.
export function useLocalSearch(
  query: string, mode: string, pinned: boolean, workspace: boolean, page: number,
  revision: ConversationSummary[], enabled = true,
  filters?: ActivityFilter | { scope: SearchScope },
) {
  const q = query.trim();
  const limit = workspace ? 12 : 20;
  const key = JSON.stringify({ q, mode, pinned, workspace, limit, offset: page * limit, ...filters });
  const [state, setState] = useState({ key: '', result: empty, error: '', revision });
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const timer = window.setTimeout(() => {
      apiPost<SearchResult>('/api/v1/search', JSON.parse(key), 8000).then(
        (result) => { if (current) setState({ key, result, revision, error: '' }); },
        () => { if (current) setState({ key, result: empty, revision, error: '无法读取本地记录，请检查连接后重试。' }); },
      );
    }, q ? 180 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [key, q, revision, enabled]);
  const ready = enabled && state.key === key && state.revision === revision;
  return { ...(ready ? state.result : empty), limit, loading: enabled && !ready, error: ready ? state.error : '' };
}
