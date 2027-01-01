import { noJson } from '../../../shared/noJson';
import React, { useCallback, useEffect, useState } from 'react';
import { Row, SwitchRow } from '../../../shared/ui/hubParts';
import WaitButton from '../../../shared/ui/WaitButton';
import type { NewsCollectorStatus as Status } from '../../../types/newsCollector';

const collector = async (method: 'GET' | 'PUT' | 'POST', body?: object, signal?: AbortSignal): Promise<Status> => {
  const response = await fetch(method === 'POST' ? '/api/news/collector/run' : '/api/news/collector', { method, signal, credentials: 'same-origin', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const value = await response.json().catch(noJson);
  if (!response.ok) throw Error((value as { error?: string }).error || `Background collection is unavailable (${response.status}).`);
  // An answer without its counts is no status: it says so in its own row. Thrown while drawing, it took the whole Review screen
  // down, and the delivery of loaded articles to Memory with it.
  const status = value as Partial<Status>;
  if ([status.savedToday, status.sources, status.failing].some(count => typeof count !== 'number')) throw Error('Collection status is unavailable.');
  return value as Status;
};

/** Background collection status and its off switch, in Memory Review (22 Nov 2026). Collection saves public
 * sources on an adaptive schedule even when no feed is open; it never calls a model. */
export default function NewsCollectorStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try { setStatus(await collector('GET', undefined, signal)); setError(''); }
    catch (reason) { if (!signal?.aborted) setError(reason instanceof Error ? reason.message : 'Collection status is unavailable.'); }
  }, []);
  useEffect(() => {
    const owner = new AbortController();
    void refresh(owner.signal);
    return () => owner.abort();
  }, [refresh]);
  const act = async (run: () => Promise<Status>) => {
    setBusy(true);
    try { setStatus(await run()); setError(''); } catch (reason) { setError(reason instanceof Error ? reason.message : 'The collector did not respond.'); } finally { setBusy(false); }
  };
  if (error && !status) return <ul className="ge-rows news-collector"><Row title="Collect news in the background" text={error} end={<button type="button" className="ge-btn ge-btn-small" onClick={() => void refresh()}>Try again</button>} /></ul>;
  if (!status) return null;
  const last = status.lastRunAt ? new Date(status.lastRunAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '', { allowance } = status;
  const number = (value: number) => value.toLocaleString(), gigabytes = ((status.freeBytes || 0) / 1e9).toFixed(1);
  // One sentence: what it does now, and why it does less than usual.
  const pace = !status.enabled ? 'Off. News is read only while a feed is open.'
    : status.pace === 'hot' ? 'Paused while this computer is hot.'
    : status.pace === 'paused' ? 'Automatic collection paused. Check the database limit and free disk space in Settings → Memory.'
    : status.pace === 'slow' ? `Slower: ${gigabytes} GB free on this computer. The usual pace returns above 12 GB.`
    : status.pace === 'battery' ? 'On battery it reads a few sources every ten minutes.' : '';
  const today = `${number(status.savedToday)} saved today from ${number(status.sources)} sources${status.failing ? `, ${number(status.failing)} of them do not answer` : ''}.${last ? ` Last read at ${last}.` : ''}`;
  return (
    <ul className="ge-rows news-collector">
      <SwitchRow title="Collect news in the background" checked={status.enabled} disabled={busy} onChange={(enabled) => void act(() => collector('PUT', { enabled }))}
        text={<>{pace}{pace && status.enabled ? ' ' : ''}{status.enabled && today}</>} />
      {allowance && <Row title="News kept each day" text={allowance.joinLimit === null ? undefined : `${number(allowance.joinedToday)} of ${number(allowance.joinLimit)} added to Memory today. The others stay in the feed and join when you load, read or save them.`}
        end={<select aria-label="News kept each day" value={allowance.volume} disabled={busy} onChange={(event) => void act(() => collector('PUT', { volume: event.target.value }))}>
          <option value="light">Light, 1,500</option><option value="balanced">Balanced, 5,000</option><option value="everything">Everything</option>
        </select>} />}
      {status.enabled && <Row title="Read every source now" text={error ? <span role="alert">{error}</span> : undefined}
        end={<WaitButton className="ge-btn ge-btn-small" disabled={status.pace === 'paused'} onPress={() => act(() => collector('POST', {}))}>Collect now</WaitButton>} />}
    </ul>
  );
}
