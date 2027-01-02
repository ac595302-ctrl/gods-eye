import React, { useEffect, useMemo, useRef, useState } from 'react';
import { publicXQuery } from '../shared/xPublicQuery';
import { refreshXReading, type XReading } from './xReading';

/** Both public surfaces disclose and confirm exactly one bounded search.
 * There are no automatic retries or requests for accounts outside that query. */
export function useXEnhancement(reading: XReading | null, active: boolean, onAdded: () => void) {
  const revision = reading?.revision;
  const plan = useMemo(() => publicXQuery((reading?.sources || []).map(row => row.handle)), [reading?.sources]);
  const available = active && reading?.on && revision !== undefined && plan.included.length > 0;
  const [confirmedScope, setScope] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const owner = useRef<AbortController | null>(null);
  const scope = available ? JSON.stringify([revision, plan.included, plan.omitted]) : '';
  const confirming = !!scope && confirmedScope === scope;
  useEffect(() => {
    setScope(null);
    setMessage('');
    return () => owner.current?.abort();
  }, [scope]);

  const run = async () => {
    if (!confirming || busy || owner.current) return;
    const request = new AbortController();
    owner.current = request;
    setBusy(true); setScope(null); setMessage('Checking public X sources…');
    try {
      const response = await fetch('/api/social/x/enhance', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmBilledRead: true, revision, handles: plan.included }), signal: request.signal,
      });
      const value = await response.json();
      if (request.signal.aborted) return;
      if (!response.ok) {
        setMessage(value.error || 'Could not add API results.');
        if (response.status === 409) void refreshXReading().catch(() => undefined);
        return;
      }
      setMessage(`X API · ${value.checked} checked · ${value.added} added to public posts`);
      onAdded();
    } catch {
      if (!request.signal.aborted) setMessage('The search did not finish. X may have billed it. No retry was sent.');
    } finally {
      owner.current = null;
      setBusy(false);
    }
  };
  const notice = confirming ? <div className="social-note flex flex-wrap items-center gap-2 text-xs" role="group" aria-label="Confirm public X search">
    <p>One billed X API search covers {plan.included.length} of {plan.included.length + plan.omitted.length} selected public accounts and returns up to 30 posts.
      {plan.omitted.length > 0 && <> The query limit excludes {plan.omitted.map(name => '@' + name).join(', ')}. Narrow the source list to include them.</>}</p>
    <button type="button" className="ge-btn ge-btn-small" onClick={() => void run()}>Confirm billed search</button>
    <button type="button" className="ge-btn ge-btn-small" onClick={() => setScope(null)}>Cancel</button>
  </div> : message ? <p role="status" className="social-note text-xs">{message}</p> : null;
  return { disabled: !available || busy || confirming, busy, notice, open: () => { if (available && !busy) setScope(scope); } };
}
