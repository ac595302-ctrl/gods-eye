import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ResearchEngine, ResearchEngineRun, ResearchEvent } from '../src/shared/externalResearch';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'report-follow-up-'));
process.env.GODS_EYE_DATA_DIR = path.join(root, 'data');
process.env.GODS_EYE_WORKSPACE_DB = path.join(root, 'workspace.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'world');
process.env.GODS_EYE_VAULT_KEY = 'report-follow-up-fixture-key';
const [{ IntelRuntimeStore }, { ResearchMemoryRetention }, { ResearchService }, { NeuralResearchSources }, { FeedResearchSourceIndex }, { EncryptedResearchConversationStore }, { runFeedWithConversation }, { createResearchConversationPersistence }] = await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'), import('../src/features/ask-ai/server/research/researchMemory'),
  import('../src/features/ask-ai/server/research/researchService'), import('../src/features/ask-ai/server/research/neuralSources'),
  import('../src/features/ask-ai/server/research/feedSources'), import('../src/features/ask-ai/server/research/conversationStore'),
  import('../src/features/ask-ai/server/research/conversationRoutes'), import('../src/features/ask-ai/server/research/conversationAdapter'),
]);
const { answerWarnings } = await import('../src/features/ask-ai/runtime/answerChecks');
const { joinFollowUp } = await import('../src/features/report-studio/runtime/reportFollowUp');
const { reportWorkflow } = await import('../src/features/report-studio/runtime/reportWorkflow');

const memory = new IntelRuntimeStore(path.join(root, 'memory.sqlite')), retention = new ResearchMemoryRetention(memory);
const kept = retention.retainCompleted({ surface: 'feed', engine: 'codex', model: 'fixture', question: 'What did the Harbor North inspection establish?', answer: 'Berth seven reopened, with the cause still under review [C1].',
  evidence: [{ citation: { id: 'C1', provider: 'news', remoteId: 'harbor', title: 'Harbor quarantine inspection', url: 'https://example.test/harbor', author: 'Fixture publisher', date: '2026-10-21T12:00:00Z' }, excerpt: 'The Harbor North authority reopened berth seven after an inspection. The cause remains under review.', coverage: 'publisher_page_excerpt' }] });
const [parent] = memory.parentRecordPolicies([kept.objectId!]);
const selection = [{ objectId: parent.objectId, expectedRevision: parent.revision, expectedSources: parent.sources.map(({ sourceId, version }) => ({ sourceId, version })) }];
const feed = new FeedResearchSourceIndex(':memory:');
let answer: (run: ResearchEngineRun) => Promise<string> = async () => '';
const engine: ResearchEngine = { id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['max'] }] }), login: async () => ({ status: 'unsupported' }), dispose: async () => {},
  run: async input => { const text = await answer(input); input.onMessage?.({ type: 'message', message: { id: 'final', kind: 'assistant', phase: 'final_answer', text, state: 'completed' } }); return text; } };
const service = new ResearchService({ engines: [engine], neuralSources: new NeuralResearchSources(memory), memoryRetention: retention, feedSources: feed, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'report-follow-up', invoke: async () => { throw Error('No private grants.'); } });
const chats = createResearchConversationPersistence(new EncryptedResearchConversationStore(path.join(root, 'chats.json')));
const project = chats.createProject('Reports', 'reports');
const newChat = () => chats.createConversation(project.id, 'Harbor report').id;
const run = async (conversationId: string, question: string, reply: typeof answer, extra: Record<string, unknown> = {}) => {
  answer = reply; const events: ResearchEvent[] = [];
  await runFeedWithConversation(chats, service, { conversationId, surface: 'intel', purpose: 'report', engine: 'codex', model: 'fixture', effort: 'max', intelWorkflow: reportWorkflow(), selectedIds: [], question, requestKey: randomUUID(), ...extra }, event => events.push(event), new AbortController().signal);
  const last = [...events].reverse().find(event => event.type === 'completed'), saved = chats.getConversation(conversationId).turns.at(-1)!;
  return { events, last: last?.type === 'completed' ? last : undefined, saved };
};
const readKept = async (input: ResearchEngineRun) => { const result = await input.callTool('memory_read', { id: parent.objectId }) as any; return result.object.citationId as string; };
const first = async (input: ResearchEngineRun) => `# Harbor North\n\nBerth seven reopened after an inspection [${await readKept(input)}].`;


try {
  const chat = newChat();
  let turn = await run(chat, 'Write the harbor report.', first, { memorySelection: selection });
  assert.equal(turn.last?.state, 'completed', turn.last?.error);
  assert.deepEqual(answerWarnings(turn.saved.traces), []);

  // F-464: the record was read for the first answer; a follow-up that cites it again is complete, with its source.
  turn = await run(chat, 'Breaking: the port reopened. Add it to the report.', async () => '## Update\n\nThe berth stays open [C1].', { memorySelection: selection });
  assert.equal(turn.last?.state, 'completed', turn.last?.error);
  assert.match(turn.saved.answer, /The berth stays open \[C1\]/);
  assert.deepEqual(answerWarnings(turn.saved.traces), []);
  assert.deepEqual(turn.saved.citations.map(citation => [citation.id, citation.remoteId]), [['C1', parent.objectId]], 'the earlier Memory source is checked again and kept');

  // A check that does not pass is named; the text is kept.
  turn = await run(chat, 'Add one more.', async () => '## Update\n\nA quoted “claim” [C99].');
  assert.equal(turn.last?.state, 'completed');
  assert.match(answerWarnings(turn.saved.traces).join(' '), /^\[C99\] does not match a source that was read/);
  assert.equal(turn.saved.citations.length, 0, 'an invented source mark never becomes a source');
  turn = await run(chat, 'Add the inspection.', async input => { await input.callTool('memory_search', { query: 'Harbor North inspection' }); return '## Update\n\nThe berth stays open.'; });
  assert.equal(turn.last?.state, 'completed', turn.last?.error);
  assert.match(answerWarnings(turn.saved.traces).join(' '), /names none of the sources/);

  // The limit is counted in characters, as the saved chat counts it: quotes and accents do not make an answer too long.
  turn = await run(chat, 'Write the long version.', async () => '# Long\n\n' + '“é”'.repeat(9000));
  assert.equal(turn.last?.state, 'completed', turn.last?.error);

  // Failed is only for no usable answer, and for a first report that never opened the evidence it was made from.
  turn = await run(chat, 'Add one more.', async () => '   ');
  assert.equal(turn.last?.state, 'failed'); assert.match(turn.last?.error || '', /no usable answer/);
  const other = newChat();
  turn = await run(other, 'Write the harbor report.', async () => 'A guess from the title.', { memorySelection: selection });
  assert.equal(turn.last?.state, 'failed'); assert.match(turn.last?.error || '', /did not read the selected Memory evidence/);
  turn = await run(other, 'Try again.', async () => 'A second guess.', { memorySelection: selection });
  assert.equal(turn.last?.state, 'failed', 'a failed first answer does not make the next one a follow-up');
} finally { memory.close(); feed.close(); await service.dispose(); fs.rmSync(root, { recursive: true, force: true }); }

// A new section joins the report; a changed report replaces it.
const report = '# Harbor report\n\nIntro.\n\n## What happened\n\nA long part about the berth. '.padEnd(500, 'x') + '\n\n## What is next\n\nMore.\n';
const cite = (id: string) => ({ id, provider: 'news' as const, remoteId: id, title: id });
const added = joinFollowUp({ answer: report, citations: [cite('C1')] }, { answer: '# Report update: the port\n\nIt opened [C2].\n\n## Detail\n\nText.\n```md\n# not a heading\n```', citations: [cite('C2')] }, 'Breaking: the port opened. Add it to the report.', []);
assert.equal(added.kind, 'added');
assert.ok(added.answer.startsWith(report.trimEnd()));
assert.match(added.answer, /\n## Report update: the port\n/); assert.match(added.answer, /\n### Detail\n/); assert.match(added.answer, /\n# not a heading\n/);
assert.deepEqual(added.citations.map(item => item.id), ['C1', 'C2']);
for (const [answer, question] of [['# Harbor report\n\n## What happened\n\nShort.\n\n## What is next\n\nMore.', 'Add the port news.'], ['# One page\n\nAll of it.', 'Shorten the report and add nothing.'], ['# Harbor in brief\n\nShort.', 'Make it one page.']])
  assert.equal(joinFollowUp({ answer: report, citations: [] }, { answer, citations: [] }, question, []).kind, 'changed', question);
console.log('A complete report follow-up is complete, a check that did not pass is named, and new sections join the report.');
