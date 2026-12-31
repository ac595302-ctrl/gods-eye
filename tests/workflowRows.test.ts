import assert from 'node:assert/strict';
import { defaultIntelWorkflow, intelWorkflowSchema } from '../src/shared/intelWorkflow';
import { presentStepNames, workflowKey } from '../src/features/intel-search/runtime/workflowDraft';
import { leaderOf, movesOf, placeBeside, placeBetween, stepRows, takeOut, withRows, type Step } from '../src/features/intel-search/runtime/workflowRows';
import { newStep, planGraph, planOf, PLANS } from '../src/features/intel-search/ui/workflowPlans';

// Intel Search, Workflow (23 Dec 2026): the page shows rows, and the saved plan keeps "depends on".
const plan = defaultIntelWorkflow(), names = (rows: Step[][]) => rows.map(row => row.map(step => step.name).join(' + '));
assert.deepEqual(names(stepRows(plan)), ['Find sources', 'Check the evidence']);
assert.equal(workflowKey(withRows(plan, stepRows(plan))), workflowKey(plan), 'Rows and back is the same plan, so opening the page is not an edit');

const events = { ...newStep('chronology-causality-analyst'), id: 'events' }, three = withRows(plan, placeBetween(stepRows(plan), events, 1));
assert.deepEqual(names(stepRows(three)), ['Find sources', 'Build the timeline', 'Check the evidence']);
assert.deepEqual(three.nodes.find(step => step.id === 'verify')!.dependsOn, ['events'], 'What came next now uses the new step');
assert.equal(workflowKey(withRows(three, takeOut(stepRows(three), 'events'))), workflowKey(plan), 'Adding and removing a step leaves nothing to save');

const rows = stepRows(three), middle = movesOf(rows, rows[1][0]);
assert.deepEqual(names(middle.up!), ['Build the timeline', 'Find sources', 'Check the evidence']);
assert.deepEqual(names(middle.down!), ['Find sources', 'Check the evidence', 'Build the timeline']);
assert.deepEqual(names(middle.beside!), ['Find sources + Build the timeline', 'Check the evidence']);
assert.equal(movesOf(rows, rows[0][0]).up, undefined); assert.equal(movesOf(rows, rows[0][0]).beside, undefined); assert.equal(movesOf(rows, rows[2][0]).down, undefined);
const both = withRows(three, placeBeside(rows, rows[1][0], 2)), pair = stepRows(both);
assert.deepEqual(names(pair), ['Find sources', 'Check the evidence + Build the timeline']);
assert.deepEqual(both.nodes.filter(step => step.dependsOn.includes('research')).map(step => step.id).sort(), ['events', 'verify'], 'Side by side: both use what is above them, neither waits for the other');
assert.deepEqual(names(movesOf(pair, pair[1][1]).up!), ['Find sources', 'Build the timeline', 'Check the evidence']);
assert.deepEqual(names(movesOf(pair, pair[1][0]).down!), ['Find sources', 'Build the timeline', 'Check the evidence']);

// A plan from an older page may join its steps in another way: it is shown, and saved as it is until a person moves something.
const loose = { ...plan, nodes: [...plan.nodes, { ...events, dependsOn: [] }] };
assert.deepEqual(names(stepRows(loose)), ['Find sources + Build the timeline', 'Check the evidence']);

for (const ready of PLANS) {
  const graph = planGraph(ready, { ...plan, nativeExperts: true });
  assert.ok(intelWorkflowSchema.safeParse(graph).success, ready.name); assert.equal(planOf(graph)?.id, ready.id); assert.equal(graph.nativeExperts, true, 'Who works on it stays');
  assert.deepEqual(stepRows(graph).map(row => row.map(step => step.role)), ready.rows, ready.name); assert.equal(leaderOf(graph).id, 'coordinator');
}
assert.equal(planOf(three), undefined); assert.equal(planOf({ ...plan, name: 'My name for it' })?.id, 'research');

const old = { ...plan, nodes: plan.nodes.map((step, at) => at === 1 ? { ...step, prompt: 'Retrieve relevant source evidence through the host tools. Do not confuse keyword overlap with support.' } : step) };
assert.equal(planOf(presentStepNames(old))?.id, 'research', 'A plan saved with the former words of the app is still the plan of the app');
assert.equal(presentStepNames({ ...plan, nodes: plan.nodes.map(step => ({ ...step, prompt: 'My own words.' })) }).nodes[1].prompt, 'My own words.');
console.log('The rows of a research plan can be read, moved and saved.');
