import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createHubMemory, localDay } from '../src/features/external-apps/server/hub/hubMemory';
import { IntelRuntimeStore } from '../src/platform/memory/server/intelRuntimeStore';
import type { HubMessage } from '../src/features/external-apps/shared/hub';

const store = new IntelRuntimeStore(':memory:');
const at = '2026-12-19T12:00:00.000Z', now = () => Date.parse(at);
const message = (id: string, text = 'Hello'): HubMessage => ({
  id, text, at, links: [], cards: [], images: [], files: [], reactions: [], from: { id: 'example', name: 'Synthetic' },
});
const place = { id: 'c:1', name: 'Synthetic' };
const idOf = (owner: string, channel = place.id) => 'wm_app_data_external-apps_discord-v2-' +
  createHash('sha256').update(JSON.stringify([owner, channel, localDay(at)])).digest('hex');
const body = (id: string) => {
  const source = store.getWorldMemorySourceById(id)!;
  return (store.readStructuredMemoryPayload(id, 'saved-file-' + source.contentHash) as any).content.data;
};
try {
  let blocked = false;
  const create = () => createHubMemory({ store: () => store, now, refusal: () => blocked ? 'off' : null });
  const a = create();
  a.add('discord', place, message('one'), true, 'A');
  a.discard('discord', place.id);
  a.flush();
  assert.equal(store.getWorldMemorySourceById(idOf('A')), null, 'a revoked queue was dropped');
  a.add('discord', place, message('one'), true, 'A');
  a.flush();
  assert.equal(a.problem, null);
  const first = store.getWorldMemorySourceById(idOf('A'))!;
  assert.equal(first.sensitivity, 'sensitive');
  a.stop();
  a.add('discord', place, message('late'), true, 'A');
  a.flush();
  const resumed = create();
  resumed.add('discord', place, message('one'), true, 'A');
  resumed.add('discord', place, message('two'), true, 'A');
  resumed.add('discord', place, message('same-id-other-account'), true, 'B');
  resumed.add('discord', { ...place, id: 'c/1' }, message('punctuation'), false, 'A');
  resumed.flush();
  assert.equal(resumed.problem, null);
  assert.deepEqual(body(idOf('A')).messages.map((entry: HubMessage) => entry.id), ['one', 'two']);
  assert.deepEqual(body(idOf('B')).messages.map((entry: HubMessage) => entry.id), ['same-id-other-account']);
  assert.notEqual(store.getWorldMemorySourceById(idOf('B'))!.scopeKey, first.scopeKey);
  assert.equal(body(idOf('A', 'c/1')).messages[0].id, 'punctuation');
  resumed.add('discord', place, message('queued'), true, 'A');
  blocked = true;
  resumed.flush();
  resumed.add('discord', place, message('blocked'), true, 'A');
  blocked = false;
  resumed.flush();
  assert.equal(body(idOf('A')).messages.length, 2);
  resumed.stop();
} finally { store.close(); }

let attempts = 0, bytes = 0, coverage = '', latest = '';
const unavailable = {
  getWorldMemorySourceById: () => null,
  retainLibraryCapture: ({ packet }: any) => {
    attempts++;
    bytes = Buffer.byteLength(packet.text);
    const data = JSON.parse(packet.text).content.data;
    coverage = data.coverage; latest = data.messages.at(-1).id;
    return { skipped: true, reason: 'newer-revision' };
  },
} as any;
const bounded = createHubMemory({ store: () => unavailable, now });
for (let index = 0; index < 402; index++) bounded.add('discord', place, message(String(index), '界'.repeat(4000)), false, 'A');
bounded.flush();
assert.ok(bytes > 0 && bytes < 1024 * 1024);
assert.equal(coverage, 'partial');
assert.equal(latest, '401');
assert.match(String(bounded.problem), /waiting/);
bounded.flush(); bounded.flush(); bounded.flush();
assert.equal(attempts, 3);
assert.match(String(bounded.problem), /could not be saved/);
attempts = 0;
for (let index = 0; index < 65; index++) bounded.add('discord', { ...place, id: String(index) }, message('1'), false, 'A');
assert.equal(attempts, 0, 'capacity does not force repeated immediate saves');
bounded.stop();
assert.equal(attempts, 60, 'only 60 pending days');
console.log('Hub Memory account boundaries, interrupted day, exact content, bounds and receipts pass.');
