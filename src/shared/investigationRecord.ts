import { z } from 'zod';
import { investigationContextSchema, type InvestigationContext } from './investigationContext';
import type { SavedResearchConversation } from './researchConversations';
import type { InvestigationThesis } from './investigationThesis';

/** A named investigation: a canonical Unified Memory record that keeps a list of what the operator collected for it
 * (owner, 30 Nov 2026: "select and add certain stories, image lens searches, intel searches, data into an investigation
 * to keep it organized"). It refers; it does not copy: a record stays one record, a chat stays a chat, a story stays the
 * publisher's. Records also get a structural `has_pin` link, so the investigation and what it holds meet on the map. */
export const INVESTIGATION_SUBTYPE = 'investigation';
export const INVESTIGATION_CONTRACT = 'investigation/v1';
export const INVESTIGATION_ITEM_LIMIT = 400;
export const INVESTIGATION_STATUSES = ['open', 'paused', 'closed'] as const;
export type InvestigationStatus = typeof INVESTIGATION_STATUSES[number];

const text = (max: number) => z.string().trim().min(1).max(max);
const webUrl = z.string().url().max(4000).refine(value => { try { const url = new URL(value); return /^https?:$/.test(url.protocol) && !url.username && !url.password; } catch { return false; } }, 'Use a public web address.');
const base = {
  title: text(500), subtitle: z.string().trim().max(240).optional(), note: z.string().trim().max(2000).optional(),
  /** The feature it was added from, and when. */
  from: text(60), addedAt: z.string().datetime({ offset: true }).optional(),
  /** A small picture from the app's own picture routes or the publisher. */
  thumb: z.string().max(2000).refine(value => value.startsWith('/api/') || /^https:\/\//.test(value), 'Use an app picture or an https address.').optional(),
};
export const investigationItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('record'), ...base, objectId: text(180), recordType: z.string().max(40).optional() }).strict(),
  z.object({ kind: z.literal('story'), ...base, url: webUrl, publishedAt: z.string().max(40).optional(), objectId: text(180).optional() }).strict(),
  z.object({ kind: z.literal('chat'), ...base, conversationId: z.string().uuid() }).strict(),
  z.object({ kind: z.literal('picture'), ...base, objectId: text(180).optional(), originalId: text(180).optional(), url: webUrl.optional() }).strict()
    .refine(value => Boolean(value.objectId || value.originalId || value.url), 'A picture needs its record, its original or its address.'),
  z.object({ kind: z.literal('market'), ...base, symbol: z.string().regex(/^[A-Z0-9.\-^=]{1,24}$/), objectId: text(180).optional() }).strict(),
  z.object({ kind: z.literal('source'), ...base, context: investigationContextSchema }).strict(),
  z.object({ kind: z.literal('place'), ...base, lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), objectId: text(180).optional() }).strict(),
]);
export type InvestigationItem = z.infer<typeof investigationItemSchema>;
export type InvestigationItemKind = InvestigationItem['kind'];
export interface KeptInvestigationItem { key: string; item: InvestigationItem; addedAt: string; state?: 'available' | 'changed' | 'unavailable';
  /** A story kept by its address: the Unified Memory record of the same article, when Memory holds it (read, not stored). */
  recordId?: string }
/** The Unified Memory record an item opens: its own, or the article record found for a story's address. */
export const keptItemRecord = (kept: Pick<KeptInvestigationItem, 'item' | 'recordId'>): string | undefined => investigationItemObject(kept.item) || kept.recordId;
export interface InvestigationSummary { id: string; name: string; brief: string; status: InvestigationStatus; count: number; kinds: Partial<Record<InvestigationItemKind, number>>; updatedAt: string; revision: number;
  /** Views in the thesis (withdrawn ones left out), and the date of the latest. */
  views?: number; latestViewAt?: string }
export interface InvestigationDetail extends InvestigationSummary { items: KeptInvestigationItem[]; thesis?: InvestigationThesis; thesisUnreadable?: true }

const normalUrl = (value: string) => { try { const url = new URL(value); url.hash = ''; url.hostname = url.hostname.replace(/^www\./, ''); for (const name of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_)/i.test(name)) url.searchParams.delete(name); return url.toString().replace(/\/$/, ''); } catch { return value; } };
/** What makes two additions the same thing. */
export function investigationItemKey(item: InvestigationItem): string {
  switch (item.kind) {
    case 'record': return 'record:' + item.objectId;
    case 'story': return 'story:' + normalUrl(item.url);
    case 'chat': return 'chat:' + item.conversationId;
    case 'picture': return item.objectId ? 'record:' + item.objectId : item.originalId ? 'picture:' + item.originalId : 'picture:' + normalUrl(item.url!);
    case 'market': return 'market:' + item.symbol;
    case 'place': return item.objectId ? 'record:' + item.objectId : `place:${item.lat.toFixed(4)},${item.lng.toFixed(4)}`;
    case 'source': return 'source:' + JSON.stringify(item.context.kind === 'analytics' ? [item.context.sourceId, item.context.unitId || ''] : item.context.kind === 'artifact' ? item.context.artifactId : item.context.kind === 'market' ? [item.context.symbol, item.context.timeRange?.start || ''] : item.context);
  }
}
export const investigationItemObject = (item: InvestigationItem): string | undefined => 'objectId' in item ? item.objectId : item.kind === 'source' && item.context.kind === 'memory' ? item.context.objectId : undefined;
/** The same thing an older "pin" described, as an item. */
export function itemFromContext(context: InvestigationContext, from: string): InvestigationItem {
  const title = context.title.slice(0, 500);
  if (context.kind === 'article') return { kind: 'story', title, url: context.url, from, ...(context.timeRange ? { publishedAt: context.timeRange.start } : {}) };
  if (context.kind === 'memory') return { kind: 'record', title, objectId: context.objectId, from };
  if (context.kind === 'market' && !context.timeRange) return { kind: 'market', title, symbol: context.symbol, from };
  return { kind: 'source', title, context, from };
}
/** Groups for the organized view, in reading order. */
export const INVESTIGATION_GROUPS: ReadonlyArray<{ id: string; label: string; holds(item: InvestigationItem): boolean }> = [
  { id: 'stories', label: 'Stories', holds: item => item.kind === 'story' || (item.kind === 'record' && item.recordType === 'source') },
  { id: 'pictures', label: 'Pictures & Lens', holds: item => item.kind === 'picture' },
  { id: 'searches', label: 'Intel searches', holds: item => item.kind === 'chat' },
  { id: 'people', label: 'People & organizations', holds: item => item.kind === 'record' && ['person', 'organization'].includes(item.recordType || '') },
  { id: 'places', label: 'Places & map', holds: item => item.kind === 'place' || (item.kind === 'record' && item.recordType === 'place') },
  { id: 'market', label: 'Market', holds: item => item.kind === 'market' || (item.kind === 'record' && item.recordType === 'instrument') || (item.kind === 'source' && item.context.kind === 'market') },
  { id: 'work', label: 'Notes, reports & analysis', holds: item => item.kind === 'source' || (item.kind === 'record' && ['note', 'report', 'analysis', 'task'].includes(item.recordType || '')) },
  { id: 'records', label: 'Other records', holds: () => true },
];
export function groupInvestigationItems(items: readonly KeptInvestigationItem[]) {
  const left = [...items];
  return INVESTIGATION_GROUPS.flatMap(group => {
    const members = left.filter(kept => group.holds(kept.item));
    for (const member of members) left.splice(left.indexOf(member), 1);
    return members.length ? [{ id: group.id, label: group.label, items: members }] : [];
  });
}
/** Where an item opens. Opening starts no model run. */
export function investigationItemLaunch(item: InvestigationItem): { type: string; title: string; data: Record<string, unknown> } {
  switch (item.kind) {
    case 'story': return { type: 'reader', title: 'Article Reader', data: { title: item.title, link: item.url, ...(item.publishedAt ? { pubDate: item.publishedAt } : {}) } };
    case 'chat': return { type: 'intel-search', title: 'Intel Search', data: { conversationId: item.conversationId } };
    case 'picture': return item.originalId || item.url ? { type: 'lens', title: 'Lens', data: { title: item.title, ...(item.originalId ? { originalId: item.originalId } : { imageUrl: item.url }), ...(item.objectId ? { recordId: item.objectId } : {}) } } : { type: 'files', title: 'Unified Files', data: { objectId: item.objectId } };
    case 'market': return { type: 'alco', title: 'Stock Desk', data: { symbol: item.symbol } };
    case 'place': return { type: 'world-map', title: 'World Map', data: { focus: { lat: item.lat, lng: item.lng, title: item.title } } };
    case 'source': return item.context.kind === 'analytics' ? { type: 'analytics', title: 'Analytics', data: { sourceId: item.context.sourceId, unitId: item.context.unitId, expectedSourceRevision: item.context.sourceRevision } }
      : item.context.kind === 'artifact' ? { type: 'analytics', title: 'Analytics', data: { artifactContext: item.context } }
      : item.context.kind === 'market' ? { type: 'alco', title: 'Stock Desk', data: { investigationContext: item.context } }
      : { type: 'files', title: 'Unified Files', data: item.context.kind === 'memory' ? { objectId: item.context.objectId } : {} };
    case 'record': return { type: 'files', title: 'Unified Files', data: { objectId: item.objectId } };
  }
}
export const investigationCreateSchema = z.object({ name: text(120), brief: z.string().trim().max(4000).optional(), items: z.array(investigationItemSchema).max(60).optional() }).strict();
export const investigationPatchSchema = z.object({ name: text(120).optional(), brief: z.string().trim().max(4000).optional(), status: z.enum(INVESTIGATION_STATUSES).optional() }).strict();
export const investigationAddSchema = z.object({ items: z.array(investigationItemSchema).min(1).max(60) }).strict();
export const investigationItemPatchSchema = z.object({ key: text(600), note: z.string().trim().max(2000) }).strict();

/** A collected investigation as a scope: its subjects (at most eight) and its stories' addresses. The Feed, the map and the
 * timeline then show what matches them, as they do for an Intel Search chat's scope. */
export const INVESTIGATION_SCOPE_PREFIX = 'inv:';
export function investigationScopeChat(detail: InvestigationDetail): SavedResearchConversation {
  const kinds: Record<string, 'entity' | 'event' | 'location'> = { person: 'entity', organization: 'entity', topic: 'entity', instrument: 'entity', event: 'event', place: 'location' };
  const live = detail.items.filter(kept => kept.state !== 'unavailable').map(kept => kept.item);
  const entities = live.flatMap(item => item.kind === 'record' && kinds[item.recordType || ''] ? [{ objectId: item.objectId, label: item.title, kind: kinds[item.recordType!] }] : []).slice(0, 8);
  const annotations = live.flatMap(item => item.kind === 'story' ? [{ kind: 'article' as const, title: item.title, url: item.url }] : []).slice(0, 80)
    .map((context, index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, kind: 'note' as const, text: context.title, context, evidence: [] }));
  return { id: INVESTIGATION_SCOPE_PREFIX + detail.id, projectId: '', title: detail.name, summary: '', updatedAt: detail.updatedAt, turns: [],
    investigation: { version: 'intel-investigation/v1', revision: detail.revision, focus: { terms: [], ...(entities.length ? { entities } : {}) }, annotations } };
}
