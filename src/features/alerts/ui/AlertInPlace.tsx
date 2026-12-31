import { useState } from 'react';
import { Check, Layers, Pencil, Trash2 } from 'lucide-react';
import type { Alert, AlertsSnapshot } from '../shared/alertTypes';
import { alertsApi, hasCoverage, openInCoverageLens, openSourceInReader } from '../runtime/alertsClient';
import { openAlerts } from '../runtime/alertSignals';
import { useAppStore } from '../../../store/useAppStore';
import { publisherWords, relativeTime } from './alertFormat';
import { DatasetRowItem } from './DatasetRowItem';
import { RuleOfAlert } from './AlertRulesView';
import './alerts.css';

/** An alert opened where it stands, in the External Apps inbox (owner, 23 Dec 2026: a press on an alert must not open a
 * window; accept it, edit it or remove it here). Accept and Remove are the Alerts window's own decisions: the same record,
 * the same history. `onDecided` lets the list keep the line with its Undo. */
export default function AlertInPlace({ alert, snapshot, onDecided }: { alert: Alert; snapshot: AlertsSnapshot; onDecided(word: 'Accepted' | 'Removed'): void }) {
  const openWindow = useAppStore(state => state.openWindow), [editing, setEditing] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const decide = async (action: 'handled' | 'dismissed', word: 'Accepted' | 'Removed') => {
    setBusy(true); setProblem('');
    try { await alertsApi.act(alert.id, action); onDecided(word); }
    catch (error) { setProblem(error instanceof Error ? error.message : 'That did not work.'); setBusy(false); }
  };
  const data = alert.dataset;
  return <div className="alert-in-place">
    {alert.signals.length > 0 && <p>{alert.signals.slice(0, 3).map(signal => publisherWords(signal.text, alert.sources).replace(/[.\s]+$/, '')).join('. ')}.</p>}
    {data ? data.rows.length > 0 && <ul className="alerts-reasons">{data.rows.slice(0, 6).map(row => <DatasetRowItem key={row.key} row={row} column={data.column} days={data.days} />)}</ul>
      : alert.sources.length > 0 && <ul className="alert-in-place-reports" aria-label="Reports">{alert.sources.slice(0, 4).map(source => <li key={source.articleId}>
        <button type="button" onClick={() => openSourceInReader(source, openWindow)} title="Read it">{source.title.trim() === alert.title.trim() ? 'Read the story' : source.title}</button><small>{[source.publisher, source.publishedAt ? relativeTime(source.publishedAt) : ''].filter(Boolean).join(', ')}</small></li>)}</ul>}
    {!data && !alert.desk && alert.sourceCount > Math.min(4, alert.sources.length) && <p className="alert-in-place-more">{alert.sourceCount - Math.min(4, alert.sources.length)} more reports are in Alerts.</p>}
    <div className="alert-in-place-actions" role="group" aria-label="Decide">
      <button type="button" className="ge-btn ge-btn-small ge-btn-primary" disabled={busy} onClick={() => void decide('handled', 'Accepted')} title="You have seen it: it leaves this list"><Check aria-hidden="true" />Accept</button>
      <button type="button" className="ge-btn ge-btn-small" aria-expanded={editing} onClick={() => setEditing(value => !value)} title="Change the rule that raised it"><Pencil aria-hidden="true" />Edit</button>
      <button type="button" className="ge-btn ge-btn-small" disabled={busy} onClick={() => void decide('dismissed', 'Removed')} title="Take it out of your alerts"><Trash2 aria-hidden="true" />Remove</button>
      {hasCoverage(alert) && <button type="button" className="ge-btn ge-btn-small" onClick={() => openInCoverageLens(alert, openWindow)}><Layers aria-hidden="true" />Coverage Lens</button>}
      <button type="button" className="alert-in-place-all" onClick={() => openAlerts({ alertId: alert.id })}>Open in Alerts</button>
    </div>
    {problem && <p className="alerts-error" role="alert">{problem}</p>}
    {editing && <div className="alert-in-place-rule alerts-app"><RuleOfAlert alert={alert} snapshot={snapshot} openWindow={openWindow} onDeleted={() => setEditing(false)} /></div>}
  </div>;
}
