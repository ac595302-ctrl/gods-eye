import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import {
  DATASET_LIMITS, SHEET_DOCUMENT_ID_PATTERN, datasetBindingInputSchema, datasetCreateSchema, datasetGraphSchema, datasetPreviewSchema, datasetUpdateSchema,
  datasetViewSpecSchema, isDatasetId, revisionDecisionSchema,
  type DatasetEvent, type DatasetSource,
} from '../shared/datasetContract';
import { z } from 'zod';
import type { LiveDatasetIngest, RevisionOutcome } from './datasetIngest';
import { validateWatchedPath, type DatasetSources } from './datasetSources';
import type { LiveDatasetStore } from './datasetStore';
import { readDatasetView } from './datasetViewRead';
import { readDatasetLayer } from './datasetLayerRead';
import { previewDatasetGraph } from './datasetGraphMemory';
import { readTickerDatasets } from './datasetTickerRead';
import { modelsMayReadDataset } from './datasetMemory';
import { datasetXlsxName, writeDatasetXlsx } from './datasetXlsx';
import { writableSink } from '../../export/server/zipStream';

/**
 * Live dataset routes (F-407 Phase A). Operator only: an agent key reads datasets through the God's Eye connector,
 * never these routes. Files arrive as application/octet-stream with ?name=. A large file returns 202 while its rows are
 * saved; the result arrives on /api/datasets/events (replay with Last-Event-ID). Nothing here runs a model.
 */

const SYNC_WAIT_MS = 2_000;
export type DatasetMemoryRecord = { id: string; revision?: number; kind?: string; subtype?: string | null; displayLabel: string };

const fromPathSchema = z.object({ path: z.string().min(1).max(1024) }).strict();
const fromUrlSchema = z.object({ url: z.string().url().max(2048).refine(value => /^https?:\/\//i.test(value), 'Only http and https addresses.') }).strict();
/** A ticker or a CIK (F-407 B3). */
const fromFilingsSchema = z.object({ company: z.string().trim().min(1).max(20) }).strict();
/** Which Sheet table a version comes from (F-407 C1d-2b), with its names as they are now. */
const sheetVersionSchema = z.object({ document: z.string().regex(SHEET_DOCUMENT_ID_PATTERN), table: z.string().min(1).max(300), tableName: z.string().trim().min(1).max(255), title: z.string().max(200) }).strict();
/** Where a sheet table's dataset says its versions come from, in words. */
const sheetWords = (source: Extract<DatasetSource, { kind: 'sheet' }>) => `the table ${source.name} in the sheet ${source.title || 'it came from'}`;

export function registerDatasetRoutes(app: Express, deps: {
  read: RequestHandler; mutate: RequestHandler; store: () => LiveDatasetStore; ingest: () => LiveDatasetIngest; sources: () => DatasetSources;
  /** Refuses private, local and metadata addresses before a web source is saved. */
  assertSafeUrl: (url: string) => Promise<unknown> | unknown;
  /** The dataset's live Unified Memory record (for the "Use in" handoff), or null when it has none or it was withdrawn. */
  memoryRecord?: (objectId: string) => DatasetMemoryRecord | null;
  /** Memory, read (never written) by the Neural Map graph preview. */
  memory?: () => Parameters<typeof previewDatasetGraph>[1];
  /** The operator's switch: whether research models may read what a feature saves (F-066). */
  modelsMayRead?: (featureId: string) => boolean;
}) {
  const checkSource = async (source: { kind: string; path?: string; url?: string } | undefined) => {
    if (source?.kind === 'file' && source.path) source.path = (await validateWatchedPath(source.path)).path;
    if (source?.kind === 'url' && source.url) {
      try { await deps.assertSafeUrl(source.url); } catch { throw Object.assign(new Error('That address is not a public web address.'), { statusCode: 400 }); }
    }
  };
  const operatorOnly: RequestHandler = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (/^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))) { res.status(403).json({ error: 'Live datasets are managed by the operator, not an agent key.' }); return; }
    next();
  };
  const route = (handler: (req: Request, res: Response, signal: AbortSignal) => Promise<unknown> | unknown): RequestHandler => (req, res) => {
    const owner = new AbortController();
    res.once('close', () => { if (!res.writableEnded) owner.abort(new Error('Request closed.')); });
    void Promise.resolve().then(() => handler(req, res, owner.signal)).catch((error: unknown) => {
      if (res.headersSent || res.destroyed) return;
      const status = Number((error as { statusCode?: number })?.statusCode) || (error instanceof SyntaxError ? 400 : 500);
      const issues = (error as { issues?: Array<{ message: string; path: Array<string | number> }> })?.issues;
      res.status(issues ? 400 : status).json({ error: issues ? `Invalid request: ${issues.slice(0, 3).map(issue => `${issue.path.join('.') || 'body'} ${issue.message}`).join('; ')}` : status >= 500 ? 'The dataset request failed.' : (error as Error).message });
      if (status >= 500 && !issues) console.error('[datasets]', error);
    });
  };
  const datasetId = (req: Request) => {
    const id = String(req.params.id || '');
    if (!isDatasetId(id)) throw Object.assign(new Error('Unknown dataset.'), { statusCode: 404 });
    return id;
  };
  const revisionNumber = (value: unknown) => {
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 1) throw Object.assign(new Error('Unknown revision.'), { statusCode: 404 });
    return number;
  };
  const fileName = (req: Request) => String(req.query.name || '').slice(0, 240) || 'dataset';
  const raw = express.raw({ type: 'application/octet-stream', limit: DATASET_LIMITS.fileBytes });
  const body = (req: Request) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw Object.assign(new Error('Send the file as application/octet-stream.'), { statusCode: 400 });
    return req.body as Buffer;
  };
  /** Waits briefly so small files answer at once; a large one answers 202 and finishes on the event stream. */
  const answer = async (res: Response, id: string, work: Promise<RevisionOutcome>, created = false, pending: Record<string, unknown> = {}) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = await Promise.race([work.then(outcome => ({ outcome })), new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), SYNC_WAIT_MS); })]);
    clearTimeout(timer);
    if (waited) { res.status(created ? 201 : 200).json(waited.outcome); return; }
    // The answer is gone by then: the reason stays with the dataset, where its page and the list show it.
    work.catch(error => {
      console.error('[datasets] revision failed after the response', (error as Error)?.message);
      try { deps.sources().reportError(id, Number((error as { statusCode?: number })?.statusCode) < 500 ? (error as Error).message : 'The last version could not be saved. The version before it is unchanged.'); } catch { /* the dataset is gone */ }
    });
    res.status(202).json({ pending: true, ...pending });
  };

  app.get('/api/datasets', deps.read, operatorOnly, route((_req, res) => { res.json({ datasets: deps.store().list(), usage: deps.store().originalsUsage() }); }));

  app.post('/api/datasets/originals', deps.mutate, operatorOnly, raw, route(async (req, res) => {
    const original = await deps.ingest().stage(body(req), fileName(req), String(req.query.mediaType || 'application/octet-stream'));
    req.body = undefined;
    res.status(201).json({ original });
  }));

  app.post('/api/datasets/originals/from-path', deps.mutate, operatorOnly, route(async (req, res) => {
    res.status(201).json({ original: await deps.sources().stageFromPath(fromPathSchema.parse(req.body).path) });
  }));

  app.post('/api/datasets/originals/from-url', deps.mutate, operatorOnly, route(async (req, res) => {
    const { url } = fromUrlSchema.parse(req.body);
    await checkSource({ kind: 'url', url });
    res.status(201).json({ original: await deps.sources().stageFromUrl(url) });
  }));

  app.post('/api/datasets/originals/from-filings', deps.mutate, operatorOnly, route(async (req, res) => {
    res.status(201).json(await deps.sources().stageFromFilings(fromFilingsSchema.parse(req.body).company));
  }));

  app.post('/api/datasets/preview', deps.mutate, operatorOnly, route(async (req, res, signal) => {
    res.json({ preview: await deps.ingest().preview(datasetPreviewSchema.parse(req.body), signal) });
  }));

  app.post('/api/datasets', deps.mutate, operatorOnly, route(async (req, res) => {
    const input = datasetCreateSchema.parse(req.body);
    await checkSource(input.source);
    // A Sheet table has at most one live dataset: a second one would split its versions.
    const sheet = input.source.kind === 'sheet' ? input.source : null;
    const taken = sheet && deps.store().sheetLinks(sheet.document).find(link => link.table === sheet.table);
    if (taken) { res.status(409).json({ error: `This table is already the live dataset “${taken.dataset.name}”.`, datasetId: taken.dataset.id }); return; }
    // A filings dataset made from a filings staging starts with that read's newest filing (server bookkeeping only).
    const { dataset, work } = deps.ingest().create(input, { sourceState: deps.sources().stagedState(input.original, input.source) });
    // The dataset exists before its first rows are saved; a 202 answer names it, and the event stream finishes it.
    await answer(res, dataset.id, work, true, { dataset });
  }));

  app.get('/api/datasets/bindings', deps.read, operatorOnly, route((req, res) => {
    const feature = String(req.query.feature || ''), consumer = String(req.query.consumer || '');
    res.json({ bindings: deps.store().bindings().filter(binding => (!feature || binding.consumer.feature === feature) && (!consumer || binding.consumer.id === consumer)) });
  }));

  // A report block may name the dataset's Memory record instead of the dataset; this answers which dataset that is.
  app.get('/api/datasets/by-record/:objectId', deps.read, operatorOnly, route((req, res) => {
    const objectId = String(req.params.objectId || '').slice(0, 200);
    const id = objectId && deps.store().datasetForRecord(objectId);
    if (!id) { res.status(404).json({ error: 'No live dataset has that Memory record.' }); return; }
    res.json({ datasetId: id });
  }));

  // The live datasets of one Sheet's tables, for the sheet's "Use in" menu and status (F-407 C1d-2b). Only reads.
  app.get('/api/datasets/from-sheet/:document', deps.read, operatorOnly, route((req, res) => {
    const document = String(req.params.document || '');
    if (!SHEET_DOCUMENT_ID_PATTERN.test(document)) throw Object.assign(new Error('Unknown sheet.'), { statusCode: 404 });
    const analyticsAllowed = deps.modelsMayRead?.('analytics') ?? false;
    res.json({ links: deps.store().sheetLinks(document).map(link => ({ ...link, dataset: { ...link.dataset, modelsReadRows: modelsMayReadDataset(link.dataset, analyticsAllowed) } })) });
  }));

  // Active live datasets containing rows for a Stock Desk ticker (F-407 Phase C: Sheet writeback -> Stock Desk).
  app.get('/api/datasets/for-ticker/:symbol', deps.read, operatorOnly, route(async (req, res, signal) => {
    const symbol = String(req.params.symbol || '').trim().toUpperCase().slice(0, 24);
    if (!symbol) { res.status(400).json({ error: 'Symbol is required.' }); return; }
    res.json({ symbol, datasets: await readTickerDatasets(deps.store(), symbol, signal) });
  }));

  app.get('/api/datasets/events', deps.read, operatorOnly, (req, res) => {
    const store = deps.store();
    const after = Math.max(0, Number(req.query.after || req.headers['last-event-id'] || 0) || 0);
    if (!String(req.headers.accept || '').includes('text/event-stream')) { res.json({ events: store.eventsAfter(after), latest: store.latestEventSeq() }); return; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    let last = after;
    const write = (event: DatasetEvent) => {
      if (event.seq <= last) return;
      last = event.seq;
      res.write(`id: ${event.seq}\nevent: ${event.kind}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    const unsubscribe = store.subscribe(write);
    for (const event of store.eventsAfter(after, DATASET_LIMITS.events)) write(event);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const keepAlive = () => { timer = setTimeout(() => { res.write(': keep-alive\n\n'); keepAlive(); }, 15_000); timer.unref?.(); };
    keepAlive();
    const detach = () => { clearTimeout(timer); unsubscribe(); };
    req.on('close', detach);
    res.on('close', detach);
  });

  app.get('/api/datasets/:id', deps.read, operatorOnly, route((req, res) => {
    const id = datasetId(req), store = deps.store();
    const link = store.memoryLink(id);
    let memory: DatasetMemoryRecord | null = null;
    try { memory = link?.objectId && deps.memoryRecord ? deps.memoryRecord(link.objectId) : null; } catch { memory = null; }
    res.json({ dataset: store.get(id), revisions: store.revisions(id, 20), held: store.heldRevisions(id), bindings: store.bindings(id), memory, graph: store.graphRecord(id)?.state ?? null });
  }));

  // What a Neural Map graph would put in Memory, read from the latest accepted version; nothing is written.
  app.post('/api/datasets/:id/graph/preview', deps.mutate, operatorOnly, route(async (req, res, signal) => {
    const id = datasetId(req), graph = datasetGraphSchema.parse(req.body?.graph);
    if (!deps.memory) throw Object.assign(new Error('Memory is not available here.'), { statusCode: 503 });
    res.json({ preview: await previewDatasetGraph(deps.store(), deps.memory(), id, graph, signal) });
  }));

  app.patch('/api/datasets/:id', deps.mutate, operatorOnly, route(async (req, res) => {
    const id = datasetId(req), patch = datasetUpdateSchema.parse(req.body);
    await checkSource(patch.source);
    // A dataset follows a Sheet table only when it was made from that table, and keeps following it: its names may
    // change, the table may not, and it takes no other source.
    if (patch.source) {
      const current = deps.store().get(id).source, next = patch.source;
      const sameTable = current.kind === 'sheet' && next.kind === 'sheet' && current.document === next.document && current.table === next.table;
      if ((current.kind === 'sheet' || next.kind === 'sheet') && !sameTable) {
        res.status(409).json({ error: 'A dataset follows a sheet table only when it is made from that table (Use in › Live dataset in the sheet), and keeps following it.' }); return;
      }
    }
    await answer(res, id, deps.ingest().update(id, patch));
  }));

  app.delete('/api/datasets/:id', deps.mutate, operatorOnly, route((req, res) => {
    res.json({ dataset: deps.ingest().withdraw(datasetId(req)) });
  }));

  app.post('/api/datasets/:id/revisions', deps.mutate, operatorOnly, raw, route(async (req, res) => {
    const id = datasetId(req);
    const dataset = deps.store().get(id);
    // A Sheet table's dataset takes versions only from that table; a sheet table sends versions only to its own dataset.
    const from = req.query.document === undefined ? null : sheetVersionSchema.parse({ document: req.query.document, table: req.query.table, tableName: req.query.tableName, title: req.query.title ?? '' });
    if (dataset.source.kind === 'sheet' && (!from || from.document !== dataset.source.document || from.table !== dataset.source.table)) {
      res.status(409).json({ error: `This dataset takes its versions from ${sheetWords(dataset.source)}. Save that sheet to send a new version.` }); return;
    }
    if (from && dataset.source.kind !== 'sheet') { res.status(409).json({ error: 'This dataset does not follow a sheet table.' }); return; }
    if (dataset.status === 'withdrawn') { res.status(409).json({ error: 'This dataset was withdrawn.' }); return; }
    const original = await deps.ingest().stage(body(req), fileName(req), String(req.query.mediaType || 'application/octet-stream'));
    req.body = undefined;
    // The table or the sheet was renamed: the dataset says where its versions come from with the names of today.
    if (from && dataset.source.kind === 'sheet' && (from.tableName !== dataset.source.name || from.title !== dataset.source.title)) {
      await deps.ingest().update(id, { source: { ...dataset.source, name: from.tableName, title: from.title } });
    }
    await answer(res, id, deps.ingest().revise(id, original.sha256, { actor: 'operator', observedAt: new Date().toISOString(), background: false }));
  }));

  app.post('/api/datasets/:id/check', deps.mutate, operatorOnly, route(async (req, res) => {
    const id = datasetId(req), dataset = deps.store().get(id);
    if (dataset.source.kind === 'upload') { res.status(409).json({ error: 'This dataset updates when you upload a new version.' }); return; }
    if (dataset.source.kind === 'sheet') { res.status(409).json({ error: `This dataset updates each time ${sheetWords(dataset.source)} is saved.` }); return; }
    await deps.sources().checkNow(id);
    res.json({ dataset: deps.store().get(id) });
  }));

  app.get('/api/datasets/:id/revisions', deps.read, operatorOnly, route((req, res) => {
    const id = datasetId(req);
    res.json({ revisions: deps.store().revisions(id, Number(req.query.limit) || 50, req.query.before ? revisionNumber(req.query.before) : undefined) });
  }));

  app.get('/api/datasets/:id/revisions/:revision', deps.read, operatorOnly, route((req, res) => {
    const id = datasetId(req), record = deps.store().revision(id, revisionNumber(req.params.revision));
    if (!record) { res.status(404).json({ error: 'Unknown revision.' }); return; }
    res.json({ revision: record });
  }));

  app.get('/api/datasets/:id/revisions/:revision/original', deps.read, operatorOnly, route(async (req, res) => {
    const id = datasetId(req), record = deps.store().revision(id, revisionNumber(req.params.revision));
    if (!record) { res.status(404).json({ error: 'Unknown revision.' }); return; }
    const { info, bytes } = await deps.store().original(record.sha256);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(info.name)}`);
    res.send(bytes);
  }));

  // One accepted version as an Excel file, written as it is read (F-407 A5). Before the first byte an error is a normal
  // answer; after it, the connection is cut, so a broken file never looks like a finished download.
  app.get('/api/datasets/:id/revisions/:revision/xlsx', deps.read, operatorOnly, route(async (req, res, signal) => {
    const id = datasetId(req), revision = revisionNumber(req.params.revision), store = deps.store();
    const dataset = store.get(id);
    let started = false;
    const sink = writableSink(res);
    try {
      await writeDatasetXlsx(store, id, revision, { write: chunk => {
        if (!started) {
          started = true;
          res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(datasetXlsxName(dataset, revision))}`);
        }
        return sink.write(chunk);
      } }, { signal });
      res.end();
    } catch (error) {
      if (!started) throw error;
      res.destroy(error instanceof Error ? error : undefined);
    }
  }));

  app.post('/api/datasets/:id/revisions/:revision/decision', deps.mutate, operatorOnly, route(async (req, res) => {
    const id = datasetId(req);
    await answer(res, id, deps.ingest().decide(id, revisionNumber(req.params.revision), revisionDecisionSchema.parse(req.body)));
  }));

  app.get('/api/datasets/:id/rows', deps.read, operatorOnly, route((req, res) => {
    const id = datasetId(req), store = deps.store();
    const revision = req.query.revision ? revisionNumber(req.query.revision) : store.get(id).acceptedRevision;
    if (!revision) { res.json({ page: { datasetId: id, revision: 0, total: 0, offset: 0, rows: [], columns: store.get(id).columns } }); return; }
    res.json({ page: store.rowsPage(id, revision, Math.max(0, Number(req.query.offset) || 0), Number(req.query.limit) || 200) });
  }));

  // The rows a report table shows or the points a chart draws, computed here from the sealed rows (F-407 A4). GET with the
  // spec as JSON in ?spec=, so opening a report only reads.
  app.get('/api/datasets/:id/view', deps.read, operatorOnly, route(async (req, res, signal) => {
    const id = datasetId(req);
    const text = String(req.query.spec || '{}');
    if (text.length > 4_000) throw Object.assign(new Error('The view is too long.'), { statusCode: 400 });
    const spec = datasetViewSpecSchema.parse(JSON.parse(text));
    res.json({ view: await readDatasetView(deps.store(), id, spec, signal) });
  }));

  // A World Map layer table (F-407 A4): the rows as text with the place, label and measure columns from the dataset's
  // confirmed meanings. A pinned layer names its revision.
  app.get('/api/datasets/:id/layer', deps.read, operatorOnly, route(async (req, res, signal) => {
    const id = datasetId(req);
    const pinned = req.query.revision === undefined ? undefined : revisionNumber(req.query.revision);
    res.json({ layer: await readDatasetLayer(deps.store(), id, pinned, signal) });
  }));

  app.post('/api/datasets/:id/bindings', deps.mutate, operatorOnly, route((req, res) => {
    res.status(201).json({ binding: deps.store().bind(datasetId(req), datasetBindingInputSchema.parse(req.body)) });
  }));

  app.delete('/api/datasets/:id/bindings/:binding', deps.mutate, operatorOnly, route((req, res) => {
    const removed = deps.store().unbind(datasetId(req), String(req.params.binding));
    res.status(removed ? 200 : 404).json(removed ? { removed: true } : { error: 'That use was not found.' });
  }));
}
