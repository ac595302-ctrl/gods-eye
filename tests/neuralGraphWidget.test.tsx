import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import type { WorldMemoryEdge, WorldMemoryGraphPageV2, WorldMemoryNode } from '../src/types/worldMemory';
import { GRAPH_WIDGET_PAGE_LIMIT, graphWidgetEmptyReason, graphWidgetPage, graphWidgetView } from '../src/features/neural-map/widgets/graphWidgetModel';

// F-459 (15 Dec 2026): Command Center's Neural Map widget drew the client entity catalog, which nothing fills, so it was
// empty while the Neural Map showed a graph for the same profile (a scratch profile with only Global Feed articles).
// The widget now reads the Neural Map's own canonical page and projection. Expected values below are written by hand.

const node = (id: string, label: string, kind: WorldMemoryNode['kind'], objectType?: string): WorldMemoryNode => ({
  id, sourceId: 'canonical-unified-memory', nodeKey: `object:${id}`, label, kind, weight: 0.5,
  metadata: { canonicalObjectId: id, ...(objectType ? { objectType } : {}), sourceApp: 'global-feed' },
});
const edge = (id: string, from: string, to: string, relation: WorldMemoryEdge['relation'], weight: number): WorldMemoryEdge => ({
  id, sourceId: 'canonical-unified-memory', sourceNodeKey: `object:${from}`, targetNodeKey: `object:${to}`, relation, weight, metadata: {},
});
const page = (seedNodes: WorldMemoryNode[], edges: WorldMemoryEdge[] = [], contextNodes: WorldMemoryNode[] = []): WorldMemoryGraphPageV2 => ({
  graphRevision: 7, queryFingerprint: 'q', policyFingerprint: 'p', seedNodes, contextNodes, edges, evidenceOnlyRecords: [],
  counts: { totalMatchingSeeds: seedNodes.length, returnedSeeds: seedNodes.length, returnedContext: contextNodes.length, returnedNodes: seedNodes.length + contextNodes.length,
    returnedEdges: edges.length, remainingSeeds: 0, hasMore: false, supportingSources: 0, seedClassificationExact: true },
  quality: { dataQuality: 'healthy', connectivity: edges.length ? 'connected' : 'sparse', reviewCoverage: 0, unresolvedEndpointCount: 0, quarantinedCount: 0, candidateCount: 0 },
  diagnostics: {} as WorldMemoryGraphPageV2['diagnostics'],
});

// 1. A profile with only Global Feed articles: the articles themselves are the records drawn, whole titles, no links.
const headline = 'ClickHouse raises $500M at $25B valuation from Goldman Sachs in its latest funding round';
const feedOnly = page([
  node('a1', headline, 'source', 'article'),
  node('a2', 'OpenAI’s Skydive offers high-speed voice-controlled computer use', 'source', 'article'),
  node('a3', "SpaceX's next Starship flight will shut main engines down 1 second earlier", 'source', 'article'),
]);
const articles = graphWidgetPage(feedOnly);
assert.deepEqual(articles.nodes.map((item) => item.objectId), ['a1', 'a2', 'a3'], 'every loaded article is a record to draw, by its canonical id');
assert.equal(articles.nodes[0].name, headline, 'a long title is kept whole');
assert.equal(articles.nodes[0].typeLabel, 'Source / saved work');
assert.equal(articles.links.length, 0, 'no link is made up between articles');
const articleView = graphWidgetView(articles, undefined, 'summary');
assert.equal(articleView.center?.objectId, 'a1', 'with no links, the first loaded record is chosen');
assert.equal(articleView.nodes.length, 3); assert.equal(articleView.links.length, 0);

// 2. Records with recorded links: the most-linked record is chosen first; neighbours, then other records; one line per pair.
const linked = graphWidgetPage(page([
  node('p', 'Ada Lovelace', 'entity', 'person'), node('o', 'Analytical Engine Society', 'entity', 'organization'),
  node('e', 'Engine demonstration', 'event'), node('l', 'London', 'location'), node('a9', 'An article about the demonstration', 'source', 'article'),
], [
  edge('r1', 'p', 'o', 'linked_to', 0.9), edge('r2', 'p', 'e', 'participates_in', 0.8), edge('r3', 'e', 'l', 'located_at', 0.7),
  edge('r4', 'p', 'o', 'co_occurs_with', 0.4), edge('r5', 'a9', 'p', 'mentions', 0.6),
]));
// The Neural Map's projection leaves source documents out when analytical records exist; the widget does the same.
assert.deepEqual(linked.nodes.map((item) => item.objectId), ['p', 'o', 'e', 'l']);
assert.deepEqual(linked.nodes.map((item) => item.links), [3, 2, 2, 1], 'links per record on the page');
assert.deepEqual(linked.nodes.map((item) => item.recordType), ['person', 'organization', 'event', 'place']);
const first = graphWidgetView(linked, undefined, 'summary');
assert.equal(first.center?.objectId, 'p');
assert.deepEqual(first.nodes.map((item) => item.objectId), ['p', 'o', 'e', 'l']);
assert.deepEqual(first.links.map((item) => item.id), ['r1', 'r2', 'r3'], 'the parallel co-occurrence is drawn once, as the stronger recorded link');
assert.equal(first.links.some((item) => item.inferred), false);
const focused = graphWidgetView(linked, 'object:l', 'summary');
assert.equal(focused.center?.objectId, 'l', 'a chosen record becomes the centre');
assert.deepEqual(focused.nodes.map((item) => item.objectId), ['l', 'p', 'o', 'e']);
assert.equal(graphWidgetView(linked, 'object:gone', 'summary').center?.objectId, 'p', 'a chosen record that left the page falls back');
assert.equal(graphWidgetPage(page([node('x', 'X Corp', 'entity', 'organization'), node('y', 'Y Corp', 'entity', 'organization')], [edge('c1', 'x', 'y', 'co_occurs_with', 0.3)])).links[0].inferred, true, 'a co-occurrence is marked as inferred');

// 3. Bounds: the page is cut at the request limit; the drawing shows 6 (summary) or 9 (detail) records.
const many = graphWidgetPage(page(Array.from({ length: 40 }, (_, index) => node(`n${index}`, `Saved article number ${index}`, 'source', 'article'))));
assert.equal(GRAPH_WIDGET_PAGE_LIMIT, 24);
assert.equal(many.nodes.length, 24);
assert.equal(graphWidgetView(many, undefined, 'summary').nodes.length, 6);
assert.equal(graphWidgetView(many, undefined, 'detail').nodes.length, 9);

// 4. Empty states say why.
assert.equal(graphWidgetEmptyReason(graphWidgetPage(page([]))), 'Unified Memory has no records to map yet.');
// A blank label and an opaque hash are not readable names (the projection's own rule).
const unreadable = graphWidgetPage(page([node('u1', '   ', 'source'), node('u2', 'abc123def456abc123def456abc123de', 'source')]));
assert.equal(unreadable.nodes.length, 0);
assert.equal(graphWidgetEmptyReason(unreadable), 'Unified Memory returned 2 records, but none has a readable name to draw.');

// 5. The widget reads the Neural Map's own canonical page, not the client entity catalog.
const root = process.cwd();
const widgetSource = fs.readFileSync(path.join(root, 'src/features/neural-map/widgets/GraphWidget.tsx'), 'utf8');
const mapSource = fs.readFileSync(path.join(root, 'src/features/neural-map/ui/index.tsx'), 'utf8');
assert.doesNotMatch(widgetSource, /useEntityStore/, 'the widget no longer reads the unfilled entity catalog');
assert.match(widgetSource, /getWorldMemoryGraphV2\s*\(/); assert.match(mapSource, /getWorldMemoryGraphV2\s*\(/);
assert.match(widgetSource, /policyProfile\s*:\s*'investigative'/); assert.match(mapSource, /policyProfile\s*:\s*'investigative'/);
assert.match(mapSource, /projectWorldMemoryGraph\s*\(/, 'the Neural Map draws through the projection the widget uses');

// 6. Rendered: one local read, the whole title, a working Open action, a real empty state and a retry.
const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'http://localhost:3000/', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
let answer: () => Response = () => new Response(JSON.stringify({ graph: feedOnly }), { headers: { 'Content-Type': 'application/json' } });
const requests: string[] = [];
Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (input: RequestInfo | URL) => { requests.push(String(input)); return answer(); } });
const { default: GraphWidget } = await import('../src/features/neural-map/widgets/GraphWidget');
const host = document.getElementById('root')!;
const opened: unknown[] = [];
const recordOpen = (data?: unknown) => { opened.push(data); };
const until = async (ready: () => boolean, what: string) => {
  for (let tries = 0; tries < 200 && !ready(); tries += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); });
  assert.ok(ready(), `timed out waiting for ${what}: ${host.textContent}`);
};
const reactRoot = createRoot(host);
await act(async () => { reactRoot.render(<GraphWidget variant="summary" refreshKey={0} onOpen={recordOpen} />); });
await until(() => Boolean(host.querySelector('.widget-neural-focus')), 'the drawn page');
assert.deepEqual(requests, ['/api/world-memory/graph-v2?limit=24&policyProfile=investigative'], 'one local Unified Memory read and nothing else');
assert.equal(host.querySelectorAll('svg [role="button"]').length, 3, 'the three articles are drawn');
assert.equal(host.querySelector('.widget-neural-focus strong')?.textContent, headline, 'the chosen title is shown whole');
assert.doesNotMatch(host.textContent || '', /…/, 'nothing is cut with an ellipsis');
const openButton = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Open in Neural Map')!;
await act(async () => { openButton.click(); });
assert.deepEqual(opened, [{ initialEntityId: 'a1', initialEntityLabel: headline, initialIncludeNeighbours: true }]);
const second = host.querySelectorAll<SVGGElement>('svg [role="button"]')[1];
await act(async () => { second.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
assert.equal(host.querySelector('.widget-neural-focus strong')?.textContent, 'OpenAI’s Skydive offers high-speed voice-controlled computer use', 'a clicked record is shown');

answer = () => new Response(JSON.stringify({ graph: page([]) }), { headers: { 'Content-Type': 'application/json' } });
await act(async () => { reactRoot.render(<GraphWidget variant="summary" refreshKey={1} onOpen={recordOpen} />); });
await until(() => /no records to map yet/.test(host.textContent || ''), 'the empty state');
assert.ok(Array.from(host.querySelectorAll('button')).some((button) => button.textContent === 'Open Neural Map'), 'the empty state keeps a way to the Neural Map');
assert.equal(host.querySelector('svg'), null, 'no drawing when there is nothing to draw');

await act(async () => { reactRoot.unmount(); });
const failing = createRoot(host);
answer = () => new Response(JSON.stringify({ error: 'Route not found.' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
const before = requests.length;
await act(async () => { failing.render(<GraphWidget variant="summary" onOpen={() => undefined} />); });
await until(() => Boolean(host.querySelector('[role="alert"]')), 'the failure');
assert.match(host.textContent || '', /Unified Memory did not answer\. Route not found\./);
// The shared read client makes at most three attempts; the widget adds none of its own.
assert.equal(requests.length - before, 3, 'one failed read: the client\'s three bounded attempts');
answer = () => new Response(JSON.stringify({ graph: feedOnly }), { headers: { 'Content-Type': 'application/json' } });
const retry = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Try again')!;
await act(async () => { retry.click(); });
await until(() => Boolean(host.querySelector('.widget-neural-focus')), 'the page after Try again');
assert.equal(requests.length - before, 4, 'Try again reads once more');
await act(async () => { failing.unmount(); });
console.log('neural graph widget: reads the Neural Map\'s canonical page, draws Global Feed-only profiles, bounded, whole names, empty and failure states pass');
