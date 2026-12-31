import React, { useMemo } from 'react';
import { useReportEmpty } from '../../../platform/widgets/widgetRead';
import { useWidgetInView } from '../../../platform/widgets/inView';
import { WidgetHead, WidgetProblem, WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import { HUB_APP_NAME, type HubApp } from '../shared/hub';
import { markHubRead, openExternalApps, openHubItem, readHub, useHub } from '../runtime/hub';
import { rowContext, rowLine, shortTime } from '../ui/hub/rowWords';

/** The newest mail and messages of the app's own inbox: the same rows that the Inbox page and the bell show (22 Dec 2026;
 * before, these widgets waited for a list that no connection filled). No mailbox and no account is read from here. A press
 * opens that exact mail or chat and marks it as read, as in the inbox. `app` keeps one app's rows. */
export function InboxRows({ app, title, label, openLabel, shown, onEmpty }: { app?: HubApp; title: string; label: string; openLabel: string; shown: number; onEmpty?(empty: boolean): void }) {
  const { inbox, states, error } = useHub(useWidgetInView());
  const rows = useMemo(() => (inbox?.rows || []).filter(row => !app || row.app === app), [inbox, app]);
  const lost = (states || []).filter(state => (!app || state.app === app) && state.status === 'problem' && !state.trying && state.problem);
  const connected = (states || []).some(state => (!app || state.app === app) && state.connected);
  useReportEmpty(inbox ? !rows.length && !lost.length : null, onEmpty);
  return <section className="cw-card cw-activity" aria-label={label}>
    <WidgetHead title={title} onOpen={() => openExternalApps({ tab: app || 'inbox' })} openLabel={openLabel} />
    {!inbox && (error ? <WidgetProblem onRetry={() => void readHub()}>{error}</WidgetProblem> : <WidgetWaiting label={`Reading ${title}`} rows={3} height={56} />)}
    {lost.map(state => <p key={state.app} className="cw-quiet cw-lost" role="status">{state.problem} <button type="button" className="cw-inline" onClick={() => openExternalApps({ tab: 'connections', connect: state.app })}>Connect {HUB_APP_NAME[state.app]} again</button></p>)}
    {rows.length > 0 && <div className="cw-rows">{rows.slice(0, shown).map(row => <button type="button" key={row.id} data-read={row.read || undefined} onClick={() => { void markHubRead({ ids: row.itemIds, app: row.app, owner: row.owner }).catch(() => undefined); openHubItem(row); }}>
      <strong>{rowLine(row)}</strong>
      <span>{[row.count > 1 ? row.place.name : row.from.name, app ? '' : HUB_APP_NAME[row.app], rowContext(row), shortTime(row.at)].filter(Boolean).join(', ')}</span>
    </button>)}</div>}
    {inbox && !rows.length && !lost.length && <p className="cw-quiet">{connected ? 'Nothing new.' : 'No app is connected.'} {!connected && <button type="button" className="cw-inline" onClick={() => openExternalApps({ tab: 'connections', connect: app })}>{app ? `Connect ${HUB_APP_NAME[app]}` : 'Connect an app'}</button>}</p>}
  </section>;
}
