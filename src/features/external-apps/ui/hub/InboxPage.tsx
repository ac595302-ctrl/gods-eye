import { Suspense, useEffect, useMemo, useState } from 'react';
import { BellRing } from 'lucide-react';
import { lazy } from '../../../../platform/lazyView';
import { PictureHeader, SectionHead } from '../../../../shared/ui/hubParts';
import { alertsApi, useAlertsSnapshot } from '../../../alerts/runtime/alertsClient';
import { alertOrigin } from '../../../alerts/ui/alertFormat';
import type { Alert } from '../../../alerts/shared/alertTypes';
import { HUB_APP_NAME, type HubInterrupt, type HubRow } from '../../shared/hub';
import { markHubRead, openHubItem, saveHubSettings, useHub } from '../../runtime/hub';
import { PersonMark } from './marks';
import PeoplePicker from './PeoplePicker';
import Reply, { useInterruptedReply } from './Reply';
import { rowContext, shortTime } from './rowWords';
import './hub.css';

/** The alert's reports, its decisions and its rule, loaded when one is opened. */
const AlertInPlace = lazy(() => import('../../../alerts/ui/AlertInPlace'));
const RECENT_ALERTS_MS = 7 * 86_400_000;
type Tab = 'all' | 'mail' | 'messages' | 'mentions' | 'alerts';
const INTERRUPT: Array<[keyof HubInterrupt, string]> = [['direct', 'Direct messages'], ['people', 'People I pick'], ['mail', 'All mail'], ['mentions', 'Mentions']];
const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
const inTab = (row: HubRow, tab: Tab) => tab === 'all' || (tab === 'mail' ? row.kind === 'mail' : tab === 'mentions' ? row.kind === 'mention' : tab === 'messages' && (row.kind === 'direct' || row.kind === 'message'));

/** One inbox for mail, messages and the person's own alerts (owner, 19 Dec 2026: "have that feed into the notification
 * service here"). Nothing here is sent or drafted until the person presses a button. */
export default function InboxPage({ active, onConnect }: { active: boolean; onConnect(): void }) {
  const { notice, recover } = useInterruptedReply();
  const hub = useHub(active), alerts = useAlertsSnapshot(), [tab, setTab] = useState<Tab>('all'), [answer, setAnswer] = useState<{ id: string; draft: boolean; owner?: string } | null>(null), [note, setNote] = useState(''), [shown, setShown] = useState(40);
  useEffect(() => { if (active && !alerts) void alertsApi.load().catch(() => undefined); }, [active, alerts]);
  const inbox = hub.inbox, rows = inbox?.rows || [], connected = (inbox?.states || []).filter(state => state.connected).map(state => HUB_APP_NAME[state.app]);
  // The same alerts as the sidebar's number: open, not read, and more than a line in the log. The number itself is the server's.
  // Read ones stay below, as read messages do, until the person accepts or removes them; a decision keeps its line with Undo.
  const [opened, setOpened] = useState<string | null>(null), [decided, setDecided] = useState<Record<string, string>>({});
  const standing = useMemo(() => (alerts?.alerts || []).filter(alert => alert.tier !== 'log' && (decided[alert.id] || (alert.state === 'open' && (!alert.seen || Date.now() - Date.parse(alert.updatedAt) < RECENT_ALERTS_MS)))), [alerts, decided]);
  const open = useMemo(() => standing.filter(alert => !alert.seen && !decided[alert.id]), [standing, decided]), newAlerts = Math.max(alerts?.unseen || 0, open.length);
  const openAlert = (alert: Alert) => { setOpened(current => current === alert.id ? null : alert.id); if (!alert.seen) void alertsApi.act(alert.id, 'seen').catch(() => undefined); };
  const undo = (alert: Alert) => { setNote(''); void alertsApi.act(alert.id, 'reopened').then(() => { setDecided(({ [alert.id]: _undone, ...rest }) => rest); setOpened(alert.id); }, error => setNote(error instanceof Error ? error.message : 'That could not be undone.')); };
  const items = useMemo(() => {
    const own = rows.filter(row => tab !== 'alerts' && inTab(row, tab)).map(row => ({ at: row.at, read: row.read, row, alert: null as Alert | null }));
    const raised = tab === 'all' || tab === 'alerts' ? standing.map(alert => ({ at: alert.updatedAt, read: alert.seen && alert.id !== opened && !decided[alert.id], row: null as HubRow | null, alert: alert as Alert | null })) : [];
    return [...own, ...raised].sort((left, right) => Number(left.read) - Number(right.read) || Date.parse(right.at) - Date.parse(left.at));
  }, [standing, opened, decided, rows, tab]);
  const total = hub.counts.total + newAlerts, first = items.find(item => item.row && !item.read && item.row.canReply);
  const save = (interrupt: Partial<HubInterrupt>) => { if (!inbox) return; setNote(''); void saveHubSettings({ ...inbox.settings, interrupt: { ...inbox.settings.interrupt, ...interrupt } }).catch(error => setNote(error instanceof Error ? error.message : 'The choice was not saved.')); };
  const tabs: Array<[Tab, string, number]> = [['all', 'Everything', 0], ['mail', 'Mail', hub.counts.mail], ['messages', 'Messages', hub.counts.messages], ['mentions', 'Mentions', hub.counts.mentions], ['alerts', 'Alerts', newAlerts]];
  const reply = (row: HubRow, draft: boolean) => { if (row.app === 'gmail' || (row.app === 'bluesky' && row.kind === 'mention')) openHubItem(row); else setAnswer({ id: row.id, draft, owner: row.owner }); };
  return <section className="ge-hub hub-scroll" aria-label="Inbox"><div className="ge-hub-page" data-wide="">
    <PictureHeader art="ripple" at="50% 40%" title={!inbox && !hub.error ? 'Your inbox' : total ? `${total} new for you` : 'Nothing new'} lead={connected.length ? `From ${list([...connected, 'your alerts'])}.` : 'Mail, messages and alerts come here together.'}
      aside={total > 0 && <button type="button" className="ge-btn ge-btn-small" onClick={() => void Promise.all([markHubRead({ all: true }), open.length ? alertsApi.seen('all') : null]).catch(error => setNote(error.message))}>Mark all read</button>} />
    {notice}
    {(hub.error || inbox?.problem || note) && <p className="hub-note" role="alert">{note || hub.error || inbox?.problem}</p>}
    <div className="hub-columns">
      <div>
    <div className="ge-tabs hub-tabs" role="tablist" aria-label="Inbox sections">{tabs.map(([id, label, count]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className="ge-tab" onClick={() => { setTab(id); setShown(40); setOpened(null); setDecided({}); }}>{label}{count ? ` ${count}` : ''}</button>)}</div>
        {items.length ? <ul className="ge-card hub-inbox" aria-label="New and recent">{items.slice(0, shown).map(({ row, alert, read }) => alert
          ? decided[alert.id] ? <li key={alert.id} className="hub-item hub-alert-decided" role="status"><p><b>{decided[alert.id]}</b> {alert.title}</p><button type="button" className="ge-btn ge-btn-small" onClick={() => undo(alert)}>Undo</button></li>
          : <li key={alert.id} className="hub-item" data-read={read || undefined} data-open={opened === alert.id || undefined}><span className="hub-person" aria-hidden="true"><span className="hub-alert-mark"><BellRing size={19} strokeWidth={1.6} /></span></span>
            <div><button type="button" className="hub-alert-open" aria-expanded={opened === alert.id} onClick={() => openAlert(alert)}><span className="hub-item-head"><b>Alert</b><em>{alertOrigin(alert)}</em><time dateTime={alert.updatedAt}>{shortTime(alert.updatedAt)}</time></span><strong>{alert.title}</strong></button>
              {opened === alert.id && alerts && <Suspense fallback={<p className="hub-wait ge-late" role="status">Opening the alert…</p>}><AlertInPlace alert={alert} snapshot={alerts} onDecided={word => { setOpened(null); setDecided(current => ({ ...current, [alert.id]: word })); }} /></Suspense>}</div></li>
          : row && <li key={row.id} className="hub-item" data-read={row.read || undefined}><PersonMark person={row.from} app={row.app} />
            <div><p className="hub-item-head"><button type="button" onClick={() => { void markHubRead({ ids: row.itemIds, app: row.app, owner: row.owner }).catch(() => undefined); openHubItem(row); }} aria-label={`${row.count > 1 ? row.place.name : row.from.name}, ${HUB_APP_NAME[row.app]}. Open it`}>{row.count > 1 ? row.place.name : row.from.name}</button>{rowContext(row) && <em>{rowContext(row)}</em>}<time dateTime={row.at}>{shortTime(row.at)}</time></p>
              {row.title && <strong>{row.title}</strong>}<p className="hub-item-text">{row.count > 1 ? `${row.from.name}: ${row.text}` : row.text}</p>
              {answer?.id === row.id && answer.owner === row.owner ? <Reply key={`${row.owner}:${row.id}`} recover={recover} app={row.app} place={row.place.id} connectionOwner={answer.owner} replyTo={row.app === 'discord' ? row.id.split(':').slice(2).join(':') : undefined} placeholder={`Answer ${row.from.name}…`} about={{ from: row.from.name, text: row.text, title: row.title }} autoFocus draftNow={answer.draft} onCancel={() => setAnswer(null)} onSent={() => { setAnswer(null); setNote(''); void markHubRead({ ids: row.itemIds, app: row.app, owner: row.owner }).catch(() => undefined); }} />
                : row.canReply && !row.read && <div className="hub-item-actions" data-first={first?.row === row || undefined}><button type="button" className={`ge-btn ge-btn-small${first?.row === row ? ' ge-btn-primary' : ''}`} onClick={() => reply(row, false)}>Reply</button>{row.app !== 'gmail' && row.kind !== 'mention' && <button type="button" className="ge-btn ge-btn-small" onClick={() => reply(row, true)}>Draft an answer</button>}<button type="button" className="ge-btn ge-btn-small" onClick={() => void markHubRead({ ids: row.itemIds, app: row.app, owner: row.owner }).catch(error => setNote(error.message))}>Done</button></div>}
            </div></li>)}</ul>
          : !inbox && !hub.error ? <p className="hub-wait ge-late" role="status">Opening your inbox…</p>
          : <div className="ge-card hub-empty">{connected.length ? <><strong>You have read everything</strong><p>New mail and messages show here as they arrive.</p></> : <><strong>Connect your first app</strong><p>Gmail, Discord, Telegram, Slack and Bluesky can bring their new messages here. Each one has a short list of steps.</p><button type="button" className="ge-btn ge-btn-primary" onClick={onConnect}>Choose an app</button></>}</div>}
        {items.length > shown && <button type="button" className="ge-btn hub-more" onClick={() => setShown(count => count + 40)}>Show more</button>}
      </div>
      {/* With the inbox: in a narrow window it stands below the list, which pushed it down when it came. */}
      {(inbox || hub.error) && <aside><SectionHead title="Interrupt me only for" /><div className="ge-card hub-interrupt">
        <div className="hub-chips" role="group" aria-label="Interrupt me only for">{INTERRUPT.map(([key, label]) => <button key={key} type="button" className="ge-tab" aria-pressed={inbox?.settings.interrupt[key] ?? false} disabled={!inbox} onClick={() => save({ [key]: !inbox?.settings.interrupt[key] })}>{label}</button>)}</div>
        <p>Everything else waits here, without a sound. The same list is behind the bell in the sidebar.</p>
        {inbox?.settings.interrupt.people && <PeoplePicker />}</div></aside>}
    </div>
  </div></section>;
}
