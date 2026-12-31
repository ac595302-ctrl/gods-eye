import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { flowsFromOldRecords } from '../src/features/automation/runtime/flowOldRecords';
import { briefOf, flowRunFromOld, isOldRun, lastResultOf, oldRunsByFlow } from '../src/features/automation/runtime/flowOldRuns';

/** Runs that the former builders kept can be read again: with what each step gave, under the workflow that made them. */
const { scenes, automations, runs } = JSON.parse(readFileSync('tests/fixtures/oldWorkflows.json', 'utf8')) as { scenes: any[]; automations: any[]; runs: Record<'tactical-scene-runs' | 'automation-runs', any[]> };
const row = (content: unknown, index: number) => ({ id: `row-${index}`, content }), flows = flowsFromOldRecords({ 'tactical-scenes': scenes.map(row), 'automation-definitions': automations.map(row) });
const before = JSON.stringify(runs), found = oldRunsByFlow(flows, runs), of = (name: string) => { const flow = flows.find(item => item.name === name)!; return (found.get(flow.id) || []).map(run => flowRunFromOld(run, flow)); };

const [byHand] = of('Global News Evidence Binder').filter(run => run.why === 'hand');
assert.ok(isOldRun(byHand.id)); assert.deepEqual([byHand.state, byHand.createdAt], ['done', runs['tactical-scene-runs'][0].content.createdAt]);
assert.deepEqual(byHand.steps.map(step => [step.kind, step.sentence]), [
  ['find-news', 'Found 2 stories.'], ['people-places', 'Found 5 names.'], ['save-memory', ''], ['ask-model', 'Two changes at the ports'], ['save-file', 'Found 3 items.'], ['report', 'Found 4 items.']]);
const story = byHand.steps[0].preview[0];
assert.deepEqual([story.kind, story.title, story.source, story.at, story.url], ['article', 'Port of Balboa opens a second berth', 'Example Wire', '2026-06-12T05:00:00.000Z', 'https://news.example.test/balboa'], 'a story opens as it did');
assert.match(byHand.steps[3].preview[0].text!, /^A second berth opens at Balboa, and the dock workers have new hours from July\.\n\n\*\*Found\*\*\n\n- The berth takes ships of 400 metres\.[^]+\*\*Open\*\*\n\n- Only one publisher/, 'the whole answer of the model');
assert.deepEqual([byHand.result!.sentence, lastResultOf(byHand)!.line], ['Two changes at the ports', 'A second berth opens at Balboa, and the dock workers have new hours from July.']);
assert.deepEqual(briefOf(byHand), { id: byHand.id, state: 'done', why: 'hand', createdAt: byHand.createdAt, endedAt: byHand.createdAt, sentence: 'Two changes at the ports' });
assert.deepEqual(of('Global Feed Automation').map(run => [run.why, run.steps.map(step => [step.kind, step.count])]), [['hand', [['find-news', 2]]]], '"Run once" of an automation');

// A run by time was kept in parts, one for each step, without a name. Several ready-made workflows share the names of their
// steps: a run that fits more than one of them is not shown under a wrong one.
assert.deepEqual(of('Global News Evidence Binder').map(run => run.why), ['time', 'hand'], 'only one workflow has this step');
const twin = { ...flows.find(flow => flow.name === 'Global News Evidence Binder')!, id: 'old-workflow:twin', name: 'Twin' };
assert.equal(oldRunsByFlow([...flows, twin], runs).get('old-workflow:twin'), undefined); assert.equal(oldRunsByFlow([...flows, twin], runs).get(twin.origin.kind === 'old-workflow' ? `old-workflow:${twin.origin.id}` : '')!.length, 1);
const binder = [{ ...flows.find(flow => flow.name === 'Global News Evidence Binder')! }];
const parts = oldRunsByFlow(binder, { 'tactical-scene-runs': [runs['tactical-scene-runs'][1], { id: 'second', content: { ...runs['tactical-scene-runs'][1].content, nodeId: scenes[3].nodes[1].id, appId: 'database', result: { status: 'completed', artifacts: [runs['tactical-scene-runs'][0].content.automationArtifacts[1]] } } }] }).get(binder[0].id)!;
assert.equal(parts.length, 1, 'the parts of one run come together');
assert.deepEqual(flowRunFromOld(parts[0], binder[0]).steps.map(step => [step.kind, step.count]), [['find-news', 2], ['people-places', 5], ['save-memory', null]]);

// Prices, private messages and damaged rows.
const stocks = { id: 'automation-1-step', appId: 'alco', type: 'alco-market-catalyst-watch', title: 'Watch', content: { quotes: { NVDA: { c: 171.2, dp: -1.5 } }, news: [{ headline: 'A chip order', source: 'Example Wire', datetime: 1_781_240_000, url: 'https://news.example.test/chips' }] } };
const mail = { appId: 'flash-wire', type: 'flash-wire-event-sieve', title: 'Sieve', content: { selectedEvents: [{ event: { id: 'e1', title: 'A private mail', source: 'Mail', sourceType: 'email', timestamp: 1_781_240_000_000 }, severity: 'high' }] } };
const own = flowsFromOldRecords({ 'tactical-scenes': [{ id: 'x', content: { id: 'x', name: 'Mixed', nodes: [{ id: 'a', appId: 'alco', automation: { engine: 'alco-market-catalyst-watch' } }, { id: 'b', appId: 'flash-wire', automation: { engine: 'flash-wire-event-sieve' } }, { id: 'c', appId: 'files', automation: { engine: 'files-bundle-export' } }] } }] });
const mixed = oldRunsByFlow(own, { 'tactical-scene-runs': [null, { id: 'bad', content: 'x' }, { id: 'bad2', content: { workflowRunId: 'w' } }, { id: 'good', timestamp: 5, content: { sceneName: 'Mixed', nodes: [{ id: 'a', appId: 'alco', automation: { engine: 'alco-market-catalyst-watch' } }, { id: 'b', appId: 'flash-wire', automation: { engine: 'flash-wire-event-sieve' } }, { id: 'c', appId: 'files', automation: { engine: 'files-bundle-export' } }], automationArtifacts: [mail, null, stocks] } }] as any, 'automation-runs': [{ id: 'bad3', content: { definition: 5 } }] }).get(own[0].id)!.map(run => flowRunFromOld(run, own[0]));
assert.deepEqual(mixed[0].steps.map(step => step.sentence), ['Found 1 stock and 1 story.', 'Found 1 event.', 'Nothing was kept of this step.']);
assert.deepEqual(mixed[0].steps[0].preview.map(item => [item.symbol || item.title, item.figures?.map(figure => figure.value), item.at]), [['NVDA', ['171.2', '-1.50%'], undefined], ['A chip order', undefined, new Date(1_781_240_000_000).toISOString()]]);
assert.ok(mixed[0].steps.every(step => step.preview.every(item => item.private)), 'a private message stays private, also in a result from before policies were written, and so does the rest of that run');
assert.equal(JSON.stringify(runs), before, 'the old runs are only read');
console.log('flowOldRuns: ok');
