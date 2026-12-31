import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A named investigation is one Memory record that refers to what was collected; nothing is copied, and removing is clean.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-inv-')); process.env.GODS_EYE_DATA_DIR = folder;
const { getIntelRuntimeStore } = await import('../src/platform/memory/server/intelRuntimeStore');
const { getWorkspaceDb } = await import('../src/platform/workspace/server/workspaceStore');
const { InvestigationRecords } = await import('../src/features/investigations/server/investigationRecords');
const { groupInvestigationItems, investigationItemKey, investigationItemLaunch, itemFromContext } = await import('../src/shared/investigationRecord');
const store = getIntelRuntimeStore(), db = getWorkspaceDb();
let clock = 0; const records = new InvestigationRecords(store, db, () => new Date(1_796_000_000_000 + clock++ * 1000).toISOString());
const person = store.upsertWorldMemoryObject({ kind: 'entity', subtype: 'person', displayLabel: 'Synthetic Harbor Master', metadata: {} });
const place = store.upsertWorldMemoryObject({ kind: 'location', subtype: 'place', displayLabel: 'Synthetic Port', metadata: {} });

const first = records.create({ name: '  Harbor review ', brief: 'Why did the port close?' });
assert.equal(first.name, 'Harbor review'); assert.equal(first.status, 'open'); assert.equal(first.count, 0);
assert.throws(() => records.create({ name: '   ' }));
const chat = '11111111-1111-4111-8111-111111111111';
const added = records.add(first.id, { items: [
  { kind: 'record', title: 'Synthetic Harbor Master', objectId: person.id, recordType: 'person', from: 'neural-map' },
  { kind: 'story', title: 'Port closes', url: 'https://www.example.org/port?utm_source=x#top', from: 'global-feed', publishedAt: '2026-11-30T10:00:00Z' },
  { kind: 'chat', title: 'What closed the port?', conversationId: chat, from: 'intel-search' },
  { kind: 'market', title: 'Shipping index', symbol: 'SHIP', from: 'alco' },
] });
assert.equal(added.count, 4); assert.deepEqual(added.kinds, { record: 1, story: 1, chat: 1, market: 1 });
// The same thing is kept once, whatever decorates its address.
assert.equal(records.add(first.id, { items: [{ kind: 'story', title: 'Port closes again', url: 'https://example.org/port', from: 'reader' }] }).count, 4);
const links = () => (db.prepare("SELECT target_object_id t FROM intel_world_memory_relations WHERE source_object_id=? AND relation_type='has_pin' AND deleted_at IS NULL").all(first.id) as Array<{ t: string }>).map(row => row.t);
assert.deepEqual(links(), [person.id], 'a record is linked on the map; a story or a chat is not given a record');
records.add(first.id, { items: [{ kind: 'place', title: 'Synthetic Port', lat: 1, lng: 2, objectId: place.id, from: 'world-map' }] });
assert.equal(links().length, 2);
const groups = groupInvestigationItems(records.read(first.id).items).map(group => [group.id, group.items.length]);
assert.deepEqual(groups, [['stories', 1], ['searches', 1], ['people', 1], ['places', 1], ['market', 1]]);
assert.deepEqual(investigationItemLaunch({ kind: 'chat', title: 'x', conversationId: chat, from: 'x' }).data, { conversationId: chat });
assert.equal(investigationItemKey(itemFromContext({ kind: 'article', title: 'P', url: 'https://example.org/port' }, 'reader')), 'story:https://example.org/port');

const key = 'record:' + person.id;
records.note(first.id, { key, note: 'Signed the order' }); assert.equal(records.read(first.id).items.find(item => item.key === key)?.item.note, 'Signed the order');
store.deleteWorldMemoryObject(person.id, { reason: 'test' });
assert.equal(records.read(first.id).items.find(item => item.key === key)?.state, 'unavailable', 'a withdrawn record stays listed and says so');
assert.equal(records.remove(first.id, [key, 'place:nothing']).count, 4); assert.deepEqual(links(), [place.id]);
assert.equal(records.update(first.id, { name: 'Port closure', status: 'closed' }).status, 'closed');
assert.deepEqual(records.list().map(item => [item.name, item.count, item.status]), [['Port closure', 4, 'closed']]);
const before = (db.prepare("SELECT count(*) n FROM intel_world_memory_objects WHERE subtype='investigation'").get() as { n: number }).n; assert.equal(before, 1, 'revised in place');
assert.throws(() => records.add(first.id, { items: [{ kind: 'story', title: 'x', url: 'javascript:alert(1)', from: 'x' }] }));
assert.throws(() => records.add(first.id, { items: [{ kind: 'story', title: 'x', url: 'https://user:pw@example.org/', from: 'x' }] }));
assert.throws(() => records.read(place.id), /no longer/, 'another record is not an investigation');
records.archive(first.id); assert.equal(records.list().length, 0); assert.ok(store.getWorldMemoryObject(place.id), 'what it held stays');
{ // Removing every item leaves an empty investigation, after a reread too (18 Dec 2026: the last item stayed listed).
  const other = records.create({ name: 'Last item', items: [{ kind: 'market', title: 'Shipping index', symbol: 'SHIP', from: 'alco' }] });
  const only = other.items[0].key; assert.equal(other.count, 1);
  assert.equal(records.remove(other.id, [only]).count, 0); assert.equal(records.read(other.id).items.length, 0);
  assert.deepEqual(store.getWorldMemoryObject(other.id)?.metadata?.items, [], 'the stored list is empty');
  // Other owners keep the old rule: an empty list in a partial update does not wipe a stored one.
  const kept = store.upsertWorldMemoryObject({ kind: 'entity', subtype: 'organization', displayLabel: 'Synthetic Line', metadata: { aliases: ['Line'] } });
  store.upsertWorldMemoryObject({ id: kept.id, kind: 'entity', subtype: 'organization', displayLabel: 'Synthetic Line', metadata: { aliases: [] } });
  assert.deepEqual(store.getWorldMemoryObject(kept.id)?.metadata?.aliases, ['Line']);
  records.archive(other.id);
}
fs.rmSync(folder, { recursive: true, force: true });
console.log('Investigation record tests passed.');
process.exit(0);
