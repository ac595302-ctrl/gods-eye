import type { Express, RequestHandler, Response } from 'express';
import type { IntelRuntimeStore } from '../intelRuntimeStore';
import { HIERARCHY_FAMILIES, type HierarchyDescendantOptions, type HierarchyFamily } from '../../../../shared/memoryHierarchy';

/** HTTP surface of the hierarchy contract (docs/UNIFIED_MEMORY_HIERARCHY_2026-11-27.md section 8). Reads take the
 * shared read guard; every write takes the mutate guard and goes through the hierarchy writer. */

type HierarchyStore = Pick<IntelRuntimeStore,
  'linkWorldMemoryHierarchy' | 'linkAdmittedWorldMemoryHierarchy' | 'closeWorldMemoryHierarchyLink' | 'reviewWorldMemoryHierarchyLink' |
  'declareWorldMemoryHierarchyCoverage' | 'readWorldMemoryHierarchyLinks' | 'readWorldMemoryHierarchyAncestors' | 'readWorldMemoryHierarchyDescendants' |
  'expandWorldMemoryHierarchyScope' | 'rollupWorldMemoryHierarchy' | 'readWorldMemoryHierarchyState' | 'rebuildWorldMemoryHierarchyClosure' |
  'readWorldMemoryHierarchyParents' | 'readWorldMemoryRecordsInHierarchyScope' | 'readWorldMemoryIssuerFamily' | 'readWorldMemoryDerivedConnections'>;

function failure(error: unknown, res: Response) {
  const raw = Number((error as { statusCode?: unknown })?.statusCode);
  const status = Number.isFinite(raw) && raw >= 400 && raw < 600 ? raw : 500;
  const { code, path, competingParents } = error as { code?: string; path?: string[]; competingParents?: unknown };
  res.status(status).json({ error: error instanceof Error ? error.message : 'Hierarchy request failed.', code: code || null,
    ...(path ? { path } : {}), ...(competingParents ? { competingParents } : {}) });
}

const text = (value: unknown, label: string, max = 200) => {
  const result = typeof value === 'string' ? value.trim() : '';
  if (!result || result.length > max) throw Object.assign(new Error(`${label} is required (at most ${max} characters).`), { statusCode: 400 });
  return result;
};
const list = (value: unknown) => {
  const items = Array.isArray(value) ? value.map(String) : typeof value === 'string' ? value.split(',') : [];
  const clean = items.map(item => item.trim()).filter(Boolean).slice(0, 20);
  return clean.length ? clean : undefined;
};
const bool = (value: unknown) => value === true || value === 'true' || value === '1';
const int = (value: unknown, fallback?: number) => { const parsed = Number(value); return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback; };

export function hierarchyReadOptions(query: Record<string, unknown>): HierarchyDescendantOptions & { level?: string } {
  const families = list(query.families) as HierarchyFamily[] | undefined;
  if (families?.some(family => !HIERARCHY_FAMILIES.includes(family))) throw Object.assign(new Error('Unknown hierarchy family.'), { statusCode: 400 });
  return { families, schemes: list(query.schemes), asOf: typeof query.asOf === 'string' && query.asOf ? query.asOf : undefined,
    maxDepth: int(query.maxDepth), limit: int(query.limit), includeDisputed: bool(query.includeDisputed), composeFamilies: bool(query.composeFamilies),
    level: typeof query.level === 'string' && query.level ? query.level.slice(0, 40) : undefined };
}

/** Connector agent keys never use these routes. Hierarchy reads return linked records' labels without the per-key read
 * policy that other Memory reads apply, and an operator link may skip the source requirement. */
const localOperatorOnly = (guard: RequestHandler): RequestHandler => (req, res, next) =>
  /^Bearer gek_v1\./i.test(String(req.headers.authorization || ''))
    ? void res.status(403).json({ error: 'Hierarchy routes require the local operator.' })
    : guard(req, res, next);

export function registerWorldMemoryHierarchyRoutes(app: Express, store: HierarchyStore, sensitiveRead: RequestHandler, localMutate: RequestHandler) {
  const read = localOperatorOnly(sensitiveRead), mutate = localOperatorOnly(localMutate);
  app.get('/api/world-memory/hierarchy/state', read, (_req, res) => {
    try { res.json(store.readWorldMemoryHierarchyState()); } catch (error) { failure(error, res); }
  });
  /** Parents and children of one record, with the first page of each, for inspectors. */
  app.get('/api/world-memory/hierarchy/objects/:id', read, (req, res) => {
    try {
      const objectId = text(req.params.id, 'object id');
      const common = { schemes: list(req.query.schemes), asOf: typeof req.query.asOf === 'string' ? req.query.asOf : undefined, includeHistory: bool(req.query.includeHistory) };
      res.json({ objectId,
        parents: store.readWorldMemoryHierarchyLinks(objectId, { direction: 'parents', ...common, limit: 50 }),
        children: store.readWorldMemoryHierarchyLinks(objectId, { direction: 'children', ...common, limit: int(req.query.childLimit, 50), offset: int(req.query.childOffset, 0) }) });
    } catch (error) { failure(error, res); }
  });
  app.get('/api/world-memory/hierarchy/objects/:id/ancestors', read, (req, res) => {
    try { res.json(store.readWorldMemoryHierarchyAncestors(text(req.params.id, 'object id'), hierarchyReadOptions(req.query as Record<string, unknown>))); } catch (error) { failure(error, res); }
  });
  app.get('/api/world-memory/hierarchy/objects/:id/descendants', read, (req, res) => {
    try { res.json(store.readWorldMemoryHierarchyDescendants(text(req.params.id, 'object id'), hierarchyReadOptions(req.query as Record<string, unknown>))); } catch (error) { failure(error, res); }
  });
  /** Scope expansion for Feed filters, Intel Search and Investigations: the record alone unless asked. */
  app.post('/api/world-memory/hierarchy/scope', read, (req, res) => {
    try {
      const objectId = text(req.body?.objectId, 'objectId');
      const include = req.body?.includeDescendants;
      res.json(store.expandWorldMemoryHierarchyScope({ objectId, includeDescendants: include === true ? true : include && typeof include === 'object' ? hierarchyReadOptions(include) : false }));
    } catch (error) { failure(error, res); }
  });
  /** Records linked to the scope (articles, events, instruments), each labelled with the member and relation. */
  app.post('/api/world-memory/hierarchy/scope/records', read, (req, res) => {
    try {
      const body = req.body || {};
      const include = body.includeDescendants;
      res.json(store.readWorldMemoryRecordsInHierarchyScope({
        scope: { objectId: text(body.objectId, 'objectId'), includeDescendants: include === true ? true : include && typeof include === 'object' ? hierarchyReadOptions(include) : false },
        relationTypes: Array.isArray(body.relationTypes) ? body.relationTypes.map(String).slice(0, 20) : undefined,
        kinds: Array.isArray(body.kinds) ? body.kinds.map(String).slice(0, 10) : undefined,
        limit: int(body.limit), offset: int(body.offset), policyProfile: typeof body.policyProfile === 'string' ? body.policyProfile as any : undefined }));
    } catch (error) { failure(error, res); }
  });
  /** Current parents of up to 2,000 records (cluster by parent). */
  app.post('/api/world-memory/hierarchy/parents', read, (req, res) => {
    try {
      if (!Array.isArray(req.body?.objectIds)) throw Object.assign(new Error('objectIds is required.'), { statusCode: 400 });
      res.json(store.readWorldMemoryHierarchyParents(req.body.objectIds, { schemes: Array.isArray(req.body.schemes) ? req.body.schemes.map(String) : undefined,
        asOf: typeof req.body.asOf === 'string' ? req.body.asOf : undefined }));
    } catch (error) { failure(error, res); }
  });
  app.get('/api/world-memory/hierarchy/objects/:id/issuer-family', read, (req, res) => {
    try { res.json(store.readWorldMemoryIssuerFamily(text(req.params.id, 'object id'), { includeSubsidiaries: bool(req.query.includeSubsidiaries), asOf: typeof req.query.asOf === 'string' ? req.query.asOf : undefined })); }
    catch (error) { failure(error, res); }
  });
  // Organisations connected through their people: derived on read, never stored (news program pass 2).
  app.get('/api/world-memory/hierarchy/objects/:id/derived-connections', read, (req, res) => {
    try { res.json(store.readWorldMemoryDerivedConnections(text(req.params.id, 'object id'))); }
    catch (error) { failure(error, res); }
  });
  app.post('/api/world-memory/hierarchy/rollup', read, (req, res) => {
    try {
      const body = req.body || {};
      if (!body.measure || typeof body.measure !== 'object') throw Object.assign(new Error('measure is required.'), { statusCode: 400 });
      res.json(store.rollupWorldMemoryHierarchy({ parentId: text(body.parentId, 'parentId'), scheme: text(body.scheme, 'scheme', 80), measure: body.measure,
        values: Array.isArray(body.values) ? body.values.slice(0, 5_000) : [], asOf: typeof body.asOf === 'string' ? body.asOf : undefined }));
    } catch (error) { failure(error, res); }
  });

  app.post('/api/world-memory/hierarchy/links', mutate, (req, res) => {
    try {
      const body = req.body || {};
      res.status(201).json(store.linkWorldMemoryHierarchy({ ...body, childId: text(body.childId, 'childId'), parentId: text(body.parentId, 'parentId'),
        scheme: text(body.scheme, 'scheme', 80), basis: text(body.basis, 'basis', 40) as any }));
    } catch (error) { failure(error, res); }
  });
  app.post('/api/world-memory/hierarchy/claims', mutate, (req, res) => {
    try {
      if (!Array.isArray(req.body?.claims) || req.body.claims.length > 2_000) throw Object.assign(new Error('claims is an array of at most 2,000.'), { statusCode: 400 });
      res.json({ outcomes: store.linkAdmittedWorldMemoryHierarchy(req.body.claims) });
    } catch (error) { failure(error, res); }
  });
  app.post('/api/world-memory/hierarchy/links/:id/close', mutate, (req, res) => {
    try { res.json(store.closeWorldMemoryHierarchyLink({ relationId: text(req.params.id, 'relation id'), validTo: text(req.body?.validTo, 'validTo', 40), reason: String(req.body?.reason || '') })); }
    catch (error) { failure(error, res); }
  });
  app.post('/api/world-memory/hierarchy/links/:id/review', mutate, (req, res) => {
    try { res.json(store.reviewWorldMemoryHierarchyLink({ relationId: text(req.params.id, 'relation id'), decision: text(req.body?.decision, 'decision', 20) as any, reason: String(req.body?.reason || '') })); }
    catch (error) { failure(error, res); }
  });
  app.post('/api/world-memory/hierarchy/coverage', mutate, (req, res) => {
    try {
      const body = req.body || {};
      res.json(store.declareWorldMemoryHierarchyCoverage({ parentId: text(body.parentId, 'parentId'), scheme: text(body.scheme, 'scheme', 80), childLevel: body.childLevel || null,
        expectedCount: Number(body.expectedCount), sourceId: text(body.sourceId, 'sourceId'), asOf: body.asOf || null }));
    } catch (error) { failure(error, res); }
  });
  app.post('/api/world-memory/hierarchy/rebuild', mutate, (_req, res) => {
    try { res.json(store.rebuildWorldMemoryHierarchyClosure()); } catch (error) { failure(error, res); }
  });
}
