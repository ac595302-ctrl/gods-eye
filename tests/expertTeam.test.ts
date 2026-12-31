import assert from 'node:assert/strict';
import { DeepThinkExecutor } from '../src/features/intel-search/server/deepThink';
import { teamWords } from '../src/features/ask-ai/server/research/intelPromptCompiler';
import { DEFAULT_EXPERT_TEAM, defaultIntelWorkflow, expertModelProblem, expertSeats, intelWorkflowSchema, type ExpertTeam } from '../src/shared/intelWorkflow';
import type { ResearchEngine } from '../src/shared/externalResearch';
// The owner's own team (23 Dec 2026): each expert can have its own kind of work, task, model and level. Mocked engine; no model runs.
const models = [{ id: 'gpt-6-luna', name: 'GPT-6-Luna', efforts: ['low', 'xhigh', 'max'] }, { id: 'gpt-6.3-sol', name: 'GPT-6.3-Sol', efforts: ['medium', 'high'] }];
const team: ExpertTeam = { enabled: true, count: 3, concurrency: 3, model: 'gpt-6-luna', effort: 'low', experts: [{}, { role: 'red-team-failure-auditor', model: 'gpt-6.3-sol', effort: 'high' }, { task: ' Check each date. ', effort: 'max' }] };
const graph = { ...defaultIntelWorkflow(), deepThink: team };
const accepts = (deepThink: unknown) => intelWorkflowSchema.safeParse({ ...graph, deepThink }).success;
assert.ok(accepts(team)); assert.ok(accepts(DEFAULT_EXPERT_TEAM)); assert.ok(accepts({ enabled: false, count: 9, model: 'gpt-6-luna', effort: 'max' }), 'a workflow of an earlier version still opens');
for (const wrong of [{ ...team, count: 1 }, { ...team, count: 11 }, { ...team, count: 2.5 }, { ...team, model: '' }, { ...team, experts: [{ role: 'alco-executive-orchestrator' }] }, { ...team, experts: [{ task: 'x'.repeat(601) }] }, { ...team, experts: [{ tools: ['shell'] }] }]) assert.equal(accepts(wrong), false, JSON.stringify(wrong).slice(0, 90));
assert.deepEqual(expertSeats(team).map(seat => `${seat.model} ${seat.effort} ${seat.role || '-'} ${seat.task || '-'}`), ['gpt-6-luna low - -', 'gpt-6.3-sol high red-team-failure-auditor -', 'gpt-6-luna max - Check each date.']);
assert.equal(teamWords(team), '1 on gpt-6-luna at low, 1 on gpt-6.3-sol at high, 1 on gpt-6-luna at max; expert 2 is red-team-failure-auditor; expert 3 with the standing task "Check each date."');
// A model or a level that the account does not offer is named; no other one takes its place.
assert.equal(expertModelProblem(team, models), null);
assert.match(expertModelProblem(team, [models[0]])!, /^Expert 2 uses gpt-6\.3-sol · high\./);
assert.match(expertModelProblem({ ...team, effort: 'xhigh' }, [{ ...models[0], efforts: ['max'] }, models[1]])!, /^The team of experts uses GPT-6-Luna · xhigh\./);

const runs: Array<{ model: string; effort?: string; prompt: string; developerInstructions?: string }> = [];
const plan = Array.from({ length: 3 }, (_, at) => ({ name: `Part ${at + 1}`, role: 'discovery-search-scout', mission: `Look at part ${at + 1}`, citationIds: [] }));
const engine = { id: 'codex', run: async (input: { model: string; effort?: string; prompt: string; developerInstructions?: string }) => { runs.push(input); return runs.length === 1 ? JSON.stringify({ tasks: plan }) : 'Invented finding.'; } } as unknown as ResearchEngine;
const status = { id: 'codex' as const, installed: true, authenticated: true, models };
const executor = (deepThink: ExpertTeam, listed = models) => new DeepThinkExecutor({ graph: { ...graph, deepThink }, engine, status: { ...status, models: listed }, signal: new AbortController().signal, evidence: () => new Map(), emit() {}, webTrace() {}, webCitation() {} });
const result = await executor(team).planAndRun('Which ports reopened?', 'the-expensive-answer-model', 'max');
assert.equal(runs.length, 4, 'one plan and one run for each expert');
assert.deepEqual(runs.map(run => `${run.model} ${run.effort}`), ['gpt-6-luna low', 'gpt-6-luna low', 'gpt-6.3-sol high', 'gpt-6-luna max']);
assert.deepEqual(result.experts.map(expert => expert.role), ['discovery-search-scout', 'red-team-failure-auditor', 'discovery-search-scout'], 'the kind that the person fixed stands above the plan');
assert.match(runs[3].prompt, /standing task for this expert: Check each date\./); assert.doesNotMatch(runs[1].prompt, /standing task/);
const asked = JSON.parse(runs[0].prompt); assert.equal(asked.experts.length, 3); assert.equal(asked.experts[1].role, 'red-team-failure-auditor'); assert.equal(asked.experts[2].standingTask, 'Check each date.');
const before = runs.length; await assert.rejects(executor(team, [models[0]]).run({ tasks: plan }), /Expert 2 uses gpt-6\.3-sol/); assert.equal(runs.length, before, 'no expert starts when one has no model');
await assert.rejects(executor({ ...team, count: 2 }).run({ tasks: plan }), /exactly 2 experts/);
console.log('ok expertTeam');
