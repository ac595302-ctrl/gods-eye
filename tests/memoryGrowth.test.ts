import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// What grew most in Memory (the overview's Memory widget, 22 Dec 2026). SYNTHETIC RECORDS. The expected numbers are
// written out here: how many reports were made to name each subject, and on which day.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'godseye-memory-growth-'));
Object.assign(process.env, { GODS_EYE_DATA_DIR: root, GODS_EYE_WORLD_MEMORY_DIR: path.join(root, 'world') });
const { IntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { readRecentGrowth, readGrowthStep, growthAnswer, growthScore, GROWTH_LIMITS, RECENT_LINKS_SQL, USUAL_LINKS_SQL } = await import('../src/platform/memory/server/attention/recentGrowth');
const store = new IntelRuntimeStore(path.join(root, 'workspace.sqlite'));
const HOUR = 3_600_000, now = Date.parse('2026-12-22T12:00:00.000Z');
try {
  const db = (store as any).db;
  const object = (key: string, input: Record<string, unknown>) => store.upsertWorldMemoryObject({ canonicalKey: key, description: '', metadata: {}, ...input } as any).id as string;
  let reports = 0;
  /** One report that names the subjects, collected `hours` before now. */
  const report = (hours: number, names: string[], extra: Record<string, unknown> = {}) => {
    const at = new Date(now - hours * HOUR).toISOString(), id = object('growth:report-' + reports, { kind: 'evidence', subtype: 'news_article', displayLabel: 'Report ' + reports, metadata: { publisherDisplayName: 'Harbour Gazette', publishedAt: at }, ...extra });
    reports++;
    for (const name of names) {
      const relation = store.upsertWorldMemoryRelation({ sourceObjectId: id, targetObjectId: name, relationType: 'mentions', label: 'mentions', metadata: {} } as any) as { id: string };
      db.prepare('UPDATE intel_world_memory_relations SET created_at=?,updated_at=? WHERE id=?').run(at, at, relation.id);
    }
    return id;
  };
  const person = object('growth:person', { kind: 'entity', subtype: 'person', displayLabel: 'Mara Vell', identifiers: { wikidata: 'Q1' } });
  const company = object('growth:company', { kind: 'entity', subtype: 'company', displayLabel: 'Northgate Harbour Co.' });
  const country = object('registry:place:growth', { kind: 'location', subtype: 'country', displayLabel: 'Synthland' });
  const topic = object('growth:topic', { kind: 'entity', subtype: 'topic', displayLabel: 'Shipping' });
  const secret = object('growth:secret', { kind: 'entity', subtype: 'person', displayLabel: 'Private Person', sensitivity: 'private' });
  const publisher = object('growth:publisher', { kind: 'source', subtype: '', displayLabel: 'Harbour Gazette' });
  assert.deepEqual(readRecentGrowth(db, now).subjects, [], 'an empty Memory has nothing that grew');

  // Eight earlier days: the country is in ten reports every day, the person in one.
  for (let day = 8; day >= 1; day--) for (let index = 0; index < 10; index++) report(day * 24 + 2 + index * 0.1, index ? [country] : [country, person]);
  // The last day: the country in eleven, the person in nine, the company (never seen before) in four.
  for (let index = 0; index < 11; index++) report(12 - index, [country, topic, secret, publisher, ...(index < 9 ? [person] : []), ...(index > 6 ? [company] : [])]);
  const growth = readRecentGrowth(db, now);
  assert.equal(growth.hours, 24); assert.equal(growth.partial, false);
  assert.deepEqual(growth.subjects.map(row => [row.label, row.kind, row.reports, row.usual === null ? null : Math.round(row.usual)]),
    [['Mara Vell', 'person', 9, 1], ['Northgate Harbour Co.', 'organization', 4, 0], ['Synthland', 'place', 11, 10]],
    'the order is what stands out against a usual day, not the biggest number; topics, publishers and private records are left out');
  assert.equal(growth.subjects[0].latest!.title, 'Report ' + (80 + 8), 'the newest report that names the person');
  assert.equal(growth.subjects[0].latest!.publisher, 'Harbour Gazette');
  assert.deepEqual(growth.subjects.map(row => row.pictured), [true, false, false], 'only a record whose identifiers name an item is asked for a picture');
  assert.ok(growthScore(9, 1) > growthScore(300, 290), 'a country named everywhere every day does not lead');

  // A report withdrawn from Memory no longer counts, and one report counts once however often it links.
  db.prepare("UPDATE intel_world_memory_objects SET deleted_at=? WHERE display_label=?").run(new Date(now).toISOString(), 'Report 88');
  assert.equal(readRecentGrowth(db, now).subjects.find(row => row.id === person)!.reports, 8);

  // After days without News the last day that had some answers, with no "usual", and says which day it was.
  const later = readRecentGrowth(db, now + 3 * 24 * HOUR);
  assert.equal(later.hours, 0); assert.ok(later.subjects.length > 0); assert.ok(later.subjects.every(row => row.usual === null));
  assert.ok(Date.parse(later.until) <= now + HOUR && Date.parse(later.since) >= now - 26 * HOUR, `the day it counts: ${later.since} to ${later.until}`);

  // Each link is read once: the next answer reads only what came since, and gives what a first answer gives.
  let part = readGrowthStep(db, null, now, 25), steps = 1;
  while (part.more) { part = readGrowthStep(db, part.state, now, 25); steps++; }
  assert.ok(steps > 1, 'a long day is read in steps');
  const whole = growthAnswer(db, part.state, now);
  assert.deepEqual(whole.growth.subjects, readRecentGrowth(db, now).subjects);
  report(0.2, [person, company]); report(0.1, [company]);
  const next = readGrowthStep(db, whole.state, now);
  assert.equal(next.read, 3, 'the three new links and no other');
  const after = growthAnswer(db, next.state, now).growth.subjects;
  // The person: nine, one withdrawn, one new. The company: four, the same one withdrawn, two new. The country: ten, as on
  // every day, so it no longer stands out.
  assert.deepEqual(after.map(row => [row.label, row.reports]), [['Mara Vell', 9], ['Northgate Harbour Co.', 5]]);
  assert.deepEqual(after, readRecentGrowth(db, now).subjects, 'the counted answer and a new count agree');
  // A link that leaves Memory after it was counted leaves the number too; a rewritten store is counted from the start.
  db.prepare("UPDATE intel_world_memory_relations SET deleted_at=? WHERE rowid=(SELECT max(rowid) FROM intel_world_memory_relations)").run(new Date(now).toISOString());
  assert.equal(growthAnswer(db, next.state, now).growth.subjects.find(row => row.id === company)!.reports, 4);
  assert.ok(readGrowthStep(db, { ...next.state!, mark: next.state!.mark - 1 }, now).read === 60, 'another row number for the last link: the 60 links of the last day are counted again');
  assert.ok(next.state!.hours.length <= GROWTH_LIMITS.hours + 1);

  // The cost: the newest rows of the table and the target index, never a walk over every link.
  const recent = (db.prepare('EXPLAIN QUERY PLAN ' + RECENT_LINKS_SQL).all(0, 1) as Array<{ detail: string }>).map(row => row.detail);
  assert.ok(recent.some(step => /SEARCH r USING INTEGER PRIMARY KEY \(rowid>\? AND rowid<\?\)/.test(step)), 'read by row: ' + recent.join(' | '));
  const usual = (db.prepare('EXPLAIN QUERY PLAN ' + USUAL_LINKS_SQL).all('a', '', 'b') as Array<{ detail: string }>).map(row => row.detail);
  assert.ok(usual.every(step => /USING COVERING INDEX idx_world_memory_relations_target/.test(step)), 'counted inside the index: ' + usual.join(' | '));

  // A newer publication may have been retained before a burst of older, newly indexed articles. Its direct
  // entity-specific source span is the description; a publisher-credit edge cannot replace it.
  const leader = object('growth:leader', { kind: 'entity', subtype: 'person', displayLabel: 'Sofia Reyes', sensitivity: 'public', identifiers: { wikidata: 'Q1234' } });
  const newReport = report(0.09, [leader], { displayLabel: 'Fresh talks resume', metadata: { publisherDisplayName: 'Harbour Gazette', publishedAt: new Date(now - 0.09 * HOUR).toISOString() } });
  db.prepare("UPDATE intel_world_memory_relations SET evidence_json=? WHERE source_object_id=? AND target_object_id=?").run(
    JSON.stringify([{ text: 'Sofia Reyes opened fresh talks with port workers.', field: 'body' }]), newReport, leader);
  for (let index = 0; index < 8; index++) report(0.08 - index * 0.001, [leader], { metadata: { publisherDisplayName: 'Harbour Gazette', publishedAt: new Date(now - (96 + index) * HOUR).toISOString() } });
  const credit = report(0.01, [leader]);
  db.prepare("UPDATE intel_world_memory_relations SET metadata_json=? WHERE source_object_id=? AND target_object_id=?").run(JSON.stringify({ relationContext: 'publisher_credit' }), credit, leader);
  const latest = readRecentGrowth(db, now).subjects.find(row => row.id === leader)!;
  assert.equal(latest.reports, 9); assert.equal(latest.latest?.id, newReport);
  assert.equal(latest.latest?.excerpt, 'Sofia Reyes opened fresh talks with port workers.');
  assert.equal(latest.pictureIdentity, 'Q1234');

  // The background reader gives the same answer on its own connection.
  const { WorldMemoryReadService } = await import('../src/platform/memory/server/worldMemoryReadService');
  const reads = new WorldMemoryReadService(store);
  try {
    const first = await reads.recentGrowth(1_000_000); assert.ok(Array.isArray(first.subjects));
    assert.equal(await reads.recentGrowth(1_100_000), first, 'kept for five minutes');
    const refreshed = await reads.recentGrowth(1_100_000, true, true);
    assert.notEqual(refreshed, first, 'an explicit refresh bypasses the five minute cache');
    assert.equal(await reads.recentGrowth(1_900_000, false), refreshed, 'no read while no window can be seen or the person is away');
    assert.notEqual(await reads.recentGrowth(1_900_000), first);
    assert.ok(store.maintenanceMarker('recent-growth')!.length < 20_000, 'what is counted is kept for the next start');
  } finally { reads.close(); }
  console.log('Memory growth: ranked against a usual day, private records and publishers left out, bounded reads.');
} finally { store.close(); fs.rmSync(root, { recursive: true, force: true }); }
