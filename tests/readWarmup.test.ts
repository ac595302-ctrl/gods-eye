import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Screens opened lately are read ahead; a typed search never is, and a waiting view stops it.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-warm-')); process.env.GODS_EYE_DATA_DIR = folder; process.env.GODS_EYE_DESKTOP_TOKEN = 'test';
const { readsAhead, rememberRead, rememberedReads, warmReads } = await import('../src/platform/memory/server/readWarmup');
rememberRead('catalog', { collection: 'sources', limit: 50 }); rememberRead('status', undefined); rememberRead('catalog', { collection: 'people', limit: 50 });
rememberRead('catalog', { collection: 'sources', limit: 50 });
assert.deepEqual(rememberedReads().map(item => (item.query as any)?.collection ?? item.operation), ['sources', 'people', 'status'], 'newest first, once each');
rememberRead('catalog', { query: 'a private search', limit: 50 }); rememberRead('record', { id: 'x' }); rememberRead('catalog', { collection: 'sources', offset: 50 }); rememberRead('graph', { objectIds: ['a'] });
assert.equal(rememberedReads().length, 3, 'searches, records, later pages and chosen sets are not screens');
for (let index = 0; index < 20; index++) rememberRead('graph', { limit: index + 1 }); assert.equal(rememberedReads().length, 8, 'bounded');
assert.deepEqual(readsAhead([{ operation: 'catalog', query: { collection: 'places', limit: 50 } }]).map(item => (item.query as any).collection), ['places', 'topics'], 'the slow lists follow, once each');
const read: string[] = []; let busy = false;
assert.equal(await warmReads({ reads: [{ operation: 'a', query: 1 }, { operation: 'b', query: 2 }, { operation: 'c', query: 3 }], busy: () => busy, read: async item => { read.push(item.operation); if (item.operation === 'a') throw Error('cold'); busy = true; } }), 1);
assert.deepEqual(read, ['a', 'b'], 'a failure is passed over; a waiting view stops it');
fs.rmSync(folder, { recursive: true, force: true });
console.log('Read warm-up tests passed.'); process.exit(0);
