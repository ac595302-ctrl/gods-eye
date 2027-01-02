import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Closure maintenance under writers other than the hierarchy writer, and the GeoNames registry importer.
// Synthetic, isolated fixture; expectations are written out by hand.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-hierarchy-closure-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world'), GODS_EYE_WORLD_MEMORY_KEY: 'hierarchy-closure-disposable-key' });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const closure = await import('../src/platform/memory/server/hierarchy/hierarchyClosure');
const reads = await import('../src/platform/memory/server/hierarchy/hierarchyRead');
const { parseGeoNames, seedGeoNamesHierarchy } = await import('../src/platform/memory/server/hierarchy/geonamesSeed');
const Database = (await import('better-sqlite3')).default;
const dbPath = path.join(root, 'memory.sqlite');
const store = new IntelRuntimeStore(dbPath) as any;
const db = store.db;
const registry = store.ingestWorldMemoryPacket({ id: 'wm_closure_registry', title: 'Synthetic registry', sourceApp: 'unified-memory', sourceKind: 'file_import', scopeKey: 'closure-fixture',
  text: 'Synthetic registry', sensitivity: 'public' }, { materializeCanonical: false }).source.id;
const place = (key: string, label: string, subtype = 'region') => store.upsertWorldMemoryObject({ canonicalKey: 'registry:fixture:' + key, kind: 'location', subtype, displayLabel: label }, { sourceId: registry }).id as string;
const org = (key: string, label: string) => store.upsertWorldMemoryObject({ canonicalKey: 'fixture-org:' + key, kind: 'entity', subtype: 'organization', displayLabel: label }, { sourceId: registry }).id as string;
const link = (childId: string, parentId: string, scheme: string, extra: Record<string, unknown> = {}) =>
  store.linkWorldMemoryHierarchy({ childId, parentId, scheme, originSourceId: registry, basis: 'registry', ...extra });
const below = (id: string, options: Record<string, unknown> = {}) => store.readWorldMemoryHierarchyDescendants(id, options).nodes.map((node: any) => node.objectId).sort();
const above = (id: string, options: Record<string, unknown> = {}) => store.readWorldMemoryHierarchyAncestors(id, options).nodes.map((node: any) => node.objectId).sort();
const sorted = (...values: string[]) => [...values].sort();

try {
  // ---- A merge rewires through the generic upsert; the hierarchy scheme, window and key survive it.
  const country = place('country', 'Synthetic Country', 'country'), region = place('region', 'Synthetic Region');
  const town = place('town', 'Synthetic Town', 'locality'), duplicateTown = place('town-dup', 'Synthetic Town (duplicate record)', 'locality');
  link(region, country, 'admin', { validFrom: '1990' });
  link(duplicateTown, region, 'admin', { validFrom: '2001-05', level: 'locality' });
  assert.deepEqual(above(duplicateTown), sorted(region, country));
  store.mergeWorldMemoryObjects({ primaryObjectId: town, secondaryObjectId: duplicateTown, reason: 'fixture duplicate' });
  const rewired = db.prepare(`SELECT hierarchy_scheme, valid_from, relation_key, epistemic_status FROM intel_world_memory_relations WHERE source_object_id = ? AND hierarchy_scheme IS NOT NULL`).get(town);
  assert.deepEqual([rewired.hierarchy_scheme, rewired.valid_from, rewired.epistemic_status], ['admin', '2001-05-01', 'observed'], 'scheme, window and review state survive the merge');
  assert.equal(rewired.relation_key, `hierarchy:admin:${town}:${region}:2001-05-01`);
  assert.deepEqual(above(town), sorted(region, country), 'the surviving record takes over the place in the tree');
  assert.deepEqual(below(region), [town], 'the merged-away record is gone from the closure');
  // A merge that gives one child two accepted parents keeps the rewired edge reviewable.
  const otherRegion = place('region-2', 'Synthetic Second Region'), village = place('village', 'Synthetic Village', 'locality'), villageDup = place('village-dup', 'Synthetic Village (dup)', 'locality');
  link(otherRegion, country, 'admin');
  link(village, region, 'admin');
  link(villageDup, otherRegion, 'admin');
  store.mergeWorldMemoryObjects({ primaryObjectId: village, secondaryObjectId: villageDup, reason: 'fixture duplicate' });
  const villageLinks = store.readWorldMemoryHierarchyLinks(village, { direction: 'parents' }).links;
  assert.deepEqual(villageLinks.map((item: any) => [item.parentId, item.disputed]).sort(), [[region, false], [otherRegion, true]].sort(), 'the second parent is disputed, not silently accepted');
  assert.deepEqual(above(village), sorted(region, country));

  // ---- Hard deletion cascades through the foreign key; the delete trigger still records the child.
  const temporary = place('temporary', 'Synthetic Temporary Region'), hamlet = place('hamlet', 'Synthetic Hamlet', 'locality');
  link(temporary, country, 'admin');
  link(hamlet, temporary, 'admin');
  assert.deepEqual(above(hamlet), sorted(temporary, country));
  db.prepare('DELETE FROM intel_world_memory_objects WHERE id = ?').run(temporary);
  assert.deepEqual(above(hamlet), [], 'cascade-deleted edge leaves the closure');
  assert.equal(below(country).includes(temporary), false);

  // ---- Above the incremental cap the index is rebuilt whole, with the same answer.
  const holding = org('holding', 'Synthetic Holding');
  const units = Array.from({ length: 8 }, (_, index) => org('unit-' + index, 'Synthetic Unit ' + index));
  units.forEach((unit, index) => link(unit, index === 0 ? holding : units[index - 1], 'organization'));
  db.prepare("UPDATE intel_world_memory_relations SET valid_to = '2000-01-01', revision = revision + 1 WHERE source_object_id = ? AND hierarchy_scheme = 'organization'").run(units[0]);
  const refresh = closure.refreshHierarchyClosure(db, { incrementalRowCap: 3 });
  assert.deepEqual([refresh.mode, refresh.status], ['deferred', 'stale'], 'a change touching more rows than the cap never rebuilds inside the write');
  const staleRead = store.readWorldMemoryHierarchyDescendants(holding, { asOf: '1999' });
  assert.deepEqual([staleRead.closure, staleRead.nodes.length], ['recursive_fallback', 8], 'while stale, reads use the labelled walk and stay correct');
  const sliced = await closure.rebuildHierarchyClosureInSlices(db, { sliceNodes: 2 });
  assert.equal(sliced!.status, 'ready');
  assert.equal(sliced!.slices > 3, true, 'the rebuild ran in several small transactions');
  assert.equal(store.readWorldMemoryHierarchyDescendants(holding).closure, 'index');
  assert.deepEqual(below(holding), [], 'the closed link cuts the whole chain off the holding');
  assert.deepEqual(below(holding, { asOf: '1999' }), sorted(...units), 'and as of 1999 the chain was under it');
  assert.equal(store.readWorldMemoryHierarchyAncestors(units[7], { asOf: '1999' }).nodes.find((node: any) => node.objectId === holding).depth, 8);

  // The initial plan also yields. Close the chain during a rebuild, after the old dirty queue was cleared.
  // It must remain visible to the final incremental drain, and a persisted building state must recover after reopen.
  db.prepare("UPDATE intel_world_memory_relations SET valid_to = NULL WHERE source_object_id = ? AND hierarchy_scheme = 'organization'").run(units[0]);
  closure.refreshHierarchyClosure(db, { incrementalRowCap: 3 });
  let wroteDuringBuild = false;
  const changed = await closure.rebuildHierarchyClosureInSlices(db, { sliceNodes: 2, pause: async () => {
    if (wroteDuringBuild || closure.readHierarchyClosureState(db).families.every(family => family.status !== 'building')) return;
    wroteDuringBuild = true;
    assert.throws(() => closure.rebuildHierarchyClosure(db), /already rebuilding/);
    db.prepare("UPDATE intel_world_memory_relations SET valid_to = '2020-01-01' WHERE source_object_id = ? AND hierarchy_scheme = 'organization'").run(units[0]);
    assert.equal(closure.refreshHierarchyClosure(db).status, 'building');
  } });
  assert.equal(wroteDuringBuild, true);
  assert.equal(changed!.status, 'ready');
  assert.deepEqual(below(holding, { asOf: '2021' }), []);
  assert.deepEqual(below(holding, { asOf: '2019' }), sorted(...units));
  db.prepare("UPDATE intel_world_memory_hierarchy_state SET status='building'").run();
  assert.equal(closure.hierarchyClosureNeedsBackgroundRebuild(db), true, 'interrupted rebuilds are eligible for recovery');
  await closure.rebuildHierarchyClosureInSlices(db, { sliceNodes: 2 });
  assert.equal(closure.readHierarchyClosureState(db).ready, true);

  // ---- A cycle written by a path that bypasses the writer never loops; its records are listed.
  const left = org('left', 'Synthetic Left'), right = org('right', 'Synthetic Right'), underLeft = org('under-left', 'Synthetic Under Left');
  link(underLeft, left, 'organization');
  const insert = db.prepare(`INSERT INTO intel_world_memory_relations (id, relation_key, source_object_id, target_object_id, relation_type, direction, label, status, created_at, updated_at, hierarchy_scheme, epistemic_status)
    VALUES (?, ?, ?, ?, 'part_of', 'directed', 'part of', 'draft', ?, ?, 'organization', 'asserted')`);
  const at = new Date().toISOString();
  insert.run('wmrel_fixture_cycle_a', 'fixture-cycle-a', left, right, at, at);
  insert.run('wmrel_fixture_cycle_b', 'fixture-cycle-b', right, left, at, at);
  const cycleRefresh = closure.refreshHierarchyClosure(db);
  assert.deepEqual([...cycleRefresh.cycleObjectIds].sort(), sorted(left, right, underLeft), 'records on or below the cycle are listed');
  assert.deepEqual(above(underLeft), [], 'and get no closure rows');
  assert.equal(closure.readHierarchyClosureState(db).families.find((family: any) => family.family === 'organization').detail.cycleCount, 3);
  db.prepare("DELETE FROM intel_world_memory_relations WHERE id IN ('wmrel_fixture_cycle_a','wmrel_fixture_cycle_b')").run();
  assert.deepEqual(above(underLeft), [left], 'removing the cycle restores the record below it');

  // ---- A read-only connection never writes: with a pending queue it answers from the labelled walk.
  db.prepare('UPDATE intel_world_memory_relations SET valid_to = NULL, revision = revision + 1 WHERE source_object_id = ? AND hierarchy_scheme = ?').run(units[0], 'organization');
  const readonly = new Database(dbPath, { readonly: true, fileMustExist: true });
  const readOwner = { db: readonly, writable: false, graphRevision: () => 0 };
  const fallback = reads.readHierarchyDescendants(readOwner as any, holding);
  assert.equal(fallback.closure, 'recursive_fallback');
  assert.deepEqual(fallback.nodes.map((node: any) => node.objectId).sort(), sorted(...units), 'the walk sees the reopened link before the index does');
  assert.equal(Number(readonly.prepare('SELECT count(*) n FROM intel_world_memory_hierarchy_dirty').get().n) > 0, true, 'and left the queue for the writer');
  readonly.close();
  assert.deepEqual(below(holding), sorted(...units), 'the writable store applies the queue on its next read');

  // ---- GeoNames registry importer, on a synthetic extract in the registry's file format.
  const countryInfo = ['#ISO\tISO3\tISO-Numeric\tfips\tCountry\tCapital\tArea\tPopulation\tContinent\ttld\tCurrencyCode\tCurrencyName\tPhone\tPostal\tRegex\tLanguages\tgeonameid\tneighbours\tEquivalentFipsCode',
    'ZZ\tZZZ\t999\tZZ\tSynthetic Republic\tSynthetic Capital\t1000\t5000000\tEU\t.zz\tZZD\tDollar\t999\t\t\tzz\t9900001\t\t',
    'ZY\tZZY\t998\tZY\tSynthetic Islands\t\t10\t5000\tOC\t.zy\tZZD\tDollar\t998\t\t\tzz\t9900002\t\t'].join('\n');
  const admin1 = ['ZZ.01\tNorth Synthetic\tNorth Synthetic\t9900011', 'ZZ.02\tSouth Synthetic\tSouth Synthetic\t9900012', 'XX.01\tNot In Extract\tNot In Extract\t9900099'].join('\n');
  const city = (id: string, name: string, cc: string, a1: string, pop: number) => [id, name, name, '', '10.0', '20.0', 'P', 'PPL', cc, '', a1, '', '', '', String(pop), '', '0', 'UTC', '2026-10-01'].join('\t');
  const cities = [city('9900101', 'Northtown', 'ZZ', '01', 20000), city('9900102', 'Southport', 'ZZ', '02', 30000), city('9900103', 'Northtown', 'ZZ', '02', 16000),
    city('9900104', 'Island Town', 'ZY', '00', 15000), city('9900105', 'Unknown Region Town', 'ZZ', '07', 15000)].join('\n');
  const parsed = parseGeoNames({ countryInfo, admin1Codes: admin1, cities });
  assert.deepEqual([parsed.countries.length, parsed.regions.length, parsed.cities.length], [2, 2, 5], 'rows outside the extract are skipped');
  const counts = seedGeoNamesHierarchy(store, parsed, { sourceId: registry });
  assert.deepEqual(counts, { countries: 2, regions: 2, districts: 0, cities: 5, unchanged: 0, withdrawn: 0, notAdmitted: 0, linked: 7, disputed: 0, unresolved: 0, refused: 0 });
  const key = (id: string) => store.getWorldMemoryObject(db.prepare('SELECT id FROM intel_world_memory_objects WHERE canonical_key = ?').get('registry:geonames:' + id).id).id;
  // Countries are keyed by their ISO 3166-1 alpha-3 code (shared/countryIdentity.ts); the GeoNames ID is an identifier on them.
  const isoCountry = (iso3: string) => store.getWorldMemoryObject(db.prepare('SELECT id FROM intel_world_memory_objects WHERE canonical_key = ?').get('registry:iso3166_1_alpha3:' + iso3).id);
  assert.equal(isoCountry('ZZZ').identifiers.geonames, '9900001');
  const republic = isoCountry('ZZZ').id, north = key('9900011'), south = key('9900012');
  assert.deepEqual(below(republic, { schemes: ['admin'] }), sorted(north, south, key('9900101'), key('9900102'), key('9900103')));
  assert.deepEqual(below(north), [key('9900101')], 'two cities named Northtown stay two records under their own regions');
  assert.deepEqual(below(south), sorted(key('9900102'), key('9900103')));
  assert.deepEqual(store.readWorldMemoryHierarchyLinks(key('9900105'), { direction: 'parents' }).links.map((item: any) => [item.scheme, item.parentId]), [['placement', republic]],
    'an unknown first-level code places the city within its country instead of guessing a region');
  assert.deepEqual(store.readWorldMemoryHierarchyLinks(key('9900104'), { direction: 'parents' }).links.map((item: any) => item.scheme), ['placement']);
  assert.deepEqual(seedGeoNamesHierarchy(store, parsed, { sourceId: registry }), { countries: 0, regions: 0, districts: 0, cities: 0, unchanged: 9, withdrawn: 0, notAdmitted: 0, linked: 0, disputed: 0, unresolved: 0, refused: 0 },
    'a second import of the same files writes nothing');
  assert.equal(db.prepare("SELECT count(*) n FROM intel_world_memory_relations WHERE hierarchy_scheme IS NOT NULL AND relation_key LIKE 'hierarchy:%:' || ? || ':%'").get(key('9900101')).n, 1);
  // Interrupt a sliced rebuild after clearing the old index. Reopen the physical
  // database through the real startup path, with no explicit rebuild call.
  const interrupted = await closure.rebuildHierarchyClosureInSlices(db, { pause: async () => {
    if (closure.readHierarchyClosureState(db).families[0].status !== 'building') return;
    if (db.prepare('SELECT 1 FROM intel_world_memory_hierarchy_closure LIMIT 1').get()) return;
    store.close();
  } });
  assert.equal(interrupted, null);
  assert.equal(db.open, false);
  const reopened = new IntelRuntimeStore(dbPath) as any;
  try {
    const during = reopened.readWorldMemoryHierarchyDescendants(holding);
    assert.equal(during.closure, 'recursive_fallback');
    assert.deepEqual(during.nodes.map((node: any) => node.objectId).sort(), sorted(...units));
    // Simulate one oversized dirty queue at the first index insert. Only the scheduler
    // can trigger the second pass. No hierarchy reads or writes drive the retry.
    reopened.db.exec(`
      CREATE TEMP TABLE bursts(n INTEGER);
      CREATE TEMP TRIGGER enqueue_burst AFTER INSERT ON intel_world_memory_hierarchy_closure
      WHEN NOT EXISTS (SELECT 1 FROM bursts)
      BEGIN
        INSERT INTO bursts VALUES (1);
        INSERT INTO intel_world_memory_hierarchy_dirty(object_id, enqueued_at)
          SELECT 'fixture-' || n, '2026-01-01' FROM (
            WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n <= ${closure.CLOSURE_INCREMENTAL_ROW_CAP})
            SELECT n FROM ids
          );
      END;
    `);
    const deadline = Date.now() + 5_000;
    while (!closure.readHierarchyClosureState(reopened.db).ready && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    assert.equal(reopened.db.prepare('SELECT count(*) n FROM bursts').get().n, 1);
    assert.equal(closure.readHierarchyClosureState(reopened.db).ready, true);
    const recovered = reopened.readWorldMemoryHierarchyDescendants(holding);
    assert.equal(recovered.closure, 'index');
    assert.deepEqual(recovered.nodes.map((node: any) => node.objectId).sort(), sorted(...units));
  } finally { reopened.close(); }
  console.log('Hierarchy closure: merges, cascades, cap rebuilds, foreign cycles, read-only fallback and the GeoNames importer behave as contracted.');
} finally { if (db.open) store.close(); fs.rmSync(root, { recursive: true, force: true }); }
