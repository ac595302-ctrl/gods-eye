import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { defaultIntelWorkflow, intelWorkflowSchema, type IntelWorkflow } from '../src/shared/intelWorkflow';
import { planForModel, planLines, planReader, proposePlan, type PlanLine } from '../src/features/intel-search/runtime/planFromWords';
import { stepRows } from '../src/features/intel-search/runtime/workflowRows';
import { planInstructions, registerPlanRoutes } from '../src/features/intel-search/server/planRoutes';

const taskOf = (role: string) => ({ name: `Name of ${role}`, task: `Task of ${role}` });
const models = [{ id: 'one', name: 'Model One', efforts: ['low', 'high'] }, { id: 'gpt-6-luna', name: 'Luna', efforts: ['low', 'xhigh'] }];
const base = defaultIntelWorkflow(), names = (graph: IntelWorkflow) => stepRows(graph).map(row => row.map(step => step.name));
const read = (text: string) => planReader()(text);
const propose = (from: IntelWorkflow, lines: PlanLine[], more = {}) => proposePlan(from, lines, { tag: 'd1', taskOf, models, team: true, ...more })!;

// The reader takes whole objects out of a text that comes in pieces, whatever stands around them.
{
  const text = 'Here is the plan:\n```json\n[{"plan":"Coffee {and} \\"ports\\"","lead":"Settle the weeks."},\n{"row":1,"kind":"find","name":"Find reports","task":"Look for {braces} and a \\\\ sign."},\n {"row":2,"kind":"check"}]\n```';
  const whole = read(text); assert.equal(whole.length, 3); assert.deepEqual(whole[0], { type: 'plan', name: 'Coffee {and} "ports"', lead: 'Settle the weeks.' });
  for (const size of [1, 2, 7, 40]) { const take = planReader(), found: PlanLine[] = []; for (let at = 0; at < text.length; at += size) found.push(...take(text.slice(at, at + size))); assert.deepEqual(found, whole, `pieces of ${size}`); }
  assert.deepEqual(read('{"plan":"A","steps":[{"kind":"find","row":1},{"kind":"doubt","row":2}]}').map(line => line.type), ['plan', 'step', 'step']);
  assert.deepEqual(read('{broken} {"row":1,"kind":"find"}').length, 1); assert.deepEqual(read('{"row":1,"kind":"find"'), []);
}
// Only what the app has: an unknown kind is no step, numbers in words count, long words are cut to the limits of the plan.
{
  assert.deepEqual(planLines({ row: 1, kind: 'fly' }), []); assert.deepEqual(planLines({ row: 1, kind: '__proto__' }), []); assert.deepEqual(planLines([1]), []); assert.deepEqual(planLines(null), []);
  assert.deepEqual(planLines({ row: '2', kind: 'Find', name: ' a\n b ' }), [{ type: 'step', role: 'discovery-search-scout', name: 'a b', row: 2 }]);
  const [long] = planLines({ kind: 'find', name: 'n'.repeat(200), task: 't'.repeat(5000) }) as Extract<PlanLine, { type: 'step' }>[]; assert.equal(long.name!.length, 80); assert.equal(long.task!.length, 1600);
}
// A new plan: rows stand in order, the same row is side by side, and each step uses the whole row above it.
{
  const plan = propose(base, read('{"plan":"New","lead":"Settle it."}{"row":2,"kind":"order","name":"C"}{"row":1,"kind":"find","name":"A"}{"row":1,"kind":"files","name":"B"}{"row":9,"kind":"doubt"}'));
  intelWorkflowSchema.parse(plan.graph); assert.deepEqual(names(plan.graph), [['A', 'B'], ['C'], ['Name of red-team-failure-auditor']]); assert.equal(plan.graph.name, 'New');
  const [a, b] = stepRows(plan.graph)[0], c = stepRows(plan.graph)[1][0]; assert.deepEqual(c.dependsOn, [a.id, b.id]); assert.equal(plan.marks[a.id], 'new'); assert.equal(plan.marks.coordinator, 'changed'); assert.deepEqual(plan.gone, []); assert.equal(plan.experts, false);
  assert.equal(proposePlan(base, read('{"plan":"Only a name"}'), { tag: 'd', taskOf }), null);
  const many = propose(base, Array.from({ length: 30 }, (_, index) => ({ type: 'step' as const, role: 'discovery-search-scout' as const, row: index + 1 }))); assert.equal(many.graph.nodes.length, 12); intelWorkflowSchema.parse(many.graph);
  const noRows = propose(base, read('{"kind":"find","name":"A"}{"kind":"check","name":"B"}')); assert.deepEqual(names(noRows.graph), [['A'], ['B']]);
}
// A change: what stays keeps its id and the instructions that a person wrote, and the page says what changed and what went.
{
  const own = { ...base, nodes: base.nodes.map(node => node.id === 'research' ? { ...node, basePrompt: 'My own words.' } : node) };
  const plan = propose(own, read('{"row":1,"keep":"research"}{"row":2,"kind":"links","name":"Who owns it"}{"row":1,"keep":"research"}'));
  assert.deepEqual(names(plan.graph), [['Find sources'], ['Who owns it']]); assert.equal(stepRows(plan.graph)[0][0].basePrompt, 'My own words.'); assert.equal(plan.marks.research, 'same'); assert.deepEqual(plan.gone, ['Check the evidence']); assert.equal(plan.graph.name, base.name);
  const changed = propose(own, read('{"row":1,"keep":"research","task":"Only in Spanish."}')); assert.equal(changed.marks.research, 'changed'); assert.equal(stepRows(changed.graph)[0][0].prompt, 'Only in Spanish.'); assert.equal(stepRows(changed.graph)[0][0].basePrompt, 'My own words.');
  const other = propose(own, read('{"row":1,"keep":"research","kind":"files"}')); assert.equal(stepRows(other.graph)[0][0].basePrompt, undefined, 'a step of another kind does not keep the instructions of the old kind'); assert.equal(stepRows(other.graph)[0][0].name, 'Name of data-document-analyst');
  assert.equal(proposePlan(own, read('{"row":1,"keep":"not-there"}'), { tag: 'd', taskOf }), null);
  assert.equal(JSON.stringify(planForModel(own)).includes('My own words'), false, 'the instructions of a person do not go to the model');
}
// Who works on it changes only when the words ask, and a model that is not offered is said.
{
  const step = '{"row":1,"kind":"find"}';
  assert.deepEqual(propose(base, read(step)).graph.deepThink, base.deepThink);
  const team = propose(base, read(`{"plan":"T","experts":{"mode":"team","seats":[{"kind":"links","task":"Owners","model":"Model One","effort":"high"},{"task":"Prices","model":"not-offered"},{}]}}${step}`));
  intelWorkflowSchema.parse(team.graph); assert.equal(team.graph.deepThink!.enabled, true); assert.equal(team.graph.deepThink!.count, 3); assert.deepEqual(team.graph.deepThink!.experts![0], { role: 'entity-relationship-mapper', task: 'Owners', model: 'one', effort: 'high' }); assert.equal(team.graph.deepThink!.experts![1].model, undefined); assert.equal(team.experts, true); assert.match(team.notes[0], /does not offer the model “not-offered” for expert 2/);
  const without = propose(base, read(`{"plan":"T","experts":{"mode":"team","count":4}}${step}`), { team: false }); assert.equal(without.graph.deepThink, undefined); assert.match(without.notes[0], /needs a Codex model/);
  const alone = propose(team.graph, read(`{"plan":"T","experts":{"mode":"one"}}${step}`)); assert.equal(alone.graph.deepThink!.enabled, false); assert.equal(alone.graph.nativeExperts, false); assert.equal(alone.graph.deepThink!.experts!.length, 3, 'the team is kept for the next time');
  assert.equal(propose(base, read(`{"plan":"T","experts":{"mode":"team","count":99}}${step}`)).graph.deepThink!.count, 10);
}
assert.match(planInstructions(['one (Model One; low, high)']), /Models and their levels: one/); assert.doesNotMatch(planInstructions(null), /Models and their levels/);

// The route: one press is one call of the model that the person chose, on each engine; the steps come while it writes.
const service = (answer: (input: any) => Promise<string>, calls: any[] = []) => ({
  calls, async status() { return { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'm', name: 'M', efforts: ['low', 'max'] }] }, { id: 'opencode', installed: true, authenticated: true, models: [{ id: 'provider/free', name: 'Free', efforts: [] }] }] } as any; },
  engine(id: string) { return { id, run: async (input: any) => { calls.push({ id, ...input }); return answer(input); } } as any; },
});
const serve = async (models: any, work: (url: string) => Promise<void>) => { const app = express(); registerPlanRoutes(app, { mutate: (_req, _res, next) => next(), models }); const server = app.listen(0); try { await work(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/intel/plan`); } finally { server.closeAllConnections(); server.close(); } };
const post = (url: string, body: object, more: RequestInit = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ words: 'Follow the ports', plan: planForModel(base), team: true, engine: 'codex', model: 'm', effort: 'max', ...body }), ...more });
const linesOf = async (response: Response) => (await response.text()).trim().split('\n').map(line => JSON.parse(line));
const TEXT = '{"plan":"Ports","lead":"Which ports."}\n{"row":1,"kind":"find","name":"Find reports","task":"Look."}\n';
{
  const models = service(async input => { for (const piece of TEXT.match(/[\s\S]{1,9}/g)!) input.onText(piece); return TEXT; });
  await serve(models, async url => {
    const response = await post(url, {}); assert.match(response.headers.get('content-type')!, /ndjson/); const lines = await linesOf(response);
    assert.deepEqual(lines.map(line => line.type), ['plan', 'step', 'end']); assert.deepEqual(lines[2].lines.map((line: PlanLine) => line.type), ['plan', 'step']);
    const call = models.calls[0]; assert.equal(call.id, 'codex'); assert.equal(call.model, 'm'); assert.equal(call.effort, 'max'); assert.deepEqual(call.tools, []); assert.match(call.developerInstructions, /m \(M; low, max\)/); assert.equal(JSON.parse(call.prompt).words, 'Follow the ports');
    // A model without levels on the other engine works the same way.
    await linesOf(await post(url, { engine: 'opencode', model: 'provider/free', effort: '', team: false })); assert.equal(models.calls[1].id, 'opencode'); assert.equal('effort' in models.calls[1], false); assert.equal(models.calls.length, 2);
    assert.equal((await post(url, { model: 'unknown' })).status, 409); assert.equal((await post(url, { words: ' ' })).status, 400); assert.equal((await post(url, { words: 'x'.repeat(4001) })).status, 400); assert.equal((await post(url, {}, { headers: { 'Content-Type': 'application/json', Authorization: 'Bearer gek_v1.x' } })).status, 403); assert.equal(models.calls.length, 2, 'a refused request runs no model');
  });
}
// An answer without steps, a failure in the middle, and an engine that writes nothing until the end.
await serve(service(async () => 'I cannot do that.'), async url => { const response = await post(url, {}); assert.equal(response.status, 502); assert.match((await response.json()).error, /gave no steps/); });
await serve(service(async input => { input.onText(TEXT); throw Error('secret inner words'); }), async url => { const error = console.error; console.error = () => undefined; const lines = await linesOf(await post(url, {})); console.error = error; assert.equal(lines.at(-1).type, 'error'); assert.doesNotMatch(lines.at(-1).error, /secret/); });
await serve(service(async () => TEXT), async url => assert.deepEqual((await linesOf(await post(url, {}))).map(line => line.type), ['end']));
// Stop ends the model's work.
{
  let stopped: () => void; const ended = new Promise<void>(resolve => { stopped = resolve; });
  await serve(service(input => new Promise((_, reject) => { input.onText(TEXT); input.signal.addEventListener('abort', () => { stopped(); reject(Error('aborted')); }); })), async url => {
    const own = new AbortController(), response = await post(url, {}, { signal: own.signal }), reader = response.body!.getReader(); await reader.read(); own.abort(); await reader.read().catch(() => undefined); await ended;
  });
}
console.log('planFromWords: ok');
