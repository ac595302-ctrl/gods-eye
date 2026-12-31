import { useCallback, useEffect, useRef, useState } from 'react';
import type { MapActivityReceipt, ActivityKind } from '../../contracts/worldActivity';
import type { RegionalActivity } from '../../contracts/regionalActivity';
import { invalidatedSources, listenForMemoryChanges } from '../../../unified-memory/runtime/worldMemoryInvalidation';
import { isNoticeLayer, NOTICE_FRESH_MS } from '../../contracts/restrictions';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import { isBackgroundMapReceipt } from '../mapReceipt';
import { useScreenShown } from '../../../../platform/sessions/screenShown';

export type Topic = 'coverage' | ActivityKind;
interface Page {
  topic: Topic;
  pending?: boolean;
  error?: string;
  coverage?: RegionalActivity;
  observation?: MapActivityReceipt | null;
}
const timestamp = (record: MapActivityReceipt) => record.snapshot.kind === 'baltic' || record.snapshot.kind === 'air'
  ? Date.parse(record.snapshot.data.updated) : Date.parse(record.readAt);

export async function readActivity(topic: Topic, update: boolean, signal: AbortSignal): Promise<Page> {
  const result = await fetch('/api/world-map/activity/' + topic, { method: update && topic !== 'coverage' ? 'POST' : 'GET',
    signal, credentials: 'same-origin', redirect: 'error', cache: 'no-store' });
  if (result.status === 410) return {topic, error: 'This record was withdrawn from Unified Memory.'};
  if (!result.ok) throw Error('Read failed');
  const data = await result.json();
  signal.throwIfAborted();
  if (topic === 'coverage' && data.coverage?.version === 1) return { topic, coverage: data.coverage };
  if (topic !== 'coverage' && (data.observation === null || (data.observation?.snapshot?.kind === topic &&
      data.observation?.version === 1 && data.observation?.objectId && data.observation?.sourceId)))
    return { topic, observation: data.observation };
  throw Error('Invalid activity record');
}

/** Only the open tab may request a source. Reopening a saved sample is local. A grant or
 * record change triggers a canonical read, never an automatic attempt to recreate a deleted observation. */
export function useActivity(topic: Topic, enabled = true) {
  const host = useOwnerWindow();
  const shown = useScreenShown() && enabled;
  const [page, setPage] = useState<Page>({topic, pending: true});
  const [attempt, retry] = useState(0);
  const requested = useRef<Topic | null>(null);
  const last = useRef<Page | null>(null);
  const refresh = useCallback(() => { requested.current = topic; retry(x => x + 1); }, [topic]);
  useEffect(() => {
    if (!enabled) { last.current = null; setPage({topic}); return; }
    let owner: AbortController | null = null, timer: ReturnType<typeof setTimeout> | undefined;
    let review: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      owner?.abort();
      clearTimeout(timer);
      clearTimeout(review);
      review = timer = undefined;
    };
    const set = (next: Page) => {
      last.current = next;
      setPage(next);
      const record = next.observation;
      if (!record) return;
      const retention = record.expiresAt ? Date.parse(record.expiresAt) : Infinity;
      const ageLimit = record.state === 'current' ? timestamp(record) + (isNoticeLayer(topic) ? NOTICE_FRESH_MS : topic === 'air' || topic === 'baltic' ? 900_000 : 604_800_000) : Infinity;
      const delay = Math.min(retention, ageLimit) - Date.now();
      if (!Number.isFinite(delay)) return;
      timer = setTimeout(() => {
        if (Date.now() < Math.min(retention, ageLimit)) set(next);
        else if (retention <= Date.now()) set({topic, error:'The saved observation expired.'});
        else set({ ...next, observation: { ...record, state: 'saved', note: 'Earlier observation. Refresh to check this source.' } });
      }, Math.min(2_147_000_000, Math.max(0, delay) + 1));
    };
    const run = async (intent: 'open' | 'refresh' | 'verify') => {
      cancel();
      if (!shown || host.document.hidden) { set({topic}); return; }
      owner = new AbortController();
      const {signal} = owner;
      const previous = intent === 'refresh' && last.current?.topic === topic ? last.current : null;
      setPage({ ...previous, error: undefined, topic, pending: true });
      try {
        let data = await readActivity(topic, intent === 'refresh', signal);
        if (intent === 'open' && topic !== 'coverage' && (data.observation === null || (isNoticeLayer(topic) && data.observation?.state === 'saved')) && !signal.aborted)
          data = await readActivity(topic, true, signal);
        if (!signal.aborted) set(data);
      } catch {
        if (signal.aborted) return;
        if (topic !== 'coverage') {
          // Losing the network is not authority to redisplay the previous JS object.
          const local = await readActivity(topic, false, signal).catch(() => null);
          if (signal.aborted) return;
          if (local?.error) { set(local); return; }
          if (local?.observation) {
            set({topic, observation:{ ...local.observation, state: 'saved' }, error: 'Update unavailable. Showing the saved observation.'});
            return;
          }
        }
        set({topic, error: topic === 'coverage' ? 'Coverage could not be checked in Unified Memory.' :
          'No verified observation is available. Check your connection and try again.'});
      }
    };
    const invalidate = (event: Event) => {
      if (isBackgroundMapReceipt(event)) return;
      const ids = invalidatedSources(event), current = last.current;
      if (ids && topic !== 'coverage' && current?.topic === topic && current.observation &&
          !ids.includes(current.observation.sourceId) && !current.observation.history.some(point => point.sourceId && ids.includes(point.sourceId))) return;
      if (!shown || host.document.hidden || review) return;
      cancel();
      last.current=null;
      setPage({topic, pending:true});
      review = setTimeout(() => { review = undefined; void run('verify'); }, 220);
    };
    const resume = () => { void run('verify'); };
    const explicit = requested.current === topic;
    requested.current = null;
    void run(explicit ? 'refresh' : 'open');
    window.addEventListener('world-memory:invalidated', invalidate);
    const stopReceiving = listenForMemoryChanges();
    host.document.addEventListener('visibilitychange', resume);
    return () => {
      cancel();
      stopReceiving();
      window.removeEventListener('world-memory:invalidated', invalidate);
      host.document.removeEventListener('visibilitychange', resume);
    };
  }, [topic, attempt, shown, enabled, host]);
  return { page: page.topic === topic && shown ? page : {topic, pending:true} as Page, refresh };
}
