import {withHttpRequestLifetime} from '../../../server/httpRequestLifetime';
import { createHash, randomUUID } from 'node:crypto';
import type { Express, RequestHandler, Response } from 'express';
import type Database from 'better-sqlite3';
import { librarySubtypeSql } from '../../../platform/memory/server/catalog/librarySubtypeSql';
import { readStoryRecords } from '../../../platform/memory/server/articleLinks';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import {
  INVESTIGATION_CONTRACT, INVESTIGATION_ITEM_LIMIT, INVESTIGATION_STATUSES, INVESTIGATION_SUBTYPE, investigationAddSchema, investigationCreateSchema, investigationItemKey,
  investigationItemObject, investigationItemPatchSchema, investigationItemSchema, investigationPatchSchema,
  type InvestigationDetail, type InvestigationItem, type InvestigationStatus, type InvestigationSummary, type KeptInvestigationItem,
} from '../../../shared/investigationRecord';
import { emptyThesis, investigationThesisSchema, THESIS_LIMITS, THESIS_RECORD_HEADING, thesisLeaks, thesisRecordText, thesisViewInputSchema, type InvestigationThesis, type ThesisView } from '../../../shared/investigationThesis';
import type { WorldMemoryObject } from '../../../types/worldMemory';
import { THESIS_SAMPLES } from '../shared/thesisSamples';
import { newerMarketValues, readThesisSeries, seriesId, type SeriesReaders } from './thesisSeries';

type Store = Pick<IntelRuntimeStore, 'upsertWorldMemoryObject' | 'getWorldMemoryObject' | 'deleteWorldMemoryObject' | 'upsertWorldMemoryRelation' | 'deleteWorldMemoryRelation' | 'inWorldMemoryTransaction'>;
const refuse = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
const isInvestigation = (record: Pick<WorldMemoryObject, 'subtype' | 'metadata'>) => record.subtype === INVESTIGATION_SUBTYPE && record.metadata?.contract === INVESTIGATION_CONTRACT;
const relationId = (investigationId: string, objectId: string) => 'wmrel_inv_' + createHash('sha256').update(investigationId + '\n' + objectId).digest('hex').slice(0, 32);

function keptItems(metadata: Record<string, unknown>): KeptInvestigationItem[] {
  return (Array.isArray(metadata.items) ? metadata.items : []).flatMap((value: any) => {
    const item = investigationItemSchema.safeParse(value?.item);
    return item.success && typeof value.addedAt === 'string' ? [{ key: investigationItemKey(item.data), item: item.data, addedAt: value.addedAt }] : [];
  });
}
/** The record's description is the operator's brief, then a bounded summary of the current thesis view (gap 8, 18 Dec
 * 2026), so search finds the thesis and research reads it. `briefChars` says where the brief ends; the thesis itself stays
 * in the metadata as before. */
function described(brief: string, metadata: Record<string, unknown>) {
  const thesis = investigationThesisSchema.safeParse(metadata.thesis), summary = thesis.success ? thesisRecordText(thesis.data) : '';
  return { description: [brief, summary].filter(Boolean).join('\n\n'), metadata: { ...metadata, briefChars: brief.length } };
}
/** The operator's brief from the record. A record written before the thesis summary, or whose description was changed
 * elsewhere, reads as before: the text up to a thesis summary, if it has one. */
export function investigationBrief(description: string, metadata: Record<string, unknown>) {
  const chars = metadata.briefChars;
  if (typeof chars === 'number' && Number.isSafeInteger(chars) && chars >= 0 && chars <= description.length) {
    const rest = description.slice(chars);
    if (!rest || rest.startsWith((chars ? '\n\n' : '') + THESIS_RECORD_HEADING)) return description.slice(0, chars);
  }
  const at = description.startsWith(THESIS_RECORD_HEADING) ? 0 : description.indexOf('\n\n' + THESIS_RECORD_HEADING);
  return at < 0 ? description : description.slice(0, at);
}
function summarize(id: string, name: string, description: string, metadata: Record<string, unknown>, updatedAt: string, revision: number, items = keptItems(metadata)): InvestigationSummary {
  const brief = investigationBrief(description, metadata);
  const kinds: InvestigationSummary['kinds'] = {};
  for (const { item } of items) kinds[item.kind] = (kinds[item.kind] || 0) + 1;
  const views = investigationThesisSchema.safeParse(metadata.thesis), live = views.success ? views.data.views.filter(view => !view.withdrawnAt) : [];
  return { id, name, brief, status: INVESTIGATION_STATUSES.includes(metadata.status as InvestigationStatus) ? metadata.status as InvestigationStatus : 'open', count: items.length, kinds, updatedAt, revision,
    ...(live.length ? { views: live.length, latestViewAt: live.reduce((latest, view) => view.asOf > latest ? view.asOf : latest, live[0].asOf) } : {}) };
}
/** The saved thesis. A thesis that no longer reads is never overwritten: writes stop and say so. */
function savedThesis(metadata: Record<string, unknown>): { thesis?: InvestigationThesis; unreadable?: true } {
  if (metadata.thesis === undefined) return {};
  const parsed = investigationThesisSchema.safeParse(metadata.thesis);
  return parsed.success ? { thesis: parsed.data } : { unreadable: true };
}
const THESIS_BYTES = 600_000;

/** Investigations over the canonical store: one record each, revised in place, with a structural link per record kept. No
 * second store: backup, recovery, withdrawal and the map read them like any other record. */
export class InvestigationRecords {
  constructor(private readonly store: Store, private readonly db: Database.Database, private readonly now: () => string = () => new Date().toISOString(),
    /** Stock Desk's price read and Analytics' retained tables, for data series (benchmark gap 8). */
    private readonly readers: SeriesReaders = {}) {}

  list(): InvestigationSummary[] {
    const rows = this.db.prepare(`SELECT id, display_label AS name, description, metadata_json AS metadata, updated_at AS updatedAt, revision FROM intel_world_memory_objects INDEXED BY idx_memory_library_subtype
      WHERE ${librarySubtypeSql()}=? AND kind='task' AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 300`).all(INVESTIGATION_SUBTYPE) as Array<{ id: string; name: string; description: string; metadata: string; updatedAt: string; revision: number }>;
    return rows.flatMap(row => {
      const metadata = JSON.parse(row.metadata || '{}') as Record<string, unknown>;
      return metadata.contract === INVESTIGATION_CONTRACT ? [summarize(row.id, row.name, row.description || '', metadata, row.updatedAt, row.revision)] : [];
    });
  }
  private record(id: string) {
    const record = this.store.getWorldMemoryObject(id);
    if (!record || !isInvestigation(record)) throw refuse(404, 'This investigation is no longer in Unified Memory.');
    return record;
  }
  read(id: string): InvestigationDetail {
    const record = this.record(id), items = keptItems(record.metadata), ids = [...new Set(items.map(({ item }) => investigationItemObject(item)).filter((value): value is string => Boolean(value)))], live = new Map<string, boolean>();
    for (let at = 0; at < ids.length; at += 200) {
      const slice = ids.slice(at, at + 200);
      for (const row of this.db.prepare(`SELECT id, deleted_at IS NULL AND COALESCE(quarantine_status,'clear')='clear' AND review_status<>'rejected' AS live FROM intel_world_memory_objects WHERE id IN (${slice.map(() => '?').join(',')})`).all(...slice) as Array<{ id: string; live: number }>) live.set(row.id, Boolean(row.live));
    }
    const { thesis, unreadable } = savedThesis(record.metadata), stories = this.storyRecords(items.map(({ item }) => item));
    return { ...summarize(record.id, record.displayLabel, record.description || '', record.metadata, record.updatedAt, record.revision ?? 0, items),
      ...(thesis ? { thesis } : {}), ...(unreadable ? { thesisUnreadable: true } : {}),
      items: items.map(kept => { const objectId = investigationItemObject(kept.item), recordId = kept.item.kind === 'story' ? stories.get(kept.item.url) : undefined;
        return objectId && live.get(objectId) !== true ? { ...kept, state: 'unavailable' as const } : recordId ? { ...kept, recordId } : kept; }) };
  }
  create(input: unknown): InvestigationDetail {
    const { name, brief, items } = investigationCreateSchema.parse(input), id = 'wmobj_investigation_' + randomUUID();
    const record = this.store.inWorldMemoryTransaction(() => this.store.upsertWorldMemoryObject({
      id, canonicalKey: 'investigation:' + id, kind: 'task', subtype: INVESTIGATION_SUBTYPE, displayLabel: name, reviewStatus: 'reviewed', sensitivity: 'internal', confidence: 1,
      ...described(brief || '', { contract: INVESTIGATION_CONTRACT, objectType: INVESTIGATION_SUBTYPE, sourceApp: 'investigations', originClass: 'operator', status: 'open', items: [], createdAt: this.now() }),
    } as never));
    return items?.length ? this.add(record.id, { items }) : this.read(record.id);
  }
  /** Every write goes through here, so the description always follows the brief and the current thesis view. */
  private save(record: WorldMemoryObject, patch: { name?: string; brief?: string; metadata?: Record<string, unknown> }) {
    const brief = patch.brief ?? investigationBrief(record.description || '', record.metadata);
    // Items are a list the investigation owns: removing the last one must store the empty list.
    return this.store.upsertWorldMemoryObject({ ...record, displayLabel: patch.name ?? record.displayLabel, ...described(brief, { ...record.metadata, ...(patch.metadata || {}) }) }, undefined, { replaceEmptyLists: ['items'] });
  }
  update(id: string, input: unknown) {
    const patch = investigationPatchSchema.parse(input);
    this.save(this.record(id), { ...(patch.name ? { name: patch.name } : {}), ...(patch.brief !== undefined ? { brief: patch.brief } : {}), ...(patch.status ? { metadata: { status: patch.status } } : {}) });
    return this.read(id);
  }
  add(id: string, input: unknown): InvestigationDetail {
    const { items } = investigationAddSchema.parse(input);
    this.store.inWorldMemoryTransaction(() => {
      const record = this.record(id), kept = keptItems(record.metadata), known = new Set(kept.map(item => item.key)), addedAt = this.now(), added: KeptInvestigationItem[] = [];
      for (const value of items) {
        const item = { ...value, addedAt } as InvestigationItem, key = investigationItemKey(item);
        if (known.has(key)) continue;
        known.add(key); added.push({ key, item, addedAt });
      }
      if (!added.length) return;
      if (kept.length + added.length > INVESTIGATION_ITEM_LIMIT) throw refuse(413, `An investigation holds ${INVESTIGATION_ITEM_LIMIT} items. Start another one, or remove some first.`);
      this.save(record, { metadata: { items: [...added, ...kept].map(({ item, addedAt }) => ({ item, addedAt })) } });
      for (const { item } of added) this.link(record.id, record.displayLabel, item);
    });
    return this.read(id);
  }
  /** The record and the investigation meet on the map. An item whose record is not live keeps its place in the list. */
  /** Stories are kept by their address; Memory's record of the same article is found when it exists. */
  private storyRecords(items: readonly InvestigationItem[]) {
    return readStoryRecords(this.db, items.flatMap(item => item.kind === 'story' && item.url ? [item.url] : []));
  }
  private itemRecord(item: InvestigationItem) {
    return investigationItemObject(item) || (item.kind === 'story' && item.url ? this.storyRecords([item]).get(item.url) : undefined);
  }
  private link(investigationId: string, name: string, item: InvestigationItem) {
    const objectId = this.itemRecord(item);
    if (!objectId || objectId === investigationId || !this.store.getWorldMemoryObject(objectId)) return;
    this.store.upsertWorldMemoryRelation({ id: relationId(investigationId, objectId), sourceObjectId: investigationId, targetObjectId: objectId, relationType: 'has_pin', label: 'collected for', description: `Collected for ${name}`, status: 'accepted', epistemicStatus: 'observed', confidence: 1, metadata: { sourceApp: 'investigations', originClass: 'operator' } } as never);
  }
  remove(id: string, keys: readonly string[]) {
    this.store.inWorldMemoryTransaction(() => {
      const record = this.record(id), drop = new Set(keys), kept = keptItems(record.metadata), gone = kept.filter(item => drop.has(item.key));
      if (!gone.length) return;
      const stay = kept.filter(item => !drop.has(item.key)), stories = this.storyRecords(kept.map(({ item }) => item));
      const recordOf = (item: InvestigationItem) => investigationItemObject(item) || (item.kind === 'story' ? stories.get(item.url) : undefined);
      const still = new Set(stay.map(({ item }) => recordOf(item)));
      this.save(record, { metadata: { items: stay.map(({ item, addedAt }) => ({ item, addedAt })) } });
      for (const { item } of gone) { const objectId = recordOf(item); if (objectId && !still.has(objectId)) try { this.store.deleteWorldMemoryRelation(relationId(id, objectId), 'removed_from_investigation'); } catch { /* it was never linked */ } }
    });
    return this.read(id);
  }
  note(id: string, input: unknown) {
    const { key, note } = investigationItemPatchSchema.parse(input), record = this.record(id), kept = keptItems(record.metadata);
    if (!kept.some(item => item.key === key)) throw refuse(404, 'That item is no longer in this investigation.');
    this.save(record, { metadata: { items: kept.map(({ item, addedAt, key: own }) => ({ item: own === key ? { ...item, note: note || undefined } : item, addedAt })) } });
    return this.read(id);
  }
  /** Adds a dated view to the thesis. A view may cite only collected sources that were public by its date, and its
   * calculations only the values known by then; anything else is refused before it is saved. */
  addView(id: string, input: unknown, author: ThesisView['author'] = 'operator'): InvestigationDetail {
    const value = thesisViewInputSchema.parse(input);
    if (Date.parse(value.asOf) > Date.parse(this.now()) + 60_000) throw refuse(400, 'A view cannot be dated in the future.');
    this.store.inWorldMemoryTransaction(() => {
      const record = this.record(id), { thesis = emptyThesis(), unreadable } = savedThesis(record.metadata);
      if (unreadable) throw refuse(409, 'The saved thesis could not be read, so nothing was changed. Its record is kept as it is.');
      if (thesis.views.length >= THESIS_LIMITS.views) throw refuse(413, `A thesis keeps ${THESIS_LIMITS.views} views. Start another investigation for a new line of work.`);
      const leaks = thesisLeaks(value, keptItems(record.metadata), thesis.measures);
      if (leaks.length) throw refuse(400, leaks[0].text + (leaks.length > 1 ? ` ${leaks.length - 1} more claim${leaks.length === 2 ? '' : 's'} have the same problem.` : ''));
      const next: InvestigationThesis = { ...thesis, views: [...thesis.views, { id: randomUUID(), recordedAt: this.now(), author, ...value }] };
      if (JSON.stringify(next).length > THESIS_BYTES) throw refuse(413, 'This thesis is at its size limit. Start another investigation for a new line of work.');
      this.save(record, { metadata: { thesis: investigationThesisSchema.parse(next) } });
    });
    return this.read(id);
  }
  /** Adds a data series from Stock Desk's price history or an Analytics table. The read happens before the write; a series
   * is added once and never replaced, so a view already written keeps computing from the values it read. */
  async addSeries(id: string, input: unknown, signal?:AbortSignal): Promise<InvestigationDetail> {
    this.writableThesis(this.record(id));
    const measure = await readThesisSeries(input, this.readers, new Date(this.now()), signal);
    signal?.throwIfAborted();
    this.store.inWorldMemoryTransaction(() => {
      const record = this.record(id), thesis = this.writableThesis(record), ref = measure.source.ref;
      if (thesis.measures.length >= THESIS_LIMITS.measures) throw refuse(413, `A thesis keeps ${THESIS_LIMITS.measures} data series. Start another investigation for more.`);
      const same = thesis.measures.find(item => item.source.ref && ref && (ref.kind === 'market' ? item.source.ref.kind === 'market' && item.source.ref.symbol === ref.symbol
        : item.source.ref.kind === 'analytics' && item.source.ref.sourceRevision === ref.sourceRevision && item.source.ref.dateColumn === ref.dateColumn && item.source.ref.valueColumn === ref.valueColumn));
      if (same) throw refuse(409, ref?.kind === 'market' ? `“${same.label}” already reads ${ref.symbol}. Use Add newer values on it.` : `These columns are already the series “${same.label}”.`);
      this.saveThesis(record, { ...thesis, measures: [...thesis.measures, { id: seriesId(measure.label, new Set(thesis.measures.map(item => item.id))), ...measure }] });
    });
    return this.read(id);
  }
  /** Adds a price series' values after its last kept date. Kept values never change, except a last value that was read while its market was open. */
  async refreshSeries(id: string, seriesKey: string, signal?:AbortSignal): Promise<InvestigationDetail> {
    const current = this.writableThesis(this.record(id)).measures.find(item => item.id === seriesKey);
    if (!current) throw refuse(404, 'That data series is not in this thesis.');
    const { added, corrected, source } = await newerMarketValues(current, this.readers, new Date(this.now()), signal);
    signal?.throwIfAborted();
    if (!added.length && !corrected) return this.read(id);
    this.store.inWorldMemoryTransaction(() => {
      const record = this.record(id), thesis = this.writableThesis(record), measure = thesis.measures.find(item => item.id === seriesKey);
      if (!measure) throw refuse(404, 'That data series is not in this thesis.');
      if (JSON.stringify(measure) !== JSON.stringify(current)) throw refuse(409, 'This series changed during refresh. Reopen it to see the current values.');
      const last = measure.points.at(-1)![0];
      this.saveThesis(record, { ...thesis, measures: thesis.measures.map(item => item.id === seriesKey ? { ...item, source, points: [...(corrected && corrected[0] === last ? [...item.points.slice(0, -1), corrected] : item.points), ...added.filter(([day]) => day > last)] } : item) });
    });
    return this.read(id);
  }
  private writableThesis(record: WorldMemoryObject): InvestigationThesis {
    const { thesis = emptyThesis(), unreadable } = savedThesis(record.metadata);
    if (unreadable) throw refuse(409, 'The saved thesis could not be read, so nothing was changed. Its record is kept as it is.');
    return thesis;
  }
  private saveThesis(record: WorldMemoryObject, next: InvestigationThesis) {
    if (JSON.stringify(next).length > THESIS_BYTES) throw refuse(413, 'This thesis is at its size limit. Start another investigation for a new line of work.');
    this.save(record, { metadata: { thesis: investigationThesisSchema.parse(next) } });
  }
  /** A mistaken view is withdrawn, not erased: the history keeps it, marked. */
  withdrawView(id: string, viewId: string): InvestigationDetail {
    this.store.inWorldMemoryTransaction(() => {
      const record = this.record(id), { thesis, unreadable } = savedThesis(record.metadata);
      if (unreadable) throw refuse(409, 'The saved thesis could not be read, so nothing was changed.');
      if (!thesis?.views.some(view => view.id === viewId && !view.withdrawnAt)) throw refuse(404, 'That view is not in this thesis.');
      this.save(record, { metadata: { thesis: { ...thesis, views: thesis.views.map(view => view.id === viewId ? { ...view, withdrawnAt: this.now() } : view) } } });
    });
    return this.read(id);
  }
  /** Opens a fixed sample built from public sources. It is made once; opening it again returns the same investigation. */
  openSample(sampleId: string): InvestigationDetail {
    const sample = THESIS_SAMPLES[sampleId];
    if (!sample) throw refuse(404, 'That sample is not available.');
    const rows = this.db.prepare(`SELECT id, metadata_json AS metadata FROM intel_world_memory_objects INDEXED BY idx_memory_library_subtype
      WHERE ${librarySubtypeSql()}=? AND kind='task' AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 300`).all(INVESTIGATION_SUBTYPE) as Array<{ id: string; metadata: string }>;
    const existing = rows.find(row => { try { return JSON.parse(row.metadata || '{}').sample === sample.id; } catch { return false; } });
    if (existing) return this.read(existing.id);
    const made = this.create({ name: sample.name, brief: sample.brief, items: sample.items });
    this.store.inWorldMemoryTransaction(() => {
      const record = this.record(made.id);
      this.save(record, { metadata: { sample: sample.id, thesis: investigationThesisSchema.parse({ ...emptyThesis(), measures: sample.measures }) } });
    });
    for (const view of sample.views) this.addView(made.id, view, 'sample');
    return this.read(made.id);
  }
  /** Withdrawn like any record: what it held stays where it is. */
  archive(id: string) {
    this.record(id);
    if (!this.store.deleteWorldMemoryObject(id, { reason: 'operator_archived_investigation' })) throw refuse(404, 'This investigation is no longer in Unified Memory.');
  }
}

export function registerInvestigationRoutes(app: Express, records: () => InvestigationRecords, read: RequestHandler, mutate: RequestHandler) {
  const send = async (res: Response, work: () => unknown, status = 200) => {
    try { res.status(status).json(await work()); }
    catch (error) {
      const issue = (error as { issues?: Array<{ message?: string }> }).issues?.[0]?.message, code = (error as { statusCode?: number }).statusCode;
      res.status(issue ? 400 : code || 500).json({ error: issue || (code ? (error as Error).message : 'The investigation could not be saved.') });
    }
  };
  app.get('/api/investigations', read, (_req, res) => send(res, () => ({ investigations: records().list() })));
  app.post('/api/investigations', mutate, (req, res) => send(res, () => records().create(req.body), 201));
  app.get('/api/investigations/:id', read, (req, res) => send(res, () => records().read(String(req.params.id))));
  app.patch('/api/investigations/:id', mutate, (req, res) => send(res, () => records().update(String(req.params.id), req.body)));
  app.delete('/api/investigations/:id', mutate, (req, res) => send(res, () => { records().archive(String(req.params.id)); return { ok: true }; }));
  app.post('/api/investigations/:id/items', mutate, (req, res) => send(res, () => records().add(String(req.params.id), req.body), 201));
  app.post('/api/investigations/:id/items/remove', mutate, (req, res) => send(res, () => records().remove(String(req.params.id), Array.isArray(req.body?.keys) ? req.body.keys.filter((key: unknown): key is string => typeof key === 'string').slice(0, INVESTIGATION_ITEM_LIMIT) : [])));
  app.post('/api/investigations/:id/items/note', mutate, (req, res) => send(res, () => records().note(String(req.params.id), req.body)));
  app.post('/api/investigations/samples/:sample', mutate, (req, res) => send(res, () => records().openSample(String(req.params.sample)), 201));
  app.post('/api/investigations/:id/views', mutate, (req, res) => send(res, () => records().addView(String(req.params.id), req.body), 201));
  app.post('/api/investigations/:id/views/:view/withdraw', mutate, (req, res) => send(res, () => records().withdrawView(String(req.params.id), String(req.params.view))));
  // Data series read a retained Analytics original or Stock Desk's price read: the operator's own action, never an agent's.
  const operator: RequestHandler = (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); if (String(req.headers.authorization || '').startsWith('Bearer gek_v1.')) return res.status(403).json({ error: 'Operator action required.' }); next(); };
  app.post('/api/investigations/:id/series', mutate, operator, (req, res) => send(res, () => withHttpRequestLifetime(req,res,signal=>records().addSeries(String(req.params.id), req.body,signal)), 201));
  app.post('/api/investigations/:id/series/:series/refresh', mutate, operator, (req, res) => send(res, () => withHttpRequestLifetime(req,res,signal=>records().refreshSeries(String(req.params.id), String(req.params.series),signal))));
}
