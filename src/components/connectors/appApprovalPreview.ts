/** Readable review of a God's Eye connector proposal (news program pass 4, 5 Dec 2026): an alert rule, decisions on
 * alerts, a Report Studio draft or a World Map picture request an outside agent sent. Each preview is read strictly, field by field, from the
 * approval's exact preview; anything unexpected returns null, and the inbox then refuses approval rather than ask the
 * operator to approve what it cannot show. The preview carries the whole action (a draft's full text included). */
export type AppApprovalPreview = {
  heading: string;
  rows: Array<{ label: string; value: string }>;
  lists: Array<{ label: string; items: string[] }>;
  body?: { label: string; text: string };
  note: string;
};

const record = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const strings = (value: unknown): string[] | null => Array.isArray(value) && value.every(item => typeof item === 'string') ? value as string[] : null;
const text = (value: unknown): string | null => typeof value === 'string' ? value : null;

export const APP_APPROVAL_OPERATIONS = ['godseye.alerts.propose', 'godseye.alerts.decide', 'godseye.reports.draft', 'godseye.maps.request', 'godseye.messages.send'] as const;

const DECISION_LABEL: Record<string, string> = { handled: 'Mark handled', dismissed: 'Dismiss', snoozed: 'Snooze', reopened: 'Reopen', important: 'Mark important', 'not-important': 'Mark not important' };
const TIER_LABEL: Record<string, string> = { interrupt: 'Interrupt', digest: 'Digest', log: 'Log' };
const when = (iso: string) => { const time = Date.parse(iso); return Number.isFinite(time) ? new Date(time).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null; };

export function readAppApprovalPreview(operationId: string, preview: unknown): AppApprovalPreview | null {
  const action = record(record(preview)?.action);
  if (!action) return null;
  if (operationId === 'godseye.alerts.propose' && action.kind === 'news-alert') {
    const name = text(action.name), keywords = strings(action.keywords), topics = strings(action.topics), publishers = strings(action.publishers),
      match = text(action.match), instructions = text(action.instructions), handOffTo = text(action.handOffTo);
    if (!name || !keywords || !topics || !publishers || (match !== 'any' && match !== 'all') || instructions === null || !handOffTo) return null;
    return { heading: 'Alert rule proposal', rows: [{ label: 'Alert name', value: name }, { label: 'Matches', value: match === 'all' ? 'Articles that match every term' : 'Articles that match any term' }, { label: 'Hands matches to', value: handOffTo }],
      lists: [{ label: 'Keywords', items: keywords }, { label: 'Topics', items: topics }, { label: 'Publishers', items: publishers }].filter(list => list.items.length),
      ...(instructions ? { body: { label: 'Instructions for each match', text: instructions } } : {}),
      note: 'Approving creates this rule in Alerts. It notifies like your own rules and sends nowhere until you add a target. You can edit or delete it there later.' };
  }
  if (operationId === 'godseye.alerts.decide' && action.kind === 'alert-decisions') {
    const recordedAs = text(action.recordedAs), decisions = Array.isArray(action.decisions) ? action.decisions.map(record) : null;
    if (!recordedAs || !decisions?.length || decisions.length > 20) return null;
    const items: string[] = [];
    for (const decision of decisions) {
      const title = text(decision?.title), ruleName = text(decision?.ruleName), tier = text(decision?.tier), kind = text(decision?.action), note = text(decision?.note), until = decision?.until;
      if (!decision || !title || ruleName === null || !tier || !TIER_LABEL[tier] || !kind || !DECISION_LABEL[kind] || note === null || (until !== null && typeof until !== 'string')) return null;
      const snoozeUntil = kind === 'snoozed' ? (typeof until === 'string' ? when(until) : null) : '';
      if (snoozeUntil === null) return null;
      items.push(`${DECISION_LABEL[kind]}${snoozeUntil ? ` until ${snoozeUntil}` : ''}: ${title} (${TIER_LABEL[tier]}${ruleName ? `, ${ruleName}` : ''})${note ? `. Reason: ${note}` : ''}`);
    }
    return { heading: decisions.length === 1 ? 'Decision on an alert' : `Decisions on ${decisions.length} alerts`, rows: [{ label: 'Recorded as', value: recordedAs }],
      lists: [{ label: 'Decisions', items }],
      note: 'Approving applies every decision listed. Each one is kept in the alert\'s history, and you can reopen an alert in Alerts at any time.' };
  }
  if (operationId === 'godseye.reports.draft' && action.kind === 'report-draft') {
    const title = text(action.title), question = text(action.question), body = text(action.body), sources = strings(action.sources), destination = text(action.destination);
    if (!title || question === null || !body || !sources || !destination) return null;
    return { heading: 'Report Studio draft', rows: [{ label: 'Title', value: title }, ...(question ? [{ label: 'Question', value: question }] : []), { label: 'Saved to', value: destination }],
      lists: [{ label: sources.length ? 'Cited records' : 'Cited records: none', items: sources }],
      body: { label: 'Draft text', text: body },
      note: 'Approving saves this draft as written. It is not published, and it is marked as drafted by an outside agent.' };
  }
  if (operationId === 'godseye.maps.request' && action.kind === 'map-picture') {
    const label = text(action.label), place = text(action.place), rangeKm = action.rangeKm, reason = text(action.reason), next = text(action.next);
    if (!label || !place || typeof rangeKm !== 'number' || !Number.isFinite(rangeKm) || reason === null || !next) return null;
    return { heading: 'World Map picture request', rows: [{ label: 'Place', value: label }, { label: 'Coordinates', value: place }, { label: 'Camera distance', value: `${rangeKm.toLocaleString('en-US')} km` }, ...(reason ? [{ label: 'Reason', value: reason }] : [])],
      lists: [], note: next };
  }
  if (operationId === 'godseye.messages.send' && action.kind === 'hub-message') {
    const app = text(action.app), place = text(action.place), group = text(action.group), body = text(action.text);
    if (!app || !place || group === null || !body) return null;
    return { heading: `Message on ${app}`, rows: [{ label: 'Where', value: group ? `${place} in ${group}` : place }, { label: 'Sent as', value: 'Your bot' }], lists: [],
      body: { label: 'Message', text: body }, note: 'Approving sends this message as written. People there can read it at once.' };
  }
  return null;
}
