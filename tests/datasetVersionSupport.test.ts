import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseGeoNames, seedGeoNamesHierarchyInSlices } from '../src/platform/memory/server/hierarchy/geonamesSeed';
import { canonicalObjectId } from '../src/platform/memory/server/identity/canonicalObjectId';
import { foldDatasetRepeats } from '../src/features/world-map/server/datasets/datasetVersionFold';
import { datasetVersionSources } from '../src/platform/memory/server/storage/datasetVersionSupport';
import { ingestDatasetSource } from '../src/features/world-map/server/datasets/datasetRecords';
import { worldDataset } from '../src/features/world-map/server/datasets/catalog';

/** A weekly version of the place names writes only the places that changed, and repeats that earlier builds wrote are folded
 * (20 Dec 2026: each version wrote every place again, about 260 MB a week, and counted as one more independent source).
 * Isolated stores, literal expectations, no network, no model. */
const countryInfo = ['US\tUSA\t840\tUS\tUnited States\tWashington\t9629091\t327167434\tNA\t.us\tUSD\tDollar\t1\t\t\ten-US\t6252001\t\t'].join('\n');
const admin1 = (texas = 'Texas') => `US.TX\t${texas}\tTexas\t4736286\nUS.CA\tCalifornia\tCalifornia\t5332921`;
const admin2 = 'US.TX.453\tTravis County\tTravis County\t4736529\nUS.TX.201\tHarris County\tHarris County\t4697116';
const city = (id: string, name: string, a1: string, a2: string, pop: number) => [id, name, name, '', '30.27', '-97.74', 'P', 'PPL', 'US', '', a1, a2, '', '', String(pop), '', '0', 'America/Chicago', '2026-10-01'].join('\t');
const cities = (austin = 961855, first: string[] = []) => [...first, city('4671654', 'Austin', 'TX', '453', austin), city('5368361', 'Los Angeles', 'CA', '', 3898747)].join('\n');
const files = (over: { texas?: string; austin?: number; first?: string[] } = {}) => parseGeoNames({ countryInfo, admin1Codes: admin1(over.texas), admin2Codes: admin2, cities: cities(over.austin, over.first) });
const pause = async () => {};
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-dataset-versions-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const id = (geonameId: string) => canonicalObjectId(`registry:geonames:${geonameId}`);
const usa = canonicalObjectId('registry:iso3166_1_alpha3:USA'), texas = id('4736286'), travis = id('4736529'), harris = id('4697116'), austin = id('4671654'), losAngeles = id('5368361');
const V = ['2026-11-27-134064adf3fb', '2026-12-04-b1900c5430da', '2026-12-11-80e4b5cd5fd5', '2026-12-20-14498b03e49d'];
/** A dataset source as builds before 20 December wrote it: no shared group for its versions. */
const source = (store: any, revision: string) => store.ingestWorldMemoryPacket({ id: `world-dataset:geonames:${revision}`, title: 'GeoNames ' + revision, sourceApp: 'world-map', sourceKind: 'dataset_import', scopeKey: 'geonames',
  text: 'GeoNames ' + revision, sensitivity: 'public' }, { materializeCanonical: false }).source.id as string;
const open = (name: string) => new IntelRuntimeStore(path.join(root, name)) as any;
const rows = (store: any, table: string, where: string, ...values: unknown[]) => store.db.prepare(`SELECT * FROM ${table} WHERE ${where}`).all(...values) as any[];
const linksOf = (store: any, objectId: string) => rows(store, 'intel_world_memory_object_sources', 'object_id = ?', objectId);
const supportOf = (store: any, targetId: string) => rows(store, 'intel_world_memory_confidence_contributions', "target_id = ? AND contribution_type = 'source_support'", targetId);
const relationOf = (store: any, child: string, parent: string) => rows(store, 'intel_world_memory_relations', 'source_object_id = ? AND target_object_id = ? AND deleted_at IS NULL', child, parent)[0];
const parents = (store: any, objectId: string) => store.readWorldMemoryHierarchyLinks(objectId, { direction: 'parents', limit: 10 }).links.map((link: any) => [link.scheme, link.parentId]).sort();

let part_ = 0;
const once = open('once.sqlite'), weekly = open('weekly.sqlite'), old = open('old.sqlite');
try {
  // 1. A newer version of the files writes only what changed.
  await seedGeoNamesHierarchyInSlices(weekly, files(), { sourceId: source(weekly, V[0]), revision: V[0], pause });
  const same = await seedGeoNamesHierarchyInSlices(weekly, files(), { sourceId: source(weekly, V[1]), revision: V[1], pause });
  assert.deepEqual([same.countries, same.regions, same.districts, same.cities, same.unchanged, same.linked], [0, 0, 0, 0, 7, 0], 'the same values under a new version name: nothing is written');
  assert.equal(rows(weekly, 'intel_world_memory_object_sources', 'source_id = ?', `world-dataset:geonames:${V[1]}`).length, 0);
  const grown = await seedGeoNamesHierarchyInSlices(weekly, files({ austin: 970000 }), { sourceId: source(weekly, V[2]), revision: V[2], pause });
  assert.deepEqual([grown.cities, grown.unchanged], [1, 6], 'one population changed: one place is written');
  assert.equal(weekly.getWorldMemoryObject(austin).metadata.population, 970000);
  assert.match(weekly.getWorldMemoryObject(austin).description, /population 970,000/);
  // A renamed state is in the text of its counties and cities, so they are written with it; California is not.
  const renamed = await seedGeoNamesHierarchyInSlices(weekly, files({ austin: 970000, texas: 'State of Texas' }), { sourceId: source(weekly, V[3]), revision: V[3], pause });
  assert.deepEqual([renamed.regions, renamed.districts, renamed.cities, renamed.unchanged], [1, 2, 1, 3]);
  assert.match(weekly.getWorldMemoryObject(harris).description, /in State of Texas, United States/);
  const rerun = await seedGeoNamesHierarchyInSlices(weekly, files({ austin: 970000, texas: 'State of Texas' }), { sourceId: `world-dataset:geonames:${V[3]}`, revision: V[3], pause });
  assert.equal(rerun.unchanged, 7, 'a rerun of the same version writes nothing');

  // 2. The state an earlier build left: every version wrote every place. Lines move when the file grows.
  await seedGeoNamesHierarchyInSlices(once, files(), { sourceId: source(once, V[3]), revision: V[3], pause });
  const forget = new Proxy(old, { get(target, key) {
    if (key === 'getWorldMemoryObject') return (objectId: string, deleted?: boolean) => { const held = target.getWorldMemoryObject(objectId, deleted); return held && { ...held, metadata: { ...held.metadata, registryFingerprint: undefined } }; };
    const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
  } });
  const bare = city('1', 'Bare', 'TX', '453', 20);
  for (const [index, revision] of V.entries()) await seedGeoNamesHierarchyInSlices(forget, files({ first: index > 1 ? [bare] : [] }), { sourceId: source(old, revision), revision, pause });
  const austinTexas = relationOf(old, austin, texas);
  assert.equal(linksOf(old, austin).length, 4); assert.equal(supportOf(old, austin).length, 4); assert.equal(supportOf(old, austinTexas.id).length, 4);
  assert.equal(JSON.parse(austinTexas.metadata_json).independentSourceCount, 4, 'the fault: one registry counted as four sources');
  const inflated = old.getWorldMemoryConfidenceScorecard('object', austin).scorecard;
  assert.equal(inflated.independentDependencyGroups, 4);
  // What is not a plain repeat stays: a county that the operator's other source supports, and one whose support differs.
  const other = old.ingestWorldMemoryPacket({ id: 'other-source', title: 'County list', sourceApp: 'files', sourceKind: 'note', scopeKey: 'files', text: 'Travis County', sensitivity: 'public' }, { materializeCanonical: false }).source.id;
  old.upsertWorldMemoryObject({ canonicalKey: 'registry:geonames:4736529', kind: 'location', subtype: 'district', displayLabel: 'Travis County', sensitivity: 'public' }, { sourceId: other });
  old.db.prepare("UPDATE intel_world_memory_confidence_contributions SET weight = 0.5 WHERE target_id = ? AND source_id = ?").run(harris, `world-dataset:geonames:${V[1]}`);
  const before = { parents: [austin, travis, losAngeles, texas].map(entry => parents(old, entry)), label: old.getWorldMemoryObject(austin).description, updated: rows(old, 'intel_world_memory_objects', 'id = ?', austin)[0].updated_at };

  // 3. The fold: stopped after its first slice, then finished; a third call has nothing to do.
  const stateFile = path.join(root, 'version-fold.json'), stop = new AbortController();
  const part = await foldDatasetRepeats(old, { datasetId: 'geonames', revision: V[3], stateFile }, { pause: async () => { if (part_ > 0) stop.abort(); part_++; }, signal: stop.signal, page: 3 });
  assert.equal(part!.done, false);
  const full = await foldDatasetRepeats(old, { datasetId: 'geonames', revision: V[3], stateFile }, { pause, page: 3 });
  assert.equal(full!.done, true);
  assert.equal(await foldDatasetRepeats(old, { datasetId: 'geonames', revision: V[3], stateFile }, { pause }), null);
  assert.ok(full!.kept > 0 && full!.rowsRemoved > 0);

  const [kept, ...more] = linksOf(old, austin);
  assert.equal(more.length, 0); assert.equal(kept.source_id, `world-dataset:geonames:${V[3]}`, 'the newest version is the one that stays');
  assert.deepEqual(JSON.parse(kept.provenance_json), { listedSince: V[0], versionsListed: 4 }, 'and it says since when the dataset lists the place');
  assert.equal(supportOf(old, austin).length, 1);
  const relation = relationOf(old, austin, texas), single = relationOf(once, austin, texas);
  assert.equal(relation.id, austinTexas.id); assert.equal(supportOf(old, relation.id).length, 1);
  assert.equal(JSON.parse(relation.metadata_json).independentSourceCount, 1);
  assert.equal(JSON.parse(relation.evidence_json).length, 1);
  assert.equal(JSON.parse(relation.evidence_json)[0].line, 2, 'the line number is that of the newest file');
  const provenance = JSON.parse(rows(old, 'intel_world_memory_relation_sources', 'relation_id = ?', relation.id)[0].provenance_json);
  assert.deepEqual([provenance.listedSince, provenance.versionsListed, provenance.hierarchy.scheme], [V[0], 4, 'admin']);
  // The score is the one a single import gives.
  const score = (store: any, type: string, target: string) => { const { computedAt: _at, targetId: _id, ...card } = store.getWorldMemoryConfidenceScorecard(type, target).scorecard; return card; };
  assert.deepEqual(score(old, 'object', austin), score(once, 'object', austin));
  assert.deepEqual(score(old, 'relation', relation.id), score(once, 'relation', single.id));
  assert.equal(score(old, 'object', austin).independentDependencyGroups, 1);
  // Nothing else of the record changed.
  assert.deepEqual([austin, travis, losAngeles, texas].map(entry => parents(old, entry)), before.parents);
  assert.equal(old.getWorldMemoryObject(austin).description, before.label);
  assert.equal(rows(old, 'intel_world_memory_objects', 'id = ?', austin)[0].updated_at, before.updated, 'a fold is not an edit of the place');
  // Another source's support stays beside the registry's; the differing one keeps all its rows.
  assert.deepEqual(linksOf(old, travis).map(row => row.source_id).sort(), ['other-source', `world-dataset:geonames:${V[3]}`]);
  assert.equal(score(old, 'object', travis).independentDependencyGroups, 2);
  assert.equal(supportOf(old, harris).length, 4); assert.equal(linksOf(old, harris).length, 4);
  assert.equal(old.db.pragma('integrity_check', { simple: true }), 'ok'); assert.deepEqual(old.db.pragma('foreign_key_check'), []);

  // 4. Versions taken in from now on share one group from the start.
  const spec = worldDataset('geonames')!, manifest = (revision: string) => ({ contract: 'world-dataset-files/v1' as const, datasetId: 'geonames', revision, fetchedAt: '2026-12-27T12:00:00.000Z', publishedAt: null,
    files: [{ name: 'f', url: 'https://example.test/f', bytes: 1, sha256: '0'.repeat(64), lastModified: null, etag: null }] });
  for (const revision of ['2026-12-27-aaaaaaaaaaaa', '2027-01-03-bbbbbbbbbbbb']) once.upsertWorldMemoryObject({ canonicalKey: 'test:new-place', kind: 'location', subtype: 'locality', displayLabel: 'New Place', sensitivity: 'public' }, { sourceId: ingestDatasetSource(once, spec, manifest(revision), 'Test.') });
  const fresh = rows(once, 'intel_world_memory_objects', "display_label = 'New Place'")[0].id;
  assert.equal(supportOf(once, fresh).length, 2); assert.equal(score(once, 'object', fresh).independentDependencyGroups, 1);
  // The versions of a dataset are read from their key range, never from every live source (13.7 s on the operator's store).
  const db = old.db as any, prepare = db.prepare; let sql = '';
  db.prepare = function (text: string) { sql ||= text; return prepare.call(this, text); };
  assert.ok(datasetVersionSources(db, 'geonames').length >= 2);
  db.prepare = prepare;
  for (const text of [sql, sql.replace('+deleted_at', 'deleted_at')]) console.log(text === sql ? 'plan now:' : 'plan before:', (prepare.call(db, 'EXPLAIN QUERY PLAN ' + text).all('a', 'b') as Array<{ detail: string }>).map(step => step.detail).join(' / '));
  const steps = (prepare.call(db, 'EXPLAIN QUERY PLAN ' + sql).all('a', 'b') as Array<{ detail: string }>).map(step => step.detail).join('\n');
  assert.match(steps, /\(id>\? AND id<\?\)/, steps); assert.doesNotMatch(steps, /deleted/i, steps);
  console.log('Dataset versions: a newer version writes only what changed; repeats of earlier builds fold to the newest row with the first version named; scores equal a single import; differing and foreign support stays.');
} finally { once.close(); weekly.close(); old.close(); fs.rmSync(root, { recursive: true, force: true }); }
