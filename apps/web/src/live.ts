/**
 * Live updates: one Server-Sent Events stream per signed-in screen (apps/api/src/live.ts). When anything changes at
 * this property, the screen re-reads what it shows (only queries on screen refetch); bursts are folded into one
 * refresh. After a dropped connection, the "hello" on reconnect makes it catch up on whatever was missed.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

export type LiveState = 'live' | 'connecting' | 'off';
/** Never refetched by a live event: who is signed in, the address, and issued invoices (they never change). */
const KEEP = new Set(['me', 'site', 'lan', 'document']);

export function useLive(): LiveState {
  const qc = useQueryClient();
  const [state, setState] = useState<LiveState>('connecting');
  useEffect(() => {
    if (typeof EventSource === 'undefined') { setState('off'); return; }
    let timer: ReturnType<typeof setTimeout> | undefined, connectedBefore = false;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void qc.invalidateQueries({ predicate: q => !KEEP.has(String(q.queryKey[0])) }), 150);
    };
    const es = new EventSource('/api/events');
    es.addEventListener('hello', () => { setState('live'); if (connectedBefore) refresh(); connectedBefore = true; });
    es.onmessage = refresh;
    es.onerror = () => setState(es.readyState === EventSource.CLOSED ? 'off' : 'connecting');
    return () => { clearTimeout(timer); es.close(); };
  }, [qc]);
  return state;
}
