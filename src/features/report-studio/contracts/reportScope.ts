/** A read receipt belongs to this in-memory document projection. It is not
 * an independent draft, publish approval or a permission that can be copied. */
const studioDisplays = new WeakSet<object>();
export const STUDIO_DISPLAY_LIMIT='This saved report is available for reading in Report Studio. Editing, research and sharing require an independently authorized draft.';
export function markStudioDisplay<T extends object>(report:T):T { studioDisplays.add(report); return report; }
export function isStudioDisplay(report:unknown):boolean { return !!report&&typeof report==='object'&&studioDisplays.has(report); }
export function requireStudioDraft(report:unknown) { if(isStudioDisplay(report))throw Error(STUDIO_DISPLAY_LIMIT); }

// One classifier for saved reports, routed context and the smaller AI Assist
// wire format. A scene marker reserves this treatment. It never grants access.
export const isSituationCard = (code: string) => /godseye-situation-v\d+|\bsit-(?:card|picture|locator|checks)\b/i.test(code);

export function isMapReport(input: unknown): boolean {
  if (!input || typeof input !== 'object') return false;
  const report = input as Record<string, unknown>;
  return report.mapEvidence != null || report.mapPins != null ||
    (Array.isArray(report.mapArticles) && report.mapArticles.length > 0) ||
    (typeof report.answer === 'string' && isSituationCard(report.answer)) ||
    (Array.isArray(report.citations) && report.citations.some(item => item?.provider === 'memory' &&
      typeof item.title === 'string' && /^(Saved situation|World Map capture) · /.test(item.title)));
}

// Only the current document retains the exact source revisions. A research
// attachment, a different item and drafts sent later do not retain them.
export const MAP_CONTEXT_LIMIT = {
  chat: 'Chat follow-ups are unavailable because new answers cannot keep this map’s source permissions.',
  other: 'AI Assist cannot use a map report to edit another item. Its source permissions stay with this report.',
  email: 'Gmail drafts cannot recheck this map’s source permissions when you approve them.',
  agent: 'Agent drafts cannot recheck this map’s source permissions when you send them.',
};

export function hasGraphReport(input: unknown): boolean {
  if (!input || typeof input !== 'object') return false;
  const value = input as Record<string, unknown>;
  return 'graphConsumer' in value || 'graphTicket' in value || 'graphReferences' in value ||
    (typeof value.answer === 'string' && /godseye-graph-ref-v1/i.test(value.answer));
}
export const GRAPH_DISPLAY_LIMIT = 'This report contains a protected graph reference. Remove the graph to use research, AI Assist or export.';
export function requireIndependentContext(input: unknown, use: keyof typeof MAP_CONTEXT_LIMIT) {
  requireStudioDraft(input);
  if(input&&typeof input==='object'&&Array.isArray((input as Record<string,unknown>).flowParents)&&((input as {flowParents:unknown[]}).flowParents.length)>0)throw Error('This report has pinned workflow sources. Their permissions remain with this document; this transfer cannot keep them.');
  if (hasGraphReport(input)) throw Error(GRAPH_DISPLAY_LIMIT);
  if (isMapReport(input)) throw Error(MAP_CONTEXT_LIMIT[use]);
}

/** Also protect a restored or explicitly selected chat associated with an old
 * map report, without treating an unrelated new chat in the tab as a follow-up. */
export function requireIndependentChat(reports: readonly { conversationId?: string }[], id?: string) {
  if (id) for (const report of reports) if (report.conversationId === id) requireIndependentContext(report, 'chat');
}
