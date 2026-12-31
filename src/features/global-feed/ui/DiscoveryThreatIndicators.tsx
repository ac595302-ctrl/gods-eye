import { noJson } from '../../../shared/noJson';
import LoadingSkeleton from '../../../shared/ui/LoadingSkeleton';
import React, { useEffect, useState } from 'react';
import { ArrowUpRight, ShieldAlert } from 'lucide-react';

type Indicator = { id: string; source: 'feodo' | 'tweetfeed'; type: string; value: string; labels: string[]; firstSeen: string; country?: string; reporter?: string; reference?: string };
type Snapshot = { indicators: Indicator[]; sources: Array<{ id: string; name: string; licence: string; count: number; limited?: boolean; error?: string }>; note: string };

const ago = (iso: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} d ago`;
};
/** Defanged for display: an indicator is shown, never made clickable ("bad.example" → "bad[.]example"). */
const defang = (value: string) => value.replace(/^http/i, 'hxxp').replace(/\./g, '[.]');

/** Threat indicators for the Cyber category (24 Nov 2026): researcher reports collected by TweetFeed (each links to its post)
 * and Feodo Tracker's C2 servers. Public domain listings; read from GitHub and abuse.ch, never from X. */
export function DiscoveryThreatIndicators() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null), [error, setError] = useState('');
  useEffect(() => {
    const owner = new AbortController();
    fetch('/api/cyber/indicators', { signal: owner.signal, credentials: 'same-origin' })
      .then(async (response) => { const body = await response.json().catch(noJson); if (!response.ok || !Array.isArray(body.indicators)) throw Error(body.error || 'The threat-indicator sources are unavailable.'); setSnapshot(body); })
      .catch((reason) => { if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : 'The threat-indicator sources are unavailable.'); });
    return () => owner.abort();
  }, []);
  const reports = (snapshot?.indicators || []).filter((item) => item.source === 'tweetfeed').slice(0, 8);
  const servers = (snapshot?.indicators || []).filter((item) => item.source === 'feodo');
  // TweetFeed's month list can hold more than the reader keeps; then the count is the newest reports, not the week's total.
  const capped = Boolean(snapshot?.sources.find((source) => source.id === 'tweetfeed')?.limited), reportCount = snapshot ? snapshot.indicators.length - servers.length : 0;
  return <section className="discovery-radar discovery-threats" aria-label="Threat indicators">
    <header><h2><ShieldAlert size={16} /> Threat indicators</h2></header>
    {error && <p role="status" className="discovery-context-note">{error}</p>}
    {!snapshot && !error && <LoadingSkeleton label="Reading public indicator lists" count={3} height={36} />}
    {snapshot && <>
      <p className="discovery-context-note">{servers.length} botnet C2 {servers.length === 1 ? 'server' : 'servers'} listed by Feodo Tracker · {capped ? 'the newest ' : ''}{reportCount.toLocaleString()} researcher reports from the past 7 days{capped ? ' (more were posted)' : ''}.</p>
      <ol className="discovery-threat-list">{reports.map((item) => <li key={item.id}>
        <code title={item.value}>{defang(item.value)}</code>
        <small>{item.type.toUpperCase()} · {item.labels.slice(0, 2).join(' ') || 'no tag'} · {item.reporter || 'researcher'} · {ago(item.firstSeen)}</small>
        {item.reference && <a href={item.reference} target="_blank" rel="noopener noreferrer" aria-label={`Open ${item.reporter || 'the researcher'}'s post`}>Post<ArrowUpRight size={12} /></a>}
      </li>)}</ol>
      {snapshot.sources.filter((source) => source.error).map((source) => <p key={source.id} role="status" className="discovery-context-note">{source.name}: {source.error}</p>)}
      <p className="discovery-context-note">{snapshot.note} Sources: TweetFeed and Feodo Tracker, public domain. Indicators are defanged and not links.</p>
    </>}
  </section>;
}
