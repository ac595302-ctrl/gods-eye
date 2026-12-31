import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGENT_ITEM_LIMIT, AGENT_OUTPUT_LIMIT, applyAgentEvents, emptyTranscript, splitUnifiedDiff, type AgentEvent, type AgentItem } from '../src/shared/agentSessions';
import { codexApprovalResult, codexNotification, codexQuestionResult, codexServerRequest, codexTurnsToItems } from '../src/features/ask-ai/runtime/agentProtocol/codexProtocol';
import { openCodeEvent, openCodeMessagesToItems, openCodePermissionReply, openCodeQuestionReply, openCodeStreamContext } from '../src/features/ask-ai/runtime/agentProtocol/openCodeProtocol';
import { codexTurnFrames, openCodeTurnFrames, CODEX_FIXTURE_THREAD, OPENCODE_FIXTURE_SESSION } from './e2e/fixtures/agentFrames';

const codexEvents = (frames = codexTurnFrames()): AgentEvent[] => frames.flatMap(frame => frame.id === undefined ? codexNotification(frame.method, frame.params)
  : [codexServerRequest(frame.method, frame.id, frame.params)].filter((item): item is AgentItem => item !== null).map(item => ({ type: 'item' as const, item })));
const kinds = (items: Iterable<AgentItem>) => [...items].map(item => item.kind);

test('Codex frames map to one ordered transcript with every first-batch item kind', () => {
  const transcript = applyAgentEvents(emptyTranscript(), codexEvents());
  const items = transcript.order.map(id => transcript.items.get(id)!);
  assert.deepEqual(kinds(items), ['user', 'reasoning', 'plan', 'tool', 'command', 'fileChange', 'approval', 'question', 'assistant']);
  assert.equal(transcript.run.state, 'completed');
  const assistant = items.find(item => item.kind === 'assistant');
  assert.ok(assistant?.kind === 'assistant' && assistant.state === 'completed' && assistant.phase === 'final');
  assert.match(assistant.text, /^Here is a draft\. .* before it runs\.$/);
  const reasoning = items.find(item => item.kind === 'reasoning');
  assert.ok(reasoning?.kind === 'reasoning' && reasoning.text.startsWith('Checking which feed sources'));
  const command = items.find(item => item.kind === 'command');
  assert.ok(command?.kind === 'command' && command.state === 'completed' && command.exitCode === 0 && command.output.split('\n').length === 3);
  const plan = items.find(item => item.kind === 'plan');
  assert.ok(plan?.kind === 'plan');
  assert.deepEqual(plan.steps.map(step => step.status), ['completed', 'inProgress', 'pending']);
  const diff = items.find(item => item.kind === 'fileChange');
  assert.ok(diff?.kind === 'fileChange');
  assert.deepEqual(diff.files.map(file => [file.path, file.change, file.additions, file.deletions]), [
    ['src/features/automation/runtime/feedDigest.ts', 'update', 3, 1], ['docs/automations/digest.md', 'add', 2, 0]]);
  // No reply was given before turn/completed: the requests can no longer be answered.
  const approval = items.find(item => item.kind === 'approval');
  assert.ok(approval?.kind === 'approval' && approval.request === 'fileChange' && approval.replyId === '71' && approval.state === 'expired');
  const question = items.find(item => item.kind === 'question');
  assert.ok(question?.kind === 'question' && question.questions[0].options.length === 2 && question.questions[0].custom === true && question.state === 'dismissed');
  const open = applyAgentEvents(emptyTranscript(), codexEvents(codexTurnFrames().slice(0, -1)));
  assert.equal(open.run.state, 'running');
  assert.ok([...open.items.values()].some(item => item.kind === 'approval' && item.state === 'pending'));
});

test('Stopping a turn closes its pending cards and live items', () => {
  const context = openCodeStreamContext(OPENCODE_FIXTURE_SESSION);
  const frames = openCodeTurnFrames(); const cut = frames.findIndex(frame => frame.type === 'question.asked') + 1;
  let transcript = applyAgentEvents(emptyTranscript(), frames.slice(0, cut).flatMap(frame => openCodeEvent(frame, context)));
  assert.ok([...transcript.items.values()].some(item => item.kind === 'reasoning' && item.state === 'running'));
  transcript = applyAgentEvents(transcript, openCodeEvent({ type: 'session.error', properties: { sessionID: OPENCODE_FIXTURE_SESSION, error: { name: 'MessageAbortedError', data: {} } } }, context));
  const states = [...transcript.items.values()].map(item => [item.kind, 'state' in item ? item.state : '-']);
  assert.deepEqual(states.filter(([kind]) => ['reasoning', 'approval', 'question'].includes(kind as string)), [['reasoning', 'completed'], ['approval', 'expired'], ['question', 'dismissed']]);
  assert.equal(transcript.run.state, 'interrupted');
});

test('Codex: informational frames, retried errors and unknown requests add nothing; replies use the native shapes', () => {
  assert.deepEqual(codexNotification('thread/status/changed', { threadId: CODEX_FIXTURE_THREAD }), []);
  assert.deepEqual(codexNotification('error', { error: { message: 'busy' }, willRetry: true, threadId: 't', turnId: 'x' }), []);
  assert.equal(codexServerRequest('account/chatgptAuthTokens/refresh', 1, {}), null);
  assert.deepEqual(codexApprovalResult('approve'), { decision: 'accept' });
  assert.deepEqual(codexApprovalResult('decline'), { decision: 'decline' });
  assert.deepEqual(codexQuestionResult({ when: ['07:00 daily'] }), { answers: { when: { answers: ['07:00 daily'] } } });
  const failed = codexNotification('turn/completed', { turn: { id: 't1', status: 'failed', error: { message: 'Usage limit reached.' } } });
  assert.deepEqual(failed, [{ type: 'turn', turnId: 't1', state: 'failed', error: 'Usage limit reached.' }]);
  // Reopening from the engine's own storage: a thread/turns/list page maps with the same item reader.
  const history = codexTurnsToItems([{ id: 't0', items: [{ type: 'userMessage', id: 'u0', content: [{ type: 'text', text: 'Hi' }] }, { type: 'agentMessage', id: 'a0', text: 'Hello', phase: null }, { type: 'hookPrompt', id: 'h0', fragments: [] }] }]);
  assert.deepEqual(history.map(item => [item.kind, item.id, item.turnId]), [['user', 'u0', 't0'], ['assistant', 'a0', 't0']]);
});

test('OpenCode frames map to the same model; other sessions are ignored', () => {
  const context = openCodeStreamContext(OPENCODE_FIXTURE_SESSION);
  const transcript = applyAgentEvents(emptyTranscript(), openCodeTurnFrames().flatMap(frame => openCodeEvent(frame, context)));
  const items = transcript.order.map(id => transcript.items.get(id)!);
  assert.deepEqual(kinds(items), ['user', 'reasoning', 'tool', 'command', 'plan', 'approval', 'question', 'assistant', 'fileChange']);
  assert.equal(transcript.run.state, 'completed');
  assert.ok(!items.some(item => 'text' in item && item.text === 'Another session.'));
  const assistant = items.find(item => item.kind === 'assistant');
  assert.ok(assistant?.kind === 'assistant' && assistant.state === 'completed' && assistant.text === 'Two automations read the feed: the morning digest and the cyber watch.');
  const reasoning = items.find(item => item.kind === 'reasoning');
  assert.ok(reasoning?.kind === 'reasoning' && reasoning.text === 'The automation store lists each run with its consent window.');
  const tool = items.find(item => item.kind === 'tool');
  assert.ok(tool?.kind === 'tool' && tool.state === 'completed' && tool.summary === 'Search the feed for "automation"');
  const command = items.find(item => item.kind === 'command');
  assert.ok(command?.kind === 'command' && command.command === 'ls src/features/automation' && command.exitCode === 0);
  const plan = items.find(item => item.kind === 'plan');
  assert.ok(plan?.kind === 'plan' && plan.steps[1].status === 'inProgress');
  const approval = items.find(item => item.kind === 'approval');
  assert.ok(approval?.kind === 'approval' && approval.replyId === 'per_1' && approval.detail.includes('feedDigest.ts'));
  const question = items.find(item => item.kind === 'question');
  assert.ok(question?.kind === 'question');
  assert.deepEqual(openCodeQuestionReply(question, { 0: ['No'] }), { answers: [['No']] });
  assert.deepEqual(openCodePermissionReply('approve'), { reply: 'once' });
  assert.deepEqual(openCodePermissionReply('decline'), { reply: 'reject' });
  const aborted = openCodeEvent({ type: 'session.error', properties: { sessionID: OPENCODE_FIXTURE_SESSION, error: { name: 'MessageAbortedError', data: {} } } }, context);
  assert.deepEqual(aborted, [{ type: 'turn', turnId: OPENCODE_FIXTURE_SESSION, state: 'interrupted' }]);
  const history = openCodeMessagesToItems([{ info: { role: 'user' }, parts: [{ id: 'p1', type: 'text', text: 'Hi' }] }, { info: { role: 'assistant' }, parts: [{ id: 'p2', type: 'step-start' }, { id: 'p3', type: 'text', text: 'Hello' }] }]);
  assert.deepEqual(history.map(item => [item.kind, item.id]), [['user', 'p1'], ['assistant', 'p3']]);
});

test('Transcript bounds: 500 items, 64 KiB command output head and tail, untouched items keep identity', () => {
  let transcript = applyAgentEvents(emptyTranscript(), Array.from({ length: AGENT_ITEM_LIMIT + 20 }, (_, index) => ({ type: 'item' as const, item: { id: `n${index}`, kind: 'notice' as const, tone: 'info' as const, text: String(index) } })));
  assert.equal(transcript.order.length, AGENT_ITEM_LIMIT);
  assert.equal(transcript.dropped, 20);
  assert.equal(transcript.order[0], 'n20');
  const before = transcript.items.get('n100');
  transcript = applyAgentEvents(transcript, [{ type: 'delta', id: 'live', kind: 'assistant', text: 'streaming' }]);
  assert.equal(transcript.items.get('n100'), before, 'a finished item is the same object after another item streams');
  const chunk = 'x'.repeat(10_000);
  let command = applyAgentEvents(emptyTranscript(), [{ type: 'item', item: { id: 'c', kind: 'command', command: 'yes', output: '', state: 'running' } }]);
  command = applyAgentEvents(command, Array.from({ length: 10 }, (_, index) => ({ type: 'delta' as const, id: 'c', kind: 'command' as const, text: index === 9 ? chunk.slice(0, -3) + 'END' : chunk })));
  const item = command.items.get('c');
  assert.ok(item?.kind === 'command');
  assert.equal(item.output.length, AGENT_OUTPUT_LIMIT / 2);
  assert.equal(item.tail?.length, AGENT_OUTPUT_LIMIT / 2);
  assert.ok(item.tail?.endsWith('END'));
  assert.equal(item.output.length + (item.tail?.length || 0) + (item.omitted || 0), 100_000);
});

test('Unified diff splitting keeps renames and counts only body lines', () => {
  const files = splitUnifiedDiff('diff --git a/a.ts b/b.ts\nsimilarity index 90%\n--- a/a.ts\n+++ b/b.ts\n@@ -1 +1 @@\n-old\n+new\n');
  assert.deepEqual(files.map(file => [file.path, file.movedTo, file.additions, file.deletions]), [['a.ts', 'b.ts', 1, 1]]);
});
