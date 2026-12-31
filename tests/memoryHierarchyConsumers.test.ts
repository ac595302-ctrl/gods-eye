import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Consumer read paths of the hierarchy contract: Library record detail, records in a scope (Feed place filter,
// Intel Search, Investigations), parents per node (Neural Map clustering), issuer family (Stock Desk) and the HTTP
// routes. Synthetic, isolated fixture; no network beyond a loopback server on an ephemeral port.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-hierarchy-consumers-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'hierarchy-consumers-disposable-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { registerWorldMemoryHierarchyRoutes } = await import('../src/platform/memory/server/hierarchy/hierarchyRoutes');
const { readIssuerNews } = await import('../src/features/stock-desk/server/market/issuerNews');
const express = (await import('express')).default;
const store = new IntelRuntimeStore(path.join(root, 'memory.sqlite')) as any;
const registry = store.ingestWorldMemoryPacket({ id: 'wm_consumer_registry', title: 'Synthetic registry', sourceApp: 'unified-memory', sourceKind: 'file_import', scopeKey: 'consumer-fixture',
  text: 'Synthetic registry', sensitivity: 'public' }, { materializeCanonical: false }).source.id;
const object = (key: string, kind: string, subtype: string, label: string) => store.upsertWorldMemoryObject({ canonicalKey: 'fixture:' + key, kind, subtype, displayLabel: label }, { sourceId: registry }).id as string;
const link = (childId: string, parentId: string, scheme: string, extra: Record<string, unknown> = {}) =>
  store.linkWorldMemoryHierarchy({ childId, parentId, scheme, originSourceId: registry, basis: 'registry', ...extra });
const relate = (sourceObjectId: string, targetObjectId: string, relationType: string) => store.upsertWorldMemoryRelation({ sourceObjectId, targetObjectId, relationType, originSourceId: registry });
const sorted = (...values: string[]) => [...values].sort();
let server: any;

try {
  const country = object('country', 'location', 'country', 'Synthetic Country'), region = object('region', 'location', 'region', 'Synthetic Region');
  const county = object('county', 'location', 'county', 'Synthetic County'), city = object('city', 'location', 'locality', 'Synthetic City');
  link(region, country, 'admin', { level: 'region' });
  link(county, region, 'admin', { level: 'district' });
  link(city, region, 'admin', { level: 'locality' });
  link(city, county, 'placement');

  // ---- Library inspector: the record detail carries parents and children, and the existing link list shows them.
  const detail = store.readMemoryRecord({ id: region });
  assert.deepEqual(detail.hierarchy.parents.links.map((item: any) => [item.parentId, item.scheme, item.level]), [[country, 'admin', 'region']]);
  assert.deepEqual(detail.hierarchy.children.links.map((item: any) => item.childId).sort(), sorted(county, city));
  assert.equal(detail.hierarchy.children.total, 2);
  assert.ok(detail.relations.some((relation: any) => relation.hierarchy?.scheme === 'admin' && relation.targetObjectId === country), 'hierarchy edges appear in the inspector link list, typed');

  // ---- Records in scope: an article mentions the city, an event is located at the county, one article is about the region.
  const cityArticle = object('article-city', 'evidence', 'news_article', 'Synthetic article about the city');
  const regionArticle = object('article-region', 'evidence', 'news_article', 'Synthetic article about the region');
  const countyEvent = object('event-county', 'event', '', 'Synthetic flood in the county');
  const elsewhere = object('article-elsewhere', 'evidence', 'news_article', 'Synthetic article about the country only');
  relate(cityArticle, city, 'mentions');
  relate(regionArticle, region, 'mentions');
  relate(countyEvent, county, 'located_at');
  relate(elsewhere, country, 'mentions');
  const own = store.readWorldMemoryRecordsInHierarchyScope({ scope: { objectId: region } });
  assert.deepEqual(own.records.map((record: any) => record.objectId), [regionArticle], 'without descendants: only records about the region itself');
  const all = store.readWorldMemoryRecordsInHierarchyScope({ scope: { objectId: region, includeDescendants: true } });
  assert.deepEqual(all.records.map((record: any) => record.objectId).sort(), sorted(cityArticle, regionArticle, countyEvent), 'the country-only article is not under the region');
  const viaCity = all.records.find((record: any) => record.objectId === cityArticle).links[0];
  assert.deepEqual([viaCity.memberId, viaCity.relationType, viaCity.scopeMatch.via, viaCity.scopeMatch.depth], [city, 'mentions', 'descendant', 1], 'each record says how it is in scope');
  assert.deepEqual(store.readWorldMemoryRecordsInHierarchyScope({ scope: { objectId: region, includeDescendants: true }, kinds: ['event'] }).records.map((record: any) => record.objectId), [countyEvent]);
  assert.deepEqual(store.readWorldMemoryRecordsInHierarchyScope({ scope: { objectId: country, includeDescendants: true }, relationTypes: ['located_at'] }).records.map((record: any) => record.objectId), [countyEvent]);

  // ---- Neural Map clustering: current parents of many nodes at once.
  const parents = store.readWorldMemoryHierarchyParents([city, county, cityArticle]);
  assert.deepEqual(parents.parents[city].map((item: any) => [item.parentId, item.scheme]).sort(), [[county, 'placement'], [region, 'admin']].sort());
  assert.deepEqual(parents.parents[county].map((item: any) => item.parentId), [region]);
  assert.equal(parents.parents[cityArticle], undefined, 'records without parents are absent, not empty clusters');

  // ---- Stock Desk: issuer, its group and the instruments each one issues.
  const holding = object('holding', 'entity', 'organization', 'Synthetic Holdings'), subsidiary = object('subsidiary', 'entity', 'organization', 'Synthetic Subsidiary');
  const division = object('division', 'entity', 'organization', 'Synthetic Division');
  link(subsidiary, holding, 'corporate_control', { ownershipShare: 1 });
  link(division, subsidiary, 'organization', { level: 'division' });
  const holdingStock = object('stock-holding', 'entity', 'market_instrument', 'SYNH'), subsidiaryBond = object('bond-subsidiary', 'entity', 'market_instrument', 'SYNS 2031');
  link(holdingStock, holding, 'instrument_issuer');
  relate(subsidiaryBond, subsidiary, 'issued_by');
  const issuerOnly = store.readWorldMemoryIssuerFamily(holding);
  assert.deepEqual(issuerOnly.instruments.map((item: any) => item.instrumentId), [holdingStock], 'the issuer alone by default');
  const group = store.readWorldMemoryIssuerFamily(holding, { includeSubsidiaries: true });
  assert.deepEqual(group.organizations.map((org: any) => org.objectId).sort(), sorted(holding, subsidiary, division));
  assert.deepEqual(group.instruments.map((item: any) => [item.instrumentId, item.issuerId, item.scheme]).sort(),
    [[holdingStock, holding, 'instrument_issuer'], [subsidiaryBond, subsidiary, null]].sort(), 'scheme-less Stock Desk issuer links still count, labelled');
  const subsidiaryNews = object('article-subsidiary', 'evidence', 'news_article', 'Contract award for the rail division');
  relate(subsidiaryNews, division, 'mentions');
  const issuerLink = { symbol: 'SYNH', instrument: { objectId: holdingStock, label: 'SYNH' }, issuer: { objectId: holding, label: 'Synthetic Holdings', basis: 'fixture' }, identifiers: {} as any };
  const db = store.db;
  assert.equal(readIssuerNews(db, issuerLink).some(news => news.objectId === subsidiaryNews), false, 'issuer news stays the issuer’s own by default');
  const withGroup = readIssuerNews(db, issuerLink, '', 30, { includeSubsidiaries: true }).find(news => news.objectId === subsidiaryNews);
  assert.equal(withGroup?.viaObjectId, division, 'opt-in group news names the organisation it is linked to');
  assert.match(withGroup!.basis, /Synthetic Division/);

  // ---- HTTP routes: shapes, error codes and the generic PATCH guard.
  const app = express();
  app.use(express.json());
  const pass = (_req: any, _res: any, next: any) => next();
  registerWorldMemoryHierarchyRoutes(app, store, pass, pass);
  server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, url: string, body?: unknown) => {
    const response = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() as any };
  };
  const state = await call('GET', '/api/world-memory/hierarchy/state');
  assert.equal(state.body.ready, true);
  const inspector = await call('GET', `/api/world-memory/hierarchy/objects/${region}`);
  assert.deepEqual(inspector.body.parents.links.map((item: any) => item.parentId), [country]);
  const down = await call('GET', `/api/world-memory/hierarchy/objects/${country}/descendants?schemes=admin&level=district`);
  assert.deepEqual(down.body.nodes.map((node: any) => node.objectId), [county], 'drill-down by level over HTTP');
  const cycle = await call('POST', '/api/world-memory/hierarchy/links', { childId: country, parentId: city, scheme: 'admin', basis: 'registry', originSourceId: registry });
  assert.deepEqual([cycle.status, cycle.body.code], [409, 'hierarchy_cycle']);
  assert.equal(cycle.body.path[0], country, 'the refusal names the path');
  const scope = await call('POST', '/api/world-memory/hierarchy/scope', { objectId: region, includeDescendants: { families: 'place' } });
  assert.deepEqual(scope.body.objectIds.slice().sort(), sorted(region, county, city));
  const scopedRecords = await call('POST', '/api/world-memory/hierarchy/scope/records', { objectId: region, includeDescendants: true, kinds: ['evidence'] });
  assert.deepEqual(scopedRecords.body.records.map((record: any) => record.objectId).sort(), sorted(cityArticle, regionArticle));
  const unknownFamily = await call('GET', `/api/world-memory/hierarchy/objects/${country}/descendants?families=planets`);
  assert.equal(unknownFamily.status, 400);
  const edge = inspector.body.parents.links[0].relationId;
  const reviewed = await call('POST', `/api/world-memory/hierarchy/links/${edge}/review`, { decision: 'accept' });
  assert.equal(reviewed.status, 200);
  // A connector agent key is refused even where the shared guards pass it: these reads skip per-key read policy.
  for (const [method, url] of [['GET', `/api/world-memory/hierarchy/objects/${region}`], ['POST', '/api/world-memory/hierarchy/links']] as const) {
    const refused = await fetch(base + url, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer gek_v1.test-key' }, body: method === 'POST' ? JSON.stringify({ childId: city, parentId: region, scheme: 'admin', basis: 'operator' }) : undefined });
    assert.equal(refused.status, 403, `${method} ${url} refuses a connector agent key`);
  }
  console.log('Hierarchy consumers: record detail, scoped records, parents per node, issuer family, issuer news and routes read the shared contract.');
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  store.close(); fs.rmSync(root, { recursive: true, force: true });
}
