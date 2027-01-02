import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ScreenShownContext } from '../src/platform/sessions/screenShown';
import { useNeuralDiscovery } from '../src/features/neural-map/ui/useNeuralDiscovery';

const dom = new JSDOM('<div id="root"></div>', {url: 'http://localhost/', pretendToBeVisual: true});
for (const [key, value] of Object.entries({window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true})) {
  Object.defineProperty(globalThis, key, {value, configurable: true, writable: true});
}
const {createRoot} = await import('react-dom/client');
const root = createRoot(document.getElementById('root')!);
const originalFetch = globalThis.fetch;
const requests: Array<{query: string; signal: AbortSignal; finish: (response: Response) => void}> = [];
globalThis.fetch = async (_url, init) => new Promise<Response>(resolve => {
  requests.push({query: JSON.parse(String(init?.body)).query, signal: init!.signal!, finish: resolve});
});
function Discovery({query}: {query: string}) {
  const result = useNeuralDiscovery(query, true);
  return <output>{result.data.records.map(record => record.label).join(',')}</output>;
}
const show = (shown: boolean, query: string) => act(async () => {
  root.render(<ScreenShownContext.Provider value={shown}><Discovery query={query}/></ScreenShownContext.Provider>);
});
const answer = (label: string) => new Response(JSON.stringify({topics: [], records: [{id: label, label, kind: 'source', description: '', basis: 'name'}], hasMore: false}), {headers: {'Content-Type': 'application/json'}});
try {
  await show(false, 'hidden query');
  assert.equal(requests.length, 0);
  await show(true, 'first query');
  assert.equal(requests.length, 1);
  await show(false, 'second query');
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(requests.length, 1, 'a query changing after navigation does not start hidden discovery');
  await act(async () => requests[0].finish(answer('Old result')));
  assert.equal(document.querySelector('output')?.textContent, '');
  await show(true, 'second query');
  assert.equal(requests.length, 2);
  assert.equal(requests[1].query, 'second query');
  await act(async () => requests[1].finish(answer('Current result')));
  assert.equal(document.querySelector('output')?.textContent, 'Current result');
} finally {
  await act(async () => root.unmount());
  globalThis.fetch = originalFetch;
  dom.window.close();
}
console.log('Resting Neural Map cancels and defers discovery; reopening shows only the current query.');
