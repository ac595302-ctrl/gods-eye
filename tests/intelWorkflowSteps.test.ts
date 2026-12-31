// A plan that the app runs one step at a time (owner, 24 Dec 2026): order, side by side, ways back with a limit, the person's
// decision, and a run that goes on after a stop. No real model runs.
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { intelWorkflowSchema, type IntelWorkflow } from '../src/shared/intelWorkflow';
import { continueFlow, flowRows, flowThatHolds, newFlowRun, shortWhen, type FlowRun } from '../src/shared/intelFlow';
import { readStep, runWorkflowSteps, stepPrompt, waitingWords } from '../src/features/ask-ai/server/research/workflowRun';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { runFeedWithConversation } from '../src/features/ask-ai/server/research/conversationRoutes';
import { createResearchConversationPersistence } from '../src/features/ask-ai/server/research/conversationAdapter';
import { EncryptedResearchConversationStore } from '../src/features/ask-ai/server/research/conversationStore';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';

const step = (id: string, role: IntelWorkflow['nodes'][number]['role'], dependsOn: string[]) => ({ id, name: `Step ${id}`, role, prompt: `Mission of ${id}`, dependsOn, x: 0, y: 0 });
const plan: IntelWorkflow = intelWorkflowSchema.parse({ version: 'intel-prompt-graph/v1', name: 'Full report', nativeExperts: false, nodes: [
  step('plan', 'alco-executive-orchestrator', []), step('find', 'discovery-search-scout', ['plan']), step('when', 'chronology-causality-analyst', ['find']), step('who', 'entity-relationship-mapper', ['find']), step('check', 'source-evidence-verifier', ['when', 'who']),
], flow: { back: [{ from: 'check', to: 'find', when: 'Two sources disagree, or a claim has no source', max: 2 }], decide: { again: 'find' } } });
const flow = plan.flow!;

assert.deepEqual(flowRows(plan.nodes).map(row => row.map(node => node.id)), [['plan'], ['find'], ['when', 'who'], ['check']]);
const wrong = (next: object) => intelWorkflowSchema.safeParse({ ...plan, flow: { ...flow, ...next } }).success;
assert.equal(wrong({ back: [{ from: 'find', to: 'check', when: 'It goes forward', max: 1 }] }), false, 'a way back never goes forward');
assert.equal(wrong({ back: [{ from: 'check', to: 'gone', when: 'No such step', max: 1 }] }), false);
assert.equal(wrong({ back: [{ ...flow.back[0], max: 9 }] }), false, 'the number of times has a limit');
assert.equal(wrong({ decide: { again: 'gone' } }), false);
assert.deepEqual(flowThatHolds(plan.nodes.filter(node => node.id !== 'check'), flow), { back: [], decide: { again: 'find' } }, 'a removed step takes its way with it');
assert.equal(shortWhen(flow.back[0].when), 'Two sources disagree');

assert.deepEqual(readStep('Found [C1].\n{"result":"Two reports.","holds":true,"why":"The dates differ."}'), { text: 'Found [C1].', result: 'Two reports.', back: true, why: 'The dates differ.' });
assert.deepEqual(readStep('Found one report. More text.'), { text: 'Found one report. More text.', result: 'Found one report.', back: false, why: '' }, 'no verdict is not a verdict');
assert.equal(readStep('Text\n```json\n{"result":"Fine.","holds":false,"why":""}\n```').text, 'Text');

/** Runs the plan with prepared answers of the check step: true means the condition holds. */
async function play(checks: boolean[], start = newFlowRun('What happened?'), graph = plan, fail?: string) {
  const order: string[] = [], prompts: Record<string, string> = {}, saves: FlowRun[] = []; let live = 0, most = 0, checked = 0, error: unknown, run = start;
  try {
    run = await runWorkflowSteps({ graph, run: start, signal: new AbortController().signal, together: 2, canWait: true, save: next => { run = next; saves.push(next); }, step: async (node, context) => {
      order.push(node.id + context.time); prompts[node.id + context.time] = stepPrompt(node, { question: 'What happened?', run: context.run, nodes: graph.nodes, way: context.way, time: context.time, again: context.again, lead: false });
      most = Math.max(most, ++live); await new Promise(resolve => setTimeout(resolve, 5)); live--;
      if (node.id === fail) throw Error('The model did not answer.');
      const back = node.id === 'check' ? checks[checked++] || false : false;
      return { text: `Text ${node.id}${context.time}`, result: `Result ${node.id}${context.time}`, back, why: back ? 'The date is not settled.' : '' };
    } });
  } catch (reason) { error = reason; }
  return { order, prompts, saves, run, most, error };
}
const straight = await play([false]);
assert.deepEqual(straight.order, ['plan1', 'find1', 'when1', 'who1', 'check1']); assert.equal(straight.most, 2, 'the steps of one row run together');
assert.equal(straight.run.state, 'waiting'); assert.deepEqual(straight.run.open, []);
assert.match(straight.prompts.check1, /Text when1/); assert.match(straight.prompts.check1, /Condition to test at the end: Two sources disagree/); assert.match(straight.prompts.find1, /no condition/);

const once = await play([true, false]);
assert.deepEqual(once.order, ['plan1', 'find1', 'when1', 'who1', 'check1', 'find2', 'when2', 'who2', 'check2']);
assert.match(once.prompts.find2, /came back because: The date is not settled\./); assert.deepEqual(once.run.used, [{ from: 'check', times: 1 }]); assert.equal(once.run.passes.find(pass => pass.node === 'check' && pass.time === 1)!.back, true);
assert.equal(once.run.passes.find(pass => pass.node === 'find' && pass.time === 1)!.text, undefined, 'only the newest text of a step is kept');

const never = await play([true, true, true]);
assert.equal(never.order.filter(item => item.startsWith('check')).length, 3, 'first time and two times back, then it goes on'); assert.deepEqual(never.run.open, ['The date is not settled.']); assert.equal(never.run.state, 'waiting');
assert.match(waitingWords(never.run, plan.nodes), /Not settled yet:\n- The date is not settled\./);

// The person's choice.
const on = await play([], continueFlow(never.run, { turnId: 'x'.repeat(16), choice: 'on', note: 'Use the later date.' }, plan.nodes, flow));
assert.deepEqual(on.order, []); assert.equal(on.run.state, 'running'); assert.equal(on.run.note, 'Use the later date.');
const again = await play([false], continueFlow(never.run, { turnId: 'x'.repeat(16), choice: 'again' }, plan.nodes, flow));
assert.deepEqual(again.order, ['find4', 'when4', 'who4', 'check4']); assert.equal(again.run.state, 'waiting');

// A step that fails stops the run, and the run goes on with what is not done.
const broken = await play([], undefined, plan, 'who'); assert.match(String(broken.error), /did not answer/); assert.equal(broken.run.state, 'stopped');
const resumed = await play([false], continueFlow(broken.run, { turnId: 'x'.repeat(16), choice: 'resume' }, plan.nodes, flow));
assert.deepEqual(resumed.order, ['who1', 'check1'], 'finished steps do not run again');

// Through the service and the saved chat: it waits, the store is opened again, and the person's word brings the answer.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-workflow-steps-')), file = path.join(root, 'chats.json');
let calls: string[] = [], holds = 1, refuse = '';
const engine: ResearchEngine = { id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }), login: async () => ({ status: 'unsupported' }), dispose: async () => {},
  run: async request => {
    const name = request.developerInstructions?.match(/you are the step “Step (\w+)”/)?.[1] || 'answer'; calls.push(name); if (name === refuse) throw Error('fixture stop');
    if (name === 'answer') { assert.match(request.prompt, /HOST-OBSERVED STEPS/); assert.match(request.prompt, /Findings of check/); return 'The complete answer.'; }
    assert.equal(request.session, undefined, 'a step has its own context'); assert.equal(request.tools.some(tool => /ui|plugin/.test(tool.name)), false); assert.equal(name === 'plan' ? request.tools.length : 1, name === 'plan' ? 0 : 1);
    return `Findings of ${name}.\n${JSON.stringify({ result: `${name} is done.`, holds: name === 'check' && holds-- > 0, why: 'One claim has no source.' })}`;
  } };
const index = new FeedResearchSourceIndex(':memory:');
const service = new ResearchService({ engines: [engine], feedSources: index, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw Error('No private calls'); } });
try {
  const first = createResearchConversationPersistence(new EncryptedResearchConversationStore(file)), project = first.createProject('Fixture', 'fixture'), chat = first.createConversation(project.id, 'Fixture');
  const base = { surface: 'intel' as const, engine: 'codex' as const, model: 'fixture', selectedIds: [], conversationId: chat.id }, turnId = crypto.randomUUID(), events: ResearchEvent[] = [];
  await runFeedWithConversation(first, service, { ...base, requestKey: turnId, question: 'What happened?', intelWorkflow: plan }, event => events.push(event), new AbortController().signal);
  assert.equal(events.find(event => event.type === 'completed' && event.error), undefined, JSON.stringify(events.at(-1)));
  assert.deepEqual(calls, ['plan', 'find', 'when', 'who', 'check', 'find', 'when', 'who', 'check']);
  const flows = events.flatMap(event => event.type === 'flow' ? [event.run] : []); assert.equal(flows.at(-1)!.state, 'waiting'); assert.ok(flows.every(run => run.passes.every(pass => pass.text === undefined)), 'the screen gets no long texts');
  const store = createResearchConversationPersistence(new EncryptedResearchConversationStore(file)), waiting = store.getConversation(chat.id).turns[0];
  assert.equal(waiting.state, 'completed'); assert.match(waiting.answer, /^\*\*You decide/); assert.equal(waiting.flow!.state, 'waiting'); assert.equal(store.flowRuns!()[0].shape.name, 'Full report');
  await assert.rejects(runFeedWithConversation(store, service, { ...base, requestKey: crypto.randomUUID(), question: 'Go on', flowChoice: { turnId: crypto.randomUUID(), choice: 'on' } }, () => {}, new AbortController().signal), /does not wait/);
  calls = [];
  await runFeedWithConversation(store, service, { ...base, requestKey: crypto.randomUUID(), question: 'Go on', flowChoice: { turnId, choice: 'on' } }, () => {}, new AbortController().signal);
  const turns = store.getConversation(chat.id).turns; assert.deepEqual(calls, ['answer']); assert.equal(turns[1].answer, 'The complete answer.'); assert.equal(turns[1].question, 'Go on');
  assert.equal(turns[0].flow!.state, 'continued'); assert.equal(turns[1].flow!.state, 'done'); assert.equal(turns[1].flow!.question, 'What happened?'); assert.ok(turns[1].flow!.passes.every(pass => !pass.text)); assert.equal(store.flowRuns!().length, 1);
  await assert.rejects(runFeedWithConversation(store, service, { ...base, requestKey: crypto.randomUUID(), question: 'Go on', flowChoice: { turnId, choice: 'on' } }, () => {}, new AbortController().signal), /does not wait/, 'one decision counts once');

  // A run that fails keeps what it found and goes on from there.
  calls = []; holds = 0; refuse = 'check'; const failed = crypto.randomUUID(), quick = { ...plan, flow: { back: [] } };
  await runFeedWithConversation(store, service, { ...base, requestKey: failed, question: 'And then?', intelWorkflow: quick }, () => {}, new AbortController().signal).catch(() => {});
  const stopped = store.getConversation(chat.id).turns.at(-1)!; assert.equal(stopped.state, 'failed'); assert.equal(stopped.flow!.state, 'stopped'); assert.equal(stopped.flow!.passes.filter(pass => pass.state === 'done').length, 4);
  calls = []; refuse = '';
  await runFeedWithConversation(store, service, { ...base, requestKey: crypto.randomUUID(), question: 'Go on', flowChoice: { turnId: failed, choice: 'resume' } }, () => {}, new AbortController().signal);
  assert.deepEqual(calls, ['check', 'answer']);
  // A plan without ways stays one run of the model.
  calls = []; const { flow: _flow, ...plain } = plan;
  await runFeedWithConversation(store, service, { ...base, requestKey: crypto.randomUUID(), question: 'One run', intelWorkflow: plain }, () => {}, new AbortController().signal).catch(() => {});
  assert.deepEqual(calls, ['answer']); assert.equal(store.getConversation(chat.id).turns.at(-1)!.flow, undefined);
} finally { await service.dispose(); index.close(); fs.rmSync(root, { recursive: true, force: true }); }
console.log('Steps one at a time: order, ways back, the person\'s decision and going on after a stop passed.');
