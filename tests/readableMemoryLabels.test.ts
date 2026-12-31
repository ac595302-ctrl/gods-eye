import assert from 'node:assert/strict';
import express from 'express';
import { readableLabels, registerReadableMemoryLabels } from '../src/platform/memory/server/readableLabels';

// Publisher-encoded headlines read as text in Memory responses; the stored value and other fields stay as they are.
const body = { objects: [{ id: 'a', displayLabel: 'Leaders react to Huang&#039;s return', description: 'A &amp; B' }], record: { displayLabel: 'Plain' } };
{ const owned = structuredClone(body), read = readableLabels(owned); assert.equal((owned as any).objects[0].displayLabel, (body as any).objects[0].displayLabel, 'copy on write: a cached or store-owned object keeps its stored label'); assert.notEqual(read, owned); }
assert.deepEqual(readableLabels(structuredClone(body)), { objects: [{ id: 'a', displayLabel: "Leaders react to Huang's return", description: 'A &amp; B' }], record: { displayLabel: 'Plain' } });
const app = express();
registerReadableMemoryLabels(app);
app.get('/api/world-memory/x', (_req, res) => res.json(body));
app.get('/api/news/feed', (_req, res) => res.json({ items: [{ title: 'Huang&#039;s', displayLabel: 'Huang&#039;s' }] }));
const server = app.listen(0); const port = (server.address() as { port: number }).port;
try {
  const memory = await (await fetch(`http://127.0.0.1:${port}/api/world-memory/x`)).json();
  assert.equal(memory.objects[0].displayLabel, "Leaders react to Huang's return");
  const feed = await (await fetch(`http://127.0.0.1:${port}/api/news/feed`)).json();
  assert.equal(feed.items[0].title, 'Huang&#039;s', 'feed titles are posted back for admission and stay as received');
  assert.equal(feed.items[0].displayLabel, 'Huang&#039;s', 'only Memory routes are translated');
} finally { server.close(); }
{
  const record = { displayLabel: '&lt;![CDATA[ Polygon ]]&gt;', label: '<![CDATA[ Polygon ]]>', description: '<![CDATA[ Polygon pays on Base ]]>' };
  const shown = readableLabels(record);
  assert.equal(shown.displayLabel, 'Polygon');
  assert.equal(shown.description, 'Polygon pays on Base', 'a summary admitted with a CDATA wrapper reads as its content');
  assert.equal(shown.label, '<![CDATA[ Polygon ]]>', 'the stored label that producers compare stays as received');
  assert.equal(record.description, '<![CDATA[ Polygon pays on Base ]]>', 'the stored object is not changed');
}
console.log('Readable Memory labels: decoded in Memory responses only; stored text and feed titles untouched; descriptions lose only a CDATA wrapper.');
