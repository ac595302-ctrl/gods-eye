import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// F-114/F-117/F-111: retired features leave nothing in the browser, and earlier Intel Search
// conversations become canonical Research conversation records an investigation can select.
const values = new Map<string, string>();
const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, String(v)), removeItem: (k: string) => void values.delete(k), clear: () => values.clear(), key: () => null, get length() { return values.size; } };
Object.assign(globalThis, { localStorage: storage });
const { retireBrowserStores, legacySessionMemoryItem, LEGACY_INTEL_SESSIONS_KEY } = await import('../src/store/retiredBrowserStores');
const { planAppMemoryWrite } = await import('../src/platform/memory/adapter/appDataAdapter');

const message = (text: string) => ({ id: 'm-' + text, role: 'user', content: text, timestamp: '2026-10-01T00:00:00.000Z', citations: [{ url: 'https://example.test/article', title: 'Cited article' }], attachments: [{ name: 'chart.png', originalId: 'orig-1' }] });
const ordinary = { id: 's1', name: 'Harbor inquiry', scope: 'general', messages: [message('ORDINARY')], blackboard: { findings: ['Berth closed'] }, meaningState: { metrics: {} }, investigationEvents: [{ type: 'tool_result' }] };
const privateLocal = { id: 's2', name: 'Private inquiry', scope: 'general', messages: [message('PRIVATE')], swarmQuickOverrides: { defaultModelProfile: 'private-local', disabledNodeIds: [] } };
const empty = { id: 's3', name: 'New Investigation', messages: [] };
const seed = () => { values.clear(); values.set('intelligence-graph-v1', '{"state":{}}'); values.set('gods-eye:pixelrag-settings:v1', '{}'); values.set('alco_watchlist', '["KEEP"]'); values.set(LEGACY_INTEL_SESSIONS_KEY, JSON.stringify({ version: 13, state: { sessions: [ordinary, privateLocal, empty], activeSessionId: 's1' } })); };

// The real adapter plan: typed record, complete content, right policy.
const plan = (session: any) => { const { item, options } = legacySessionMemoryItem(session)!; return planAppMemoryWrite('intel-search-history', item, options) as any; };
const planned = plan(ordinary);
assert.equal(planned.mode, 'retained', 'an earlier conversation is retained, not treated as working state');
assert.equal(planned.packet.title, 'Harbor inquiry');
assert.equal(planned.packet.metadata.recordType, 'research_conversation');
assert.equal(planned.packet.policy.modelProcessing, 'local_only', 'local-only by default, like other saved work');
for (const kept of ['ORDINARY', 'https://example.test/article', 'orig-1', 'Berth closed', 'tool_result']) assert.ok(planned.packet.text.includes(kept), `${kept} stays in the record`);
const privatePlan = plan(privateLocal);
assert.equal(privatePlan.packet.sensitivity, 'sensitive');
assert.equal(privatePlan.packet.policy.modelProcessing, 'local_only');
assert.equal(privatePlan.packet.policy.exportPolicy, 'prohibited');
assert.equal(legacySessionMemoryItem(empty), null, 'an empty session is not a record');

// Everything acknowledged: retired keys and the old store are gone; other data stays.
seed();
const written: any[] = [];
const all = await retireBrowserStores(storage, async (feature, item) => { written.push([feature, item.id]); });
assert.deepEqual(all, { saved: 2, failed: 0, skipped: 1, unreadable: false });
assert.deepEqual(written, [['intel-search-history', 'legacy-intel-session-s1'], ['intel-search-history', 'legacy-intel-session-s2']]);
for (const key of ['intelligence-graph-v1', 'gods-eye:pixelrag-settings:v1', LEGACY_INTEL_SESSIONS_KEY]) assert.equal(values.has(key), false, `${key} is removed`);
assert.equal(values.get('alco_watchlist'), '["KEEP"]', 'unrelated data is untouched');

// A failed write keeps that conversation in the browser for a retry; a retry is the same record.
seed();
const partial = await retireBrowserStores(storage, async (_feature, item) => { if (item.id.endsWith('s2')) throw new Error('offline'); });
assert.equal(partial.saved, 1); assert.equal(partial.failed, 1);
assert.deepEqual(JSON.parse(values.get(LEGACY_INTEL_SESSIONS_KEY)!).state.sessions.map((s: any) => s.id), ['s2']);
const retried: string[] = [];
await retireBrowserStores(storage, async (_feature, item) => { retried.push(item.id); });
assert.deepEqual(retried, ['legacy-intel-session-s2']);
assert.equal(values.has(LEGACY_INTEL_SESSIONS_KEY), false);

// The default write counts only the server's reply as acknowledgement.
seed();
const posted: string[] = [];
Object.assign(globalThis, { fetch: async (url: string) => { posted.push(url); return new Response('{}', { status: 500 }); } });
assert.equal((await retireBrowserStores(storage)).failed, 2);
assert.equal(posted.every((url) => url === '/api/world-memory/ingest-v2'), true);
assert.equal(JSON.parse(values.get(LEGACY_INTEL_SESSIONS_KEY)!).state.sessions.length, 2, 'a refused write keeps the browser copy');
Object.assign(globalThis, { fetch: async () => new Response('{}', { status: 201 }) });
assert.equal((await retireBrowserStores(storage)).saved, 2);
assert.equal(values.has(LEGACY_INTEL_SESSIONS_KEY), false, 'a committed write releases it');

// Unreadable data is never destroyed.
values.set(LEGACY_INTEL_SESSIONS_KEY, '{not json');
assert.equal((await retireBrowserStores(storage, async () => undefined)).unreadable, true);
assert.equal(values.get(LEGACY_INTEL_SESSIONS_KEY), '{not json');

// Nothing in the app refers to the retired features.
const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(path.join(dir, entry.name)) : /\.(ts|tsx|css)$/.test(entry.name) ? [path.join(dir, entry.name)] : []);
for (const pattern of [/pixel.?rag/i, /useIntelligenceGraphStore/, /callAgentStream/, /useIntelSearchStore/, /DossierChat/]) {
  const hits = walk('src').filter((file) => !file.endsWith('retiredBrowserStores.ts') && pattern.test(fs.readFileSync(file, 'utf8')));
  assert.deepEqual(hits, [], `${pattern} has no references`);
}
console.log('Retired browser stores leave nothing behind; earlier conversations become Memory records, only after acknowledgement.');
