import type { HubRow } from '../../shared/hub';

/** The short time of a row: minutes, hours, then its date. */
export function shortTime(iso: string, now = Date.now()) {
  const at = Date.parse(iso), minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (!Number.isFinite(at)) return '';
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h`;
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
/** Where a message came from, in the words of the approved drawing. */
export function rowContext(row: HubRow): string {
  if (row.rule) return `your rule: ${row.rule}`;
  if (row.count > 1) return `${row.count} messages`;
  if (row.kind === 'direct') return row.app === 'bluesky' ? 'to you' : row.app === 'slack' ? 'to your app' : 'to your bot';
  if (row.app === 'bluesky') return row.place.name.toLowerCase();
  if (row.kind === 'mail') return row.newsletter ? 'newsletter' : '';
  return row.kind === 'mention' ? `named you in ${row.place.name}` : `in ${row.place.name}`;
}
/** What a small list shows of a message: its title, the whole text when it is short, or its first whole sentence. */
export function rowLine(row: HubRow): string {
  if (row.title) return row.title;
  const text = row.text.replace(/\s+/g, ' ').trim();
  return text.length <= 140 ? text : text.match(/^.+?[.!?](?=\s)/)?.[0] || text;
}
