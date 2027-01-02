import React, { useCallback, useEffect, useState } from 'react';
import { turnXReading } from '../../global-feed/ui/xReading';
import type { Alert, AlertNotifyAt, FirstReportSettings, FirstReportState } from '../shared/alertTypes';
import { inWords } from '../shared/firstReports';
import { alertsApi } from '../runtime/alertsClient';
import { accountOf, alertExcerpt, clockTime, evidenceOf, networkOf, publisherTime, relativeTime, validPublication } from './alertFormat';

/** First reports (26 Dec 2026): what quick accounts on X tell before a publisher does. One sentence to choose, who is
 * read and when, and how far ahead X was of the first publisher, counted from the person's own alerts. */
export const firstReportsTitle = (rule: Pick<FirstReportSettings, 'minVoices'>) => `${rule.minVoices} quick accounts on X tell of one event`;
/** X's own mark, one colour, at the size of the other signs on this page. */
export const XGlyph = ({ size = 22 }: { size?: number; strokeWidth?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77zm-1.08 16.17h1.7L7.41 4.73H5.59z" /></svg>;
const names = (list: string[]) => list.map(name => `@${name}`).join(', ');
const minutes = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 60_000;

/** Half of the stories were at least this far ahead; a story that a publisher had first counts as behind. */
export function leadOnPublishers(alerts: ReadonlyArray<Pick<Alert, 'first' | 'sources'>>): { stories: number; ahead: number; middle: number | null } {
  const leads = alerts.flatMap(alert => alert.first && publisherTime(alert) ? [minutes(alert.first.at, publisherTime(alert)!)] : []).filter(Number.isFinite).sort((a, b) => a - b);
  const at = Math.floor(leads.length / 2);
  return { stories: leads.length, ahead: leads.filter(lead => lead > 0).length, middle: leads.length ? leads.length % 2 ? leads[at] : (leads[at - 1] + leads[at]) / 2 : null };
}

export function FirstLead({ alert }: { alert: Alert }) {
  const { accounts, posts, publishers } = evidenceOf(alert.sources);
  const ordered = posts.filter(validPublication).sort((a, b) => Date.parse(a.publishedAt!) - Date.parse(b.publishedAt!));
  const earliest = ordered[0], latest = ordered.at(-1);
  const published = publisherTime(alert), publisher = alert.first?.publisher;
  return <div className="alerts-evidence">
    <div className="alerts-account-list" aria-label="Accounts in listed posts">
      {accounts.map(source => <a key={source.articleId} href={source.url} target="_blank" rel="noopener noreferrer" title={source.publisher}>
        {networkOf(source) === 'x' ? <XGlyph size={12} /> : 'Bluesky'} {accountOf(source)}
      </a>)}
    </div>
    {earliest && <p className="alerts-lead">{ordered.length === 1 ? 'Posted' : 'Earliest post'} · {accountOf(earliest)} · {clockTime(earliest.publishedAt!)}
      {latest && clockTime(latest.publishedAt!) !== clockTime(earliest.publishedAt!) && <span>Latest post · {accountOf(latest)} · {clockTime(latest.publishedAt!)}</span>}
    </p>}
    {publisher ? <p><a href={publisher.url} target="_blank" rel="noopener noreferrer">{publisher.name}</a> · {published ? 'Published ' + clockTime(published) : 'Publication time unavailable'}</p>
      : !publishers && <p>No publisher report linked. These posts may share a source.</p>}
  </div>;
}

export function useFirstReportsRule(settings: { firstReports: FirstReportSettings; systemNotifications: boolean }) {
  const kept = settings.firstReports, [draft, setDraft] = useState(kept), saved = JSON.stringify(kept);
  useEffect(() => setDraft(JSON.parse(saved)), [saved]);
  const save = useCallback((next: FirstReportSettings) => alertsApi.putSettings({ systemNotifications: settings.systemNotifications, firstReports: next }), [settings.systemNotifications]);
  return { draft, set: (patch: Partial<FirstReportSettings>) => setDraft(current => ({ ...current, ...patch })), changed: JSON.stringify({ ...draft, enabled: kept.enabled }) !== saved, save, notify: (notifyAt: AlertNotifyAt) => setDraft(current => ({ ...current, notifyAt })) };
}

export function FirstReportsCheck({ alerts, enabled }: { alerts: Alert[]; enabled: boolean }) {
  const [state, setState] = useState<FirstReportState | null>(null), [failed, setFailed] = useState(''), [busy, setBusy] = useState(false);
  const read = useCallback(() => alertsApi.firstReports().then(next => { setState(next); setFailed(''); }, error => setFailed(error instanceof Error ? error.message : 'The state of the reading could not be read.')), []);
  useEffect(() => { void read(); }, [read]);
  const turnOn = () => { setBusy(true); void turnXReading(true).then(read, error => setFailed(error instanceof Error ? error.message : 'Reading X could not be turned on.')).then(() => setBusy(false)); };
  const lead = leadOnPublishers(alerts), last = alerts.find(alert => publisherTime(alert)), every = state ? Math.round(state.everySeconds / 6) / 10 : 0;
  return <div className="alerts-check">
    {!state ? <p role={failed ? 'alert' : 'status'}>{failed || 'Reading…'}</p> : <>
      {!state.readingX ? <div className="alerts-first-off"><p><strong>Reading X is off, so nothing is read.</strong> It needs no account. The posts come through a public service.</p><button type="button" className="ge-btn" disabled={busy} onClick={turnOn}>Turn on reading X</button></div>
        : <p><strong>{enabled ? `Read every ${every} minutes while God’s Eye is open.` : 'This rule is off.'}</strong>{state.last && enabled ? ` ${state.last.answered} of ${state.last.asked} accounts answered ${relativeTime(state.last.at)}.` : ''}</p>}
      {lead.stories > 0 && <p>An X post preceded the linked publisher report in {lead.ahead} of {lead.stories} timed {lead.stories === 1 ? 'match' : 'matches'}{lead.middle !== null && lead.middle > 0 ? ` · Median lead ${inWords(lead.middle)}` : ''}.</p>}
      {last?.first?.publisher && <p className="alerts-note">{alertExcerpt(last.title)} · @{last.first.handle} and {last.first.publisher.name}</p>}
      {failed && <p role="alert">{failed}</p>}
    </>}
  </div>;
}

export function FirstReportsMore() {
  const [state, setState] = useState<FirstReportState | null>(null);
  useEffect(() => { let stale = false; void alertsApi.firstReports().then(next => { if (!stale) setState(next); }, () => undefined); return () => { stale = true; }; }, []);
  return <>
    <p className="alerts-note">Such accounts are quick because many of them pass on a claim with no source. Accounts that carry the same words count as one, and an alert says “not confirmed” until a publisher reports it. Your own rules of words are compared with these posts too.</p>
    {state && <dl className="alerts-first-who"><dt>Quick accounts</dt><dd>{names(state.accounts)}</dd><dt>Officials</dt><dd>{names(state.officials)}</dd><dt>People you follow on X</dt><dd>{state.followed.length ? names(state.followed) : 'None yet. Follow a person in Global Feed, Social, and the app reads them here too.'}</dd></dl>}
  </>;
}
