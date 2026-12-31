import { HUB_APP_NAME } from '../../shared/hub';
import { markHubRead, openExternalApps, openHubItem, useHub } from '../../runtime/hub';
import { AppMark } from './marks';
import { rowLine, shortTime } from './rowWords';

/** The inbox behind the bell (the approved drawing: "The same list is behind the bell in the sidebar"): the newest unread
 * mail and messages, each one press from its place. Read from this app's own store; no account is asked. */
export default function BellInbox({ onClose }: { onClose(): void }) {
  const { inbox, counts } = useHub(), rows = (inbox?.rows || []).filter(row => !row.read).slice(0, 4);
  if (!rows.length) return null;
  return <section className="bell-inbox" aria-label="Mail and messages"><header><h3>Mail and messages</h3><button type="button" onClick={() => { openExternalApps({ tab: 'inbox' }); onClose(); }}>Open all {counts.total}</button></header>
    <ul>{rows.map(row => <li key={row.id}><button type="button" onClick={() => { void markHubRead({ ids: row.itemIds, app: row.app, owner: row.owner }).catch(() => undefined); openHubItem(row); onClose(); }} aria-label={`${row.from.name} on ${HUB_APP_NAME[row.app]}. Open it`}>
      <span aria-hidden="true"><AppMark app={row.app} /></span><span><b>{row.count > 1 ? row.place.name : row.from.name}</b><time dateTime={row.at}>{shortTime(row.at)}</time><em>{rowLine(row)}</em></span></button></li>)}</ul></section>;
}
