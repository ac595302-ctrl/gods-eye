import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { flowStartForRecords } from '../src/features/automation/runtime/flowEntry';
import { flowFromStart, type FlowStart } from '../src/features/automation/runtime/flowStart';
import { flowBlanks, stepsWithoutInput } from '../src/features/automation/runtime/flowModel';

/** "Use in a workflow": what the other features have in front of them becomes a first step that can run. */
const record = (id: string, displayLabel: string, more: object = {}) => ({ id, displayLabel, ...more });
const stock = (symbol: string) => record(`i-${symbol}`, symbol, { kind: 'entity', subtype: 'market_instrument', metadata: { symbol } });

assert.deepEqual(flowStartForRecords([record('v', 'Overview', { kind: 'evidence', subtype: 'market_workspace_snapshot' }), stock('NVDA'), stock('AMD'), stock('NVDA')]), { from: 'stocks', symbols: ['NVDA', 'AMD'] }, 'Stock Desk sends its view and the instruments of it');
assert.deepEqual(flowStartForRecords([record('p', 'Taiwan', { kind: 'location' })]), { from: 'place', label: 'Taiwan' });
assert.deepEqual(flowStartForRecords([record('a', 'Chips report', { subtype: 'news_article', metadata: { sourceUrl: 'https://example.org/chips' } })]), { from: 'story', url: 'https://example.org/chips', title: 'Chips report' });
assert.deepEqual(flowStartForRecords([record('n', 'My note', { kind: 'note', metadata: { url: 'https://example.org/x' } })]), { from: 'memory', objectId: 'n', title: 'My note' }, 'a record with a link is still a record');
// Several records that no one step takes, and a view with no instruments: a single record, or nothing.
assert.equal(flowStartForRecords([record('a', 'One'), record('b', 'Two')]), null);
assert.equal(flowStartForRecords([stock('NVDA'), record('b', 'Two')]), null);
assert.equal(flowStartForRecords([]), null);

// Each start gives steps that need nothing more from the person before the first run.
const starts: FlowStart[] = [{ from: 'news', words: 'Taiwan chips' }, { from: 'story', url: 'https://example.org/chips', title: 'Chips report' }, { from: 'stocks', symbols: ['NVDA', 'AMD'] }, { from: 'stocks', symbols: [] },
  { from: 'memory', objectId: 'n', title: 'My note' }, { from: 'place', label: 'Taiwan' }, { from: 'alert-rule', ruleId: 'r', ruleName: 'Ports' }];
for (const start of starts) {
  const flow = flowFromStart(start, 1);
  assert.equal(flow.on, false, 'opening it switches nothing on');
  assert.deepEqual([flowBlanks(flow), stepsWithoutInput(flow)], [[], []], `${start.from}: ready to run`);
}
const many = Array.from({ length: 80 }, (_, index) => `SYM${index}`), kept = String(flowFromStart({ from: 'stocks', symbols: many }).steps[0].settings.symbols);
assert.ok(kept.length <= 300 && kept.split(', ').every(symbol => many.includes(symbol)), 'a long list keeps whole symbols');
// The menus load only the small file; the client comes on the press.
const entry = readFileSync('src/features/automation/runtime/flowEntry.ts', 'utf8');
assert.deepEqual([...entry.matchAll(/^import (?!type).*$/gm)], [], 'no static import');
// The first view of Tactical Tools takes a handed-over workflow without the client and its catalogue of steps.
const handover = readFileSync('src/features/automation/runtime/flowHandover.ts', 'utf8'), tools = readFileSync('src/features/tactical-tools/ui/index.tsx', 'utf8');
assert.deepEqual([...handover.matchAll(/^import (?!type).*$/gm)].map(found => found[0]), ["import { useSyncExternalStore } from 'react';"]);
assert.deepEqual([...tools.matchAll(/^import .*automation\/.*$/gm)].map(found => found[0]), ["import { useFlowRequest } from '../../automation/runtime/flowHandover';"]);
console.log('flowEntry: ok');
