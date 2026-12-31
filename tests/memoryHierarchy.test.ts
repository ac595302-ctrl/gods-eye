import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Sub-entity hierarchy contract (docs/UNIFIED_MEMORY_HIERARCHY_2026-11-27.md). Synthetic, isolated fixture: no
// operator data, no network, no model. Every expectation below is written out by hand from the fixture's edges,
// not computed by the code under test.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-hierarchy-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'hierarchy-disposable-world-memory-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const dbPath = path.join(root, 'memory.sqlite');
let store = new IntelRuntimeStore(dbPath) as any;

const source = (id: string, title: string) => store.ingestWorldMemoryPacket({ id, title, sourceApp: 'unified-memory', sourceKind: 'file_import', scopeKey: 'hierarchy-fixture',
  text: title, sensitivity: 'public' }, { materializeCanonical: false }).source.id as string;
const registry = source('wm_fixture_registry', 'Synthetic place registry');
const article = source('wm_fixture_article', 'Synthetic article naming El Paso as a Texas city');
const place = (key: string, label: string, subtype: string) => store.upsertWorldMemoryObject({ canonicalKey: 'registry:fixture:' + key, kind: 'location', subtype, displayLabel: label, identifiers: { fixture: key } }, { sourceId: registry }).id as string;
const org = (key: string, label: string, subtype = 'organization') => store.upsertWorldMemoryObject({ canonicalKey: 'fixture-org:' + key, kind: 'entity', subtype, displayLabel: label }, { sourceId: registry }).id as string;

const us = place('us', 'United States', 'country'), mexico = place('mx', 'Mexico', 'country');
const texas = place('tx', 'Texas', 'region'), oklahoma = place('ok', 'Oklahoma', 'region');
const travis = place('travis', 'Travis County', 'county'), harris = place('harris', 'Harris County', 'county'), fortBend = place('fortbend', 'Fort Bend County', 'county');
const austin = place('austin', 'Austin', 'locality'), houston = place('houston', 'Houston', 'locality'), elPaso = place('elpaso', 'El Paso', 'locality');
const greaterHouston = place('metro-houston', 'Greater Houston', 'metro_area'), gulfCoast = place('gulf', 'Gulf Coast', 'economic_zone');

const link = (childId: string, parentId: string, scheme: string, extra: Record<string, unknown> = {}) =>
  store.linkWorldMemoryHierarchy({ childId, parentId, scheme, originSourceId: registry, basis: 'registry', ...extra });
const ids = (nodes: Array<{ objectId: string }>) => nodes.map(node => node.objectId).sort();
const sorted = (...values: string[]) => [...values].sort();
const descendants = (id: string, options: Record<string, unknown> = {}) => store.readWorldMemoryHierarchyDescendants(id, options);
const ancestors = (id: string, options: Record<string, unknown> = {}) => store.readWorldMemoryHierarchyAncestors(id, options);
const rejects = (fn: () => unknown, code: string, message: string) => assert.throws(fn, (error: any) => error.code === code, message);

try {
  // ---- Writing edges: windows, levels, multiple parents of one scheme, groupings.
  const texasInMexico = link(texas, mexico, 'admin', { validFrom: '1821', validTo: '1836-03-02', level: 'region' }).relation.id;
  link(texas, us, 'admin', { validFrom: '1845-12-29', level: 'region' });
  link(oklahoma, us, 'admin', { validFrom: '1907-11-16', level: 'region' });
  for (const county of [travis, harris, fortBend]) link(county, texas, 'admin', { level: 'district' });
  const austinAdmin = link(austin, texas, 'admin', { level: 'locality' }).relation.id;
  link(austin, travis, 'placement', { level: 'locality' });
  link(houston, texas, 'admin', { level: 'locality' });
  link(houston, harris, 'placement');
  link(houston, fortBend, 'placement');
  link(harris, greaterHouston, 'grouping');
  link(fortBend, greaterHouston, 'grouping');
  link(harris, gulfCoast, 'grouping');
  const elPasoEdge = store.linkWorldMemoryHierarchy({ childId: elPaso, parentId: texas, scheme: 'admin', originSourceId: article, basis: 'source_assertion', level: 'locality',
    evidence: [{ field: 'summary', quote: 'El Paso, Texas' }] }).relation.id;
  assert.equal(store.readWorldMemoryHierarchyState().ready, true, 'the writer refreshes the closure in its own transaction');

  // ---- Cycles are refused, in any family, and name the path.
  rejects(() => link(us, texas, 'admin'), 'hierarchy_cycle', 'a country cannot be part of its own state');
  rejects(() => link(texas, austin, 'placement'), 'hierarchy_cycle', 'placement composes with admin in the place family');
  const gov = org('gov', 'Synthetic Government'), ministry = org('ministry', 'Synthetic Ministry'), agency = org('agency', 'Synthetic Agency');
  link(ministry, gov, 'organization', { level: 'ministry' });
  link(agency, ministry, 'organization', { level: 'agency' });
  rejects(() => link(gov, agency, 'organization'), 'hierarchy_cycle', 'three-step organisation cycle');
  assert.throws(() => link(gov, agency, 'corporate_control'), (error: any) => error.code === 'hierarchy_cycle' && error.path.length === 4, 'cycle across schemes of one family, with its path');
  rejects(() => link(texas, texas, 'admin'), 'hierarchy_self_link', 'self link');

  // ---- Single parent per scheme at one time; a competing claim is refused or kept as disputed.
  rejects(() => link(texas, mexico, 'admin'), 'hierarchy_parent_conflict', 'an open-ended second country overlaps the current one');
  const disputed = link(texas, mexico, 'admin', { onConflict: 'dispute', validFrom: '2020' });
  assert.equal(disputed.disputed, true);
  assert.equal(disputed.relation.metadata.hierarchy.competingParentRelationId !== null, true, 'the disputed edge names its competitor');
  assert.deepEqual(ids(ancestors(texas).nodes), [us], 'disputed edges stay out of the closure');
  const withDisputed = ancestors(texas, { includeDisputed: true });
  assert.deepEqual(ids(withDisputed.nodes), sorted(us, mexico));
  assert.equal(withDisputed.closure, 'recursive_fallback');
  assert.equal(withDisputed.nodes.find((node: any) => node.objectId === mexico).disputed, true, 'and are labelled disputed when asked for');
  // Non-overlapping windows are history, not a conflict.
  assert.deepEqual(ids(ancestors(texas, { asOf: '1830-06-01' }).nodes), [mexico], 'as of 1830 Texas was part of Mexico');
  assert.deepEqual(ids(ancestors(texas, { asOf: '1840-01-01' }).nodes), [], 'between 1836 and 1845 Texas had no admin parent in this fixture');
  assert.deepEqual(ids(ancestors(texas, { asOf: '1900' }).nodes), [us]);
  // Multiple parents where the scheme allows them.
  const houstonUp = ancestors(houston);
  assert.deepEqual(ids(houstonUp.nodes), sorted(texas, harris, fortBend, us), 'closure paths never mix families: Houston is not a grouping member');
  assert.equal(houstonUp.nodes.find((node: any) => node.objectId === us).depth, 2, 'shortest path: Houston -> Texas -> US');
  assert.deepEqual(ids(ancestors(harris, { families: ['grouping'] }).nodes), sorted(greaterHouston, gulfCoast), 'one county, two overlapping groupings');
  const metro = store.expandWorldMemoryHierarchyScope({ objectId: greaterHouston, includeDescendants: { families: ['grouping', 'place'], composeFamilies: true } });
  assert.deepEqual([...metro.objectIds].sort(), sorted(greaterHouston, harris, fortBend, houston), 'composed scope: member counties, then the places within them');
  assert.deepEqual(metro.matches.find((match: any) => match.objectId === houston).schemes, ['grouping', 'placement']);
  assert.deepEqual([...store.expandWorldMemoryHierarchyScope({ objectId: greaterHouston, includeDescendants: true }).objectIds].sort(), sorted(greaterHouston, harris, fortBend),
    'without composition a scope stays in each family');

  // ---- Descendant scope reads are explicit and labelled.
  const alone = store.expandWorldMemoryHierarchyScope({ objectId: texas });
  assert.deepEqual(alone.objectIds, [texas], 'a scope is the record alone by default');
  const scoped = store.expandWorldMemoryHierarchyScope({ objectId: texas, includeDescendants: { families: ['place'] } });
  assert.deepEqual([...scoped.objectIds].sort(), sorted(texas, travis, harris, fortBend, austin, houston, elPaso));
  assert.equal(scoped.closure, 'index');
  const austinMatch = scoped.matches.find((match: any) => match.objectId === austin);
  assert.deepEqual([austinMatch.via, austinMatch.depth, austinMatch.ancestorId], ['descendant', 1, texas]);
  assert.equal(scoped.matches.find((match: any) => match.objectId === texas).via, 'self');
  assert.deepEqual(ids(descendants(us, { schemes: ['admin'] }).nodes), sorted(texas, oklahoma, travis, harris, fortBend, austin, houston, elPaso));
  assert.deepEqual(ids(descendants(us, { schemes: ['admin'], level: 'district' }).nodes), sorted(travis, harris, fortBend), 'drill-down by level');
  assert.deepEqual(ids(descendants(us, { maxDepth: 1 }).nodes), sorted(texas, oklahoma));
  assert.deepEqual(ids(descendants(greaterHouston).nodes), sorted(harris, fortBend), 'a grouping lists its members');
  assert.deepEqual(ids(descendants(mexico, { asOf: '1830' }).nodes), sorted(texas, travis, harris, fortBend, austin, houston, elPaso),
    'as-of reads apply each edge window (the fixture states no county dates)');

  // ---- Closure updates on remove, withdrawal, restore, object deletion and writes that bypass the writer.
  store.deleteWorldMemoryRelation(austinAdmin, 'fixture_remove');
  assert.equal(ids(descendants(us, { schemes: ['admin'] }).nodes).includes(austin), false, 'removing the admin edge removes Austin from the admin tree');
  assert.equal(ids(descendants(texas).nodes).includes(austin), true, 'but Austin is still placed within Travis County, Texas');
  const austinUp = ancestors(austin).nodes.find((node: any) => node.objectId === texas);
  assert.deepEqual([austinUp.depth, austinUp.schemes], [2, ['admin', 'placement']], 'the remaining path is labelled with both schemes');
  store.deleteWorldMemorySource(article, { reason: 'fixture_withdrawal' });
  assert.equal(store.getWorldMemoryRelation(elPasoEdge)?.deletedAt ? true : !store.getWorldMemoryRelation(elPasoEdge), true, 'the edge goes with its only source');
  assert.equal(ids(descendants(texas).nodes).includes(elPaso), false, 'withdrawal removes El Paso from Texas');
  store.restoreWorldMemorySource(article);
  assert.equal(ids(descendants(texas).nodes).includes(elPaso), true, 'restoring the source restores the link');
  store.deleteWorldMemoryObject(harris, { reason: 'fixture_delete' });
  assert.deepEqual(ids(ancestors(houston, { families: ['place'] }).nodes), sorted(texas, fortBend, us), 'a deleted parent leaves the closure');
  assert.deepEqual(ids(descendants(gulfCoast).nodes), [], 'and its groupings lose it');
  // A writer outside the hierarchy module (direct SQL, as a migration or merge would do) is still observed.
  const oklahomaEdge = store.readWorldMemoryHierarchyLinks(oklahoma, { direction: 'parents' }).links[0].relationId;
  (store as any).db.prepare('UPDATE intel_world_memory_relations SET deleted_at = ?, revision = revision + 1 WHERE id = ?').run(new Date().toISOString(), oklahomaEdge);
  assert.equal(store.readWorldMemoryHierarchyState().dirty > 0, true, 'the trigger queued the child');
  assert.equal(ids(descendants(us, { maxDepth: 1 }).nodes).includes(oklahoma), false, 'the next read applies the queue');
  (store as any).db.prepare('UPDATE intel_world_memory_relations SET deleted_at = NULL, revision = revision + 1 WHERE id = ?').run(oklahomaEdge);

  // ---- Closing and reviewing.
  const ownedBy = org('owner', 'Synthetic Holding'), sub = org('sub', 'Synthetic Subsidiary'), buyer = org('buyer', 'Synthetic Buyer');
  const control = link(sub, ownedBy, 'corporate_control', { validFrom: '2001', ownershipShare: 0.8 }).relation.id;
  store.closeWorldMemoryHierarchyLink({ relationId: control, validTo: '2015-06-30', reason: 'sold' });
  link(sub, buyer, 'corporate_control', { validFrom: '2015-06-30' });
  assert.deepEqual(ids(ancestors(sub, { asOf: '2010' }).nodes), [ownedBy]);
  assert.deepEqual(ids(ancestors(sub).nodes), [buyer], 'the successor link is a new edge; the old one keeps its history');
  assert.equal(store.readWorldMemoryHierarchyLinks(sub, { direction: 'parents', includeHistory: true }).links.length, 2);
  assert.equal(store.readWorldMemoryHierarchyLinks(sub, { direction: 'parents' }).links.length, 1, 'current links only by default');
  rejects(() => store.reviewWorldMemoryHierarchyLink({ relationId: disputed.relation.id, decision: 'accept' }), 'hierarchy_parent_conflict', 'accepting a disputed edge re-checks the single-parent rule');
  store.reviewWorldMemoryHierarchyLink({ relationId: disputed.relation.id, decision: 'reject', reason: 'fixture' });
  assert.deepEqual(ids(ancestors(texas, { includeDisputed: true }).nodes), [us], 'a rejected claim is gone from every read');

  // ---- Endpoint rules: identity distinctions stay.
  const person = org('person', 'Synthetic Person', 'person');
  rejects(() => link(person, gov, 'organization'), 'hierarchy_invalid_endpoint', 'a person is affiliated, not a part');
  const instrument = store.upsertWorldMemoryObject({ canonicalKey: 'fixture-instrument:SYN', kind: 'entity', subtype: 'market_instrument', displayLabel: 'SYN' }, { sourceId: registry }).id;
  link(instrument, ownedBy, 'instrument_issuer');
  rejects(() => link(ownedBy, instrument, 'instrument_issuer'), 'hierarchy_invalid_endpoint', 'an issuer is not issued by its instrument');
  rejects(() => link(gov, us, 'admin'), 'hierarchy_invalid_endpoint', 'an organisation is not an administrative division');
  rejects(() => store.linkWorldMemoryHierarchy({ childId: travis, parentId: us, scheme: 'placement', basis: 'source_assertion' }), 'hierarchy_source_required', 'no source, no link');
  rejects(() => link(travis, us, 'admin_region'), 'hierarchy_unknown_scheme', 'unregistered scheme');
  // A relation named part_of without a scheme (for example a model-labelled connection) is not a hierarchy edge.
  store.upsertWorldMemoryRelation({ sourceObjectId: mexico, targetObjectId: us, relationType: 'part_of', originSourceId: registry });
  assert.equal(ids(descendants(us).nodes).includes(mexico), false, 'scheme-less relations never enter the closure');

  // ---- Roll-up: additive only, partition only, declared coverage only, level-consistent; no double counting.
  rejects(() => store.declareWorldMemoryHierarchyCoverage({ parentId: greaterHouston, scheme: 'grouping', expectedCount: 2, sourceId: registry }), 'hierarchy_not_partition', 'groupings take no coverage');
  const population = { key: 'population', unit: 'persons', period: '2020', aggregation: 'additive' as const };
  const value = (objectId: string, amount: number, extra: Record<string, unknown> = {}) => ({ objectId, value: amount, unit: 'persons', period: '2020', sourceId: registry, ...extra });
  assert.equal(store.rollupWorldMemoryHierarchy({ parentId: us, scheme: 'admin', measure: population, values: [value(texas, 29), value(oklahoma, 4)] }).status, 'no_coverage');
  store.declareWorldMemoryHierarchyCoverage({ parentId: us, scheme: 'admin', childLevel: 'region', expectedCount: 2, sourceId: registry, asOf: '2020' });
  const total = store.rollupWorldMemoryHierarchy({ parentId: us, scheme: 'admin', measure: population, values: [value(texas, 29), value(oklahoma, 4), value(us, 331)] });
  assert.deepEqual([total.status, total.value, total.childCount], ['complete', 33, 2], 'sum of the declared children only');
  assert.equal(total.parentValue.value, 331, 'the parent keeps its own value beside the derived total');
  assert.equal(store.rollupWorldMemoryHierarchy({ parentId: us, scheme: 'admin', measure: population, values: [value(texas, 29)] }).status, 'incomplete');
  assert.equal(store.rollupWorldMemoryHierarchy({ parentId: us, scheme: 'admin', measure: population, values: [value(texas, 29), value(oklahoma, 4, { unit: 'thousand persons' })] }).status, 'unit_mismatch');
  assert.equal(store.rollupWorldMemoryHierarchy({ parentId: us, scheme: 'admin', measure: { key: 'unemployment_rate', unit: '%', period: '2020', aggregation: 'non_additive' }, values: [] }).status, 'not_additive');
  assert.equal(store.rollupWorldMemoryHierarchy({ parentId: greaterHouston, scheme: 'grouping', measure: population, values: [] }).status, 'not_partition',
    'Harris County is in two groupings; groupings never sum, so it is never counted twice');
  // A city linked straight to the country is not one of the regions the coverage counts.
  link(place('dc', 'Synthetic District', 'locality'), us, 'admin', { level: 'locality' });
  assert.equal(store.rollupWorldMemoryHierarchy({ parentId: us, scheme: 'admin', measure: population, values: [value(texas, 29), value(oklahoma, 4)] }).value, 33);
  // As of 1900 Oklahoma was not yet a state, so the 2-region coverage no longer matches.
  assert.equal(store.rollupWorldMemoryHierarchy({ parentId: us, scheme: 'admin', measure: { ...population, period: '1900' },
    values: [value(texas, 3, { period: '1900' })] }).status, 'incomplete');

  // ---- Admission linking: by identifier only; unknown parents stay unresolved.
  const lonely = place('lonely', 'Texas', 'locality');
  const outcomes = store.linkAdmittedWorldMemoryHierarchy([
    { childId: lonely, parent: { identifier: { namespace: 'fixture', value: 'missing-parent' } }, scheme: 'admin', sourceId: registry, basis: 'registry' },
    { childId: lonely, parent: { identifier: { namespace: 'nonsense namespace', value: 'x' } }, scheme: 'admin', sourceId: registry, basis: 'registry' },
  ]);
  assert.deepEqual(outcomes.map((outcome: any) => outcome.status), ['unresolved', 'unresolved']);
  assert.equal(ids(ancestors(lonely).nodes).length, 0, 'a same-named record is never used as the parent');
  assert.equal(store.getWorldMemoryObject(lonely).metadata.hierarchyCandidates.length, 2, 'the claims are kept as candidates for review');
  const okCity = place('okc', 'Synthetic Oklahoma City', 'locality');
  store.upsertWorldMemoryObject({ canonicalKey: 'registry:geonames:4544349', kind: 'location', subtype: 'region', displayLabel: 'Synthetic registry region' }, { sourceId: registry });
  const [resolved] = store.linkAdmittedWorldMemoryHierarchy([{ childId: okCity, parent: { identifier: { namespace: 'geonames', value: '4544349' } }, scheme: 'admin', sourceId: registry, basis: 'registry', level: 'locality' }]);
  assert.equal(resolved.status, 'linked', 'a registry identifier resolves through its canonical key');

  // ---- The index agrees with the edge walk for every record (two independent read paths).
  const db = (store as any).db;
  const everyId = (db.prepare('SELECT DISTINCT source_object_id id FROM intel_world_memory_relations WHERE hierarchy_scheme IS NOT NULL UNION SELECT DISTINCT target_object_id FROM intel_world_memory_relations WHERE hierarchy_scheme IS NOT NULL').all() as any[]).map(row => row.id);
  const { walkHierarchy } = await import('../src/platform/memory/server/hierarchy/hierarchyClosure');
  const { HIERARCHY_FAMILIES } = await import('../src/shared/memoryHierarchy');
  for (const id of everyId) {
    const fromIndex = descendants(id).nodes.map((node: any) => `${node.objectId}@${node.depth}`).sort();
    const walked = [...walkHierarchy(db, { startId: id, direction: 'down', families: HIERARCHY_FAMILIES, asOf: new Date().toISOString() }).found]
      .filter(([objectId]) => store.getWorldMemoryObject(objectId)).map(([objectId, entry]) => `${objectId}@${entry.depth}`).sort();
    assert.deepEqual(fromIndex, walked, 'index and walk agree below ' + id);
  }

  // ---- Restart and restore.
  const before = ids(descendants(us).nodes);
  store.close();
  store = new IntelRuntimeStore(dbPath) as any;
  assert.equal(store.readWorldMemoryHierarchyState().ready, true);
  assert.deepEqual(ids(descendants(us).nodes), before, 'restart keeps the same answer');
  const restorePath = path.join(root, 'restored.sqlite');
  await (store as any).db.backup(restorePath);
  store.close();
  const Database = (await import('better-sqlite3')).default;
  const copy = new Database(restorePath);
  copy.prepare('DELETE FROM intel_world_memory_hierarchy_closure').run();
  copy.prepare("UPDATE intel_world_memory_hierarchy_state SET contract_version = 'memory-hierarchy-v0'").run();
  copy.close();
  store = new IntelRuntimeStore(restorePath) as any;
  assert.equal(store.readWorldMemoryHierarchyState().ready, true, 'a restored copy from another contract version is rebuilt on open');
  assert.deepEqual(ids(descendants(us).nodes), before, 'and gives the same answer');
  console.log('Hierarchy: cycles, single and multiple parents, windows, disputes, closure maintenance, scope, roll-up, admission and restore behave as contracted.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
