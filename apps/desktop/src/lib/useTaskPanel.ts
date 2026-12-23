import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, streamPanel } from './api';

export type PanelItem = {
  kind: 'task' | 'debate' | 'workflow';
  id: string; conversation_id: string | null; workflow_id: string | null;
  goal: string; updated_at: number; status: string; seq?: number; event?: string;
  bucket: 'waiting' | 'active' | 'paused' | 'recent';
  stage?: string; round_no?: number; rounds?: number; total?: number; done?: number; step?: string;
};

type Snapshot = { items: PanelItem[]; agents: {key:string;name:string;role:string}[] };
export type PanelFrame = Snapshot | { heartbeat: true } | { revoked: true };
type State = {
  watch: string; generation: number;
  connection: 'connecting' | 'live' | 'retry' | 'revoked';
} & Snapshot;
const initial: State = { items: [], agents: [], watch: '', generation: 0, connection: 'connecting' };
export const itemStamp = (t?: PanelItem) => t ? [t.id,t.updated_at,t.status,t.seq].join('/') : '';

/** One authenticated subscription per window, independent of the visible page. */
export function useTaskPanel(watch: string) {
  const [state, set] = useState<State>(initial);
  const previous = useRef<PanelItem[]>([]);
  const [attempt, request] = useState(0);
  const refresh = useCallback(() => request(i => i + 1), []);
  useEffect(() => {
    let disposed = false;
    let retry: number | undefined;
    let watchdog: number | undefined;
    let connection: AbortController | undefined;
    let delay = 700;
    const reset = () => {
      disposed = true;
      connection?.abort();
      previous.current = [];
      set(initial);
      refresh();
    };
    const connect = async () => {
      if (disposed) return;
      retry = undefined;
      const ctrl = new AbortController();
      connection = ctrl;
      let fresh = true;
      let revoked = false;
      const arm = () => {
        clearTimeout(watchdog);
        watchdog = window.setTimeout(() => ctrl.abort(), 16000);
      };
      arm();
      try {
        await streamPanel(watch, frame => {
          if (disposed || revoked) return;
          arm();
          if ('revoked' in frame) {
            revoked = true;
            ctrl.abort();
          } else if ('items' in frame) {
            const running = new Set(previous.current.filter(item => item.kind==='task' && item.bucket!=='recent').map(item => item.id));
            previous.current = frame.items;
            for (const item of frame.items) {
              if (item.kind !== 'task' || !running.has(item.id) || item.bucket !== 'recent') continue;
              const detail = item.status === 'completed' ? 'execution.completed' :
                item.status === 'failed' ? 'task.failed' : item.status === 'cancelled' ? 'task.cancelled' : '';
              if (detail) window.dispatchEvent(new CustomEvent('aura-task-result', { detail }));
            }
            const first = fresh;
            fresh = false;
            delay = 700;
            set(previous => ({ ...frame, watch, connection: 'live',
              generation: previous.generation + Number(first) }));
          }
        }, ctrl.signal);
      } catch (err) {
        if (err instanceof ApiError && [401,403].includes(err.status)) revoked = true;
      } finally {
        clearTimeout(watchdog);
      }
      if (disposed) return;
      if (revoked) {
        previous.current = [];
        set({ ...initial, connection:'revoked' });
        return;
      }
      set(old => ({ ...old, connection: 'retry' }));
      retry = window.setTimeout(connect, delay);
      delay = Math.min(12000, delay * 2);
    };
    const wake = () => {
      if (retry && !disposed) {
        clearTimeout(retry);
        retry = undefined;
        void connect();
      }
    };
    window.addEventListener('aura-session-change',reset);
    window.addEventListener('online',wake);
    window.addEventListener('focus',wake);
    void connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      clearTimeout(watchdog);
      connection?.abort();
      window.removeEventListener('aura-session-change',reset);
      window.removeEventListener('online',wake);
      window.removeEventListener('focus',wake);
    };
  }, [watch, attempt, refresh]);
  return { ...state, refresh };
}

export type TaskFeed = ReturnType<typeof useTaskPanel>;
