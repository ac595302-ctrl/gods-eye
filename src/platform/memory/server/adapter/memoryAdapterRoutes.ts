import Database from 'better-sqlite3';
import { smallPageCache } from '../../../process/server/pageCaches';
import express, { type Express, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import {
  MEMORY_ADAPTER_FEATURES,
  memoryAdapterCounts,
  memoryAdapterFeature,
  memoryContributionDecision,
  memoryReceiveDecision,
  normalizeMemoryAdapterConfig,
  type MemoryAdapterConfig,
} from '../../../../shared/memoryAdapterContracts';
import { serverUnifiedMemorySearch } from '../search/unifiedMemorySearch';
import type { relatedRecordObjects, RelatedRecordsQuery } from '../relatedRecords';
import type { WorldMemoryObjectKind } from '../../../../types/worldMemory';

/** Operator configuration for the Unified Memory adapter, kept in the runtime database
 * beside the canonical store so backups and recovery carry it. One row, versioned JSON. */
let serverSettings: MemoryAdapterSettingsStore | null = null;
/** Why the operator's adapter settings refuse a contribution from this app source (memoryContributionDecision), for a
 * server-side writer such as the agent connector; null when allowed. Settings that are not open yet refuse. */
export function serverContributionRefusal(sourceApp: string): string | null {
  if (!serverSettings) return 'Memory settings are not ready yet.';
  const decision = memoryContributionDecision(serverSettings.read(), sourceApp);
  return 'reason' in decision ? decision.reason : null;
}
/** Why the operator's adapter settings stop this feature reading Memory (memoryReceiveDecision), for a feature's own
 * read route such as World Map's place records (F-257); null when allowed. Before the settings open, reads are allowed,
 * as on the client: a read never widens what flows. */
export function serverReceiveRefusal(featureId: string): string | null {
  const decision = memoryReceiveDecision(serverSettings?.read() ?? null, featureId);
  return 'reason' in decision ? decision.reason : null;
}
/** For a server writer of what a person chose to save: whether research models may read it (the operator's switch, F-066). */
export function researchModelsMayReadOnServer(featureId: string): boolean {
  try { return serverSettings?.read().features[featureId]?.research === true; } catch { return false; }
}
export class MemoryAdapterSettingsStore {
  private readonly db: Database.Database;
  private cached: MemoryAdapterConfig | null = null;

  constructor(dbPath: string) {
    this.db = smallPageCache(new Database(dbPath), 1);
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(`CREATE TABLE IF NOT EXISTS intel_memory_adapter_settings(
      key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    serverSettings = this;
  }

  read(): MemoryAdapterConfig {
    if (this.cached) return this.cached;
    const row = this.db.prepare(`SELECT value FROM intel_memory_adapter_settings WHERE key='config'`).get() as { value?: string } | undefined;
    let parsed: unknown = undefined;
    try { parsed = row?.value ? JSON.parse(row.value) : undefined; } catch { parsed = undefined; }
    this.cached = normalizeMemoryAdapterConfig(parsed);
    return this.cached;
  }

  write(value: unknown): MemoryAdapterConfig {
    const updatedAt = new Date().toISOString();
    const config = normalizeMemoryAdapterConfig({ ...(value && typeof value === 'object' ? value : {}), updatedAt });
    this.db.prepare(`INSERT INTO intel_memory_adapter_settings(key,value,updated_at) VALUES('config',?,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`).run(JSON.stringify(config), updatedAt);
    this.cached = config;
    return config;
  }

  close() { if (serverSettings === this) serverSettings = null; this.db.close(); }
}

export interface MemoryAdapterRouteDeps {
  settings: MemoryAdapterSettingsStore;
  /** Live per-source record counts (canonical sources that are not deleted or quarantined). */
  sourceCounts: () => Promise<Record<string, number>> | Record<string, number>;
  /** Records linked to the same subjects as an article (relatedRecords.ts). */
  relatedRecords?: (query: RelatedRecordsQuery, signal: AbortSignal) => Promise<ReturnType<typeof relatedRecordObjects>>;
}

/** Counts from the Memory read worker. Every screen's Memory button asks for them, and counting on the writer's thread
 * held the server for 1-3 s each time (30 Nov 2026), so answers are kept for a minute: an older one is returned at once
 * and refreshed behind it. */
export function memorySourceCounts(reads: () => { originPage(after?: string): Promise<{ counts: Record<string, number>; next: string | null }> }, freshMs = 60_000) {
  let last: { counts: Record<string, number>; at: number } | undefined;
  let running: Promise<Record<string, number>> | undefined;
  const refresh = () => running ??= (async () => {
    const counts: Record<string, number> = {};
    let after = '';
    for (let page = 0; page < 20; page++) {
      const result = await reads().originPage(after);
      Object.assign(counts, result.counts);
      if (!result.next) break;
      after = result.next;
    }
    last = { counts, at: Date.now() };
    return counts;
  })().finally(() => { running = undefined; });
  return async () => {
    if (!last) return refresh();
    if (Date.now() - last.at > freshMs) void refresh().catch(() => undefined);
    return last.counts;
  };
}

const RELATED_LIMIT = 24;
const RELATED_KINDS = new Set<WorldMemoryObjectKind>(['entity', 'event', 'location', 'identifier', 'source', 'evidence', 'claim', 'hypothesis', 'contradiction', 'agent', 'task', 'investigation_run', 'dataset']);

/** The article a person reads, by its ID, its Memory record or its address: records about the same subjects are asked for. */
function relatedArticle(value: any): Omit<RelatedRecordsQuery, 'limit'> | null {
  const text = (field: unknown, most: number) => typeof field === 'string' && field.trim() && field.length <= most ? field.trim() : undefined;
  const article = { articleId: text(value?.articleId, 180), recordId: text(value?.recordId, 300), url: text(value?.url, 2048) };
  if (!article.articleId && !article.recordId && !article.url) return null;
  return { ...article, titles: Array.isArray(value?.titles) ? value.titles.flatMap((title: unknown) => text(title, 600) || []).slice(0, 6) : [] };
}

/** Rejects client app-data writes for a feature whose contributions are off. It runs before
 * the canonical ingest route, so no client path can bypass the operator's choice. */
export function memoryAdapterIngestGuard(settings: MemoryAdapterSettingsStore): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const packet = (req.body as { packet?: { sourceKind?: unknown; sourceApp?: unknown; metadata?:{recordType?:unknown} } } | undefined)?.packet;
    if (!packet || packet.sourceKind !== 'app_data' || typeof packet.sourceApp !== 'string') return next();
    let decision = memoryContributionDecision(settings.read(), packet.sourceApp);
    if(!('reason' in decision)&&packet.sourceApp==='files'&&packet.metadata?.recordType==='memo')
      decision=memoryContributionDecision(settings.read(),'echo-memos');
    if (!('reason' in decision)) return next();
    res.status(409).json({ error: decision.reason, adapter: { featureId: decision.featureId, direction: 'contribute' } });
  };
}

export function registerMemoryAdapterRoutes(app: Express, read: RequestHandler, mutate: RequestHandler, deps: MemoryAdapterRouteDeps) {
  const noStore = (res: Response) => res.setHeader('Cache-Control', 'no-store');

  app.get('/api/memory/adapter', read, async (_req, res) => {
    noStore(res);
    try {
      const sources = await deps.sourceCounts();
      const { byFeature, unmapped } = memoryAdapterCounts(sources);
      res.json({ features: MEMORY_ADAPTER_FEATURES, config: deps.settings.read(), counts: byFeature, sources, unmappedSources: unmapped });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Memory adapter status failed.' });
    }
  });

  app.put('/api/memory/adapter', mutate, express.json({ limit: '16kb' }), (req, res) => {
    noStore(res);
    try { res.json({ config: deps.settings.write(req.body?.config ?? req.body) }); }
    catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Memory settings could not be saved.' }); }
  });

  /** Related records for what a feature is showing: a text context, an exact canonical
   * record, or both. The feature's receive setting is enforced here, on the server. */
  app.post('/api/memory/adapter/:feature/related', read, express.json({ limit: '32kb' }), async (req, res) => {
    noStore(res);
    const owner = new AbortController();
    res.once('close', () => { if (!res.writableEnded) owner.abort(Error('Request closed.')); });
    try {
      const featureId = String(req.params.feature || '');
      if (!memoryAdapterFeature(featureId)) return void res.status(404).json({ error: 'Unknown Memory feature.' });
      const decision = memoryReceiveDecision(deps.settings.read(), featureId);
      if ('reason' in decision) return void res.status(409).json({ error: decision.reason, adapter: { featureId, direction: 'receive' } });
      const query = typeof req.body?.query === 'string' ? req.body.query.trim().slice(0, 600) : '';
      const similarTo = typeof req.body?.recordId === 'string' && /^[A-Za-z0-9._:-]{1,300}$/.test(req.body.recordId) ? req.body.recordId : undefined;
      const article = relatedArticle(req.body?.article);
      if (article) {
        const hits = await deps.relatedRecords?.({ ...article, limit: Math.max(1, Math.min(RELATED_LIMIT, Number(req.body?.limit) || 6)) }, owner.signal) || [];
        return void res.json({ featureId, query: '', hits, lanes: { keyword: 'off', meaning: 'off' } });
      }
      if (!query && !similarTo) return void res.status(400).json({ error: 'Give a context or a record.' });
      const limit = Math.max(1, Math.min(RELATED_LIMIT, Number(req.body?.limit) || 8));
      const kinds = Array.isArray(req.body?.kinds) ? req.body.kinds.filter((kind: unknown): kind is WorldMemoryObjectKind => typeof kind === 'string' && RELATED_KINDS.has(kind as WorldMemoryObjectKind)).slice(0, 12) : undefined;
      const scope = { limit: limit + 1, ...(kinds?.length ? { kinds } : {}), mode: 'auto' as const };
      // Text context uses the word lane (milliseconds); an exact record uses stored-vector similarity,
      // which needs no model run. Neither waits on embedding the query text.
      let result = await serverUnifiedMemorySearch(similarTo ? { ...scope, query: '', similarTo } : { ...scope, query, mode: 'keyword' }, owner.signal);
      if (!result) return void res.status(503).json({ error: 'Memory search is starting. Try again in a moment.' });
      // Records similar to an exact record use the meaning lane only. When that lane is off
      // or finds nothing, fall back to the record's own words so the panel is never silently empty.
      if (similarTo && query && !result.hits.some((hit) => hit.object.id !== similarTo)) {
        const keyword = await serverUnifiedMemorySearch({ ...scope, query }, owner.signal);
        if (keyword) result = { ...keyword, lanes: { ...keyword.lanes, meaning: result.lanes.meaning, ...(result.lanes.meaningError ? { meaningError: result.lanes.meaningError } : {}) } };
      }
      const hits = result.hits.filter((hit) => hit.object.id !== similarTo).slice(0, limit);
      res.json({ featureId, query, hits, lanes: result.lanes, graphRevision: result.graphRevision });
    } catch (error: any) {
      if (!res.headersSent) res.status(Number(error?.statusCode) || 500).json({ error: error instanceof Error ? error.message : 'Related records failed.' });
    }
  });
}
