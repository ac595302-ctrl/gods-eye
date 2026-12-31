import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Database from 'better-sqlite3';
import { makeFlow, makeStep, type Flow } from '../src/features/automation/runtime/flowModel';
import { createFlowStore } from '../src/features/automation/server/flowStore';

/**
 * An older write of a workflow never wins (22 Dec 2026). The real client writes to the real store; only the way between
 * them is held up here, as a slow computer does.
 */
const db = new Database(':memory:'), store = createFlowStore(db, () => Date.parse('2026-12-22T09:00:00Z'));
type Sent = { method: string; body: any; go(): void; fail(): void };
const way: Sent[] = [];
/** Every request waits here until the test lets it go. The server does its work at that moment. */
globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
  const method = init.method || 'GET', body = init.body ? JSON.parse(String(init.body)) : null, id = decodeURIComponent(String(url).split('/').pop()!);
  const read = method === 'GET' ? JSON.stringify({ flows: store.list() }) : '';
  await new Promise<void>((resolve, reject) => way.push({ method, body, go: resolve, fail: () => reject(new TypeError('Failed to fetch')) }));
  if (method === 'GET') return new Response(read, { status: 200 });
  if (method === 'DELETE') { store.remove(id); return new Response('{"ok":true}', { status: 200 }); }
  const { change, ...flow } = body;
  return new Response(JSON.stringify({ flow: store.save(flow as Flow, change) }), { status: 200 });
}) as typeof fetch;
const turn = () => new Promise(resolve => setTimeout(resolve, 5));
const { refreshFlows, saveFlow, useFlows } = await import('../src/features/automation/runtime/flowClient');
/** The names in the list of this window, as a screen gets them. */
const listed = () => { let names: string[] = []; renderToStaticMarkup(createElement(() => { names = useFlows().flows.map(flow => flow.name); return null; })); return names; };
const flow = makeFlow({ name: 'one', steps: [makeStep('find-news', { words: 'Panama ports' })], when: { kind: 'hand' } });

// A slow write, then two changes: the second write starts after the first one ended, and carries the newest state only.
const one = saveFlow(flow); await turn();
const two = saveFlow({ ...flow, name: 'two' }), three = saveFlow({ ...flow, name: 'three' }); await turn();
assert.equal(way.length, 1, 'nothing overtakes the write that is on its way');
way[0].go(); assert.equal((await one).name, 'one'); await turn();
assert.equal(way.length, 2, 'the two changes that waited are one write');
assert.equal(way[1].body.name, 'three');
way[1].go();
assert.deepEqual([(await two).name, (await three).name, store.get(flow.id)!.name], ['three', 'three', 'three']);
assert.deepEqual(listed(), ['three']);

// A write that fails does not stop the next one.
const lost = saveFlow({ ...flow, name: 'four' }); await turn();
const after = saveFlow({ ...flow, name: 'five' });
way[2].fail(); await assert.rejects(lost); await turn(); way[3].go();
assert.equal((await after).name, 'five'); assert.equal(store.get(flow.id)!.name, 'five');

// A list that was read before a write ended is older than the answer of the write: it is read again.
const reading = refreshFlows(); await turn();
const six = saveFlow({ ...flow, name: 'six' }); await turn();
assert.deepEqual(way.slice(4).map(item => item.method), ['GET', 'PUT']);
way[5].go(); await six; way[4].go(); await reading; await turn();
assert.deepEqual(listed(), ['six'], 'the older list does not come back over it');
assert.equal(way[6].method, 'GET'); way[6].go(); await turn();
assert.deepEqual(listed(), ['six']);

// The server too: a write that was held up on its way and comes after a newer one of the same window is left out.
assert.equal(store.save({ ...flow, name: 'nine' }, { by: 'window-a', count: 9 }).name, 'nine');
assert.equal(store.save({ ...flow, name: 'eight' }, { by: 'window-a', count: 8 }).name, 'nine');
assert.equal(store.get(flow.id)!.name, 'nine');
assert.equal(store.save({ ...flow, name: 'from another window' }, { by: 'window-b', count: 1 }).name, 'from another window');
store.save({ ...flow, name: 'ten' }, { by: 'window-b', count: 4 }); store.remove(flow.id);
assert.throws(() => store.save({ ...flow, name: 'late' }, { by: 'window-b', count: 3 }), /deleted/);
assert.equal(store.get(flow.id), null, 'a late write does not bring a deleted workflow back');
assert.equal(store.save({ ...flow, name: 'restored' }, { by: 'window-b', count: 5 }).name, 'restored', 'Undo is a newer write');
db.close();
console.log('flowSaveOrder: ok');
