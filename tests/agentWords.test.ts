import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAgentEvents, emptyTranscript, type AgentItem } from '../src/shared/agentSessions';
import { blocksOf, chatLine, chatTitlePreview, dayWord, diffRows, duration, noteMessage, stepOf, testResult, workLines } from '../src/features/external-apps/ui/agents/agentWords';
import { codexThreadItem } from '../src/features/ask-ai/runtime/agentProtocol/codexProtocol';

test('times and states are plain words', () => {
  assert.equal(duration(130_000), '2 min 10 s'); assert.equal(duration(3_900_000), '1 h 5 min'); assert.equal(duration(44_000), '44 s');
  const now = new Date(2026, 11, 20, 12).getTime(), chat = { id: 'a', engine: 'codex' as const, title: 'A', updatedAt: now };
  assert.equal(dayWord(new Date(2026, 11, 19, 23).getTime(), now), 'Yesterday'); assert.equal(dayWord(new Date(2026, 11, 17, 9).getTime(), now), 'Thursday'); assert.equal(dayWord(new Date(2026, 10, 2, 9).getTime(), now), '2 November');
  assert.deepEqual(chatLine({ ...chat, state: 'running', waiting: 'approval', startedAt: now }, now), { text: 'Waits for your yes', waits: true });
  assert.equal(chatLine({ ...chat, state: 'running', startedAt: now - 250_000 }, now).text, 'Working, 4 min'); assert.equal(chatLine({ ...chat, state: 'completed', changed: 2 }, now).text, 'Done, 2 files');
});
test('chat title previews keep complete leading phrases and never split a word', () => {
  const alert = 'Harbor notice, score 72 of 100 (based on local review rules). Explain the port closures and check the available reports.';
  assert.equal(chatTitlePreview(alert, 44), 'Harbor notice, score 72 of 100');
  assert.equal(chatTitlePreview(alert, 52), 'Harbor notice, score 72 of 100');
  assert.equal(chatTitlePreview('Read the morning digest. Explain every source and identify the duplicate reports', 44), 'Read the morning digest');
  assert.equal(chatTitlePreview('Compare the current monthly changes between markets', 31), 'Compare the current monthly');
  assert.equal(chatTitlePreview('Short title', 44), 'Short title');
});
test('a test result is stated only when the output of a test command states it', () => {
  assert.deepEqual(testResult('npm test', '14 tests, 14 passed in 3.1 s'), { passed: 14, failed: 0 });
  assert.deepEqual(testResult('npx vitest run', ' Tests  2 failed | 12 passed (14)'), { passed: 12, failed: 2 });
  assert.equal(testResult('npm test', 'ok'), null); assert.equal(testResult('cat notes.txt', '9 passed'), null);
});
test('steps become the drawn lines, and shell wrapping is not shown', () => {
  const read = codexThreadItem({ type: 'commandExecution', id: 'c', command: "/bin/zsh -lc 'cat a.css b.js c.md'", status: 'completed', exitCode: 0, commandActions: ['a.css', 'b.js', 'c.md'].map(name => ({ type: 'read', name, path: name })) })!;
  const file = (path: string) => ({ path, change: 'update' as const, diff: '', additions: 1, deletions: 0 });
  const items: AgentItem[] = [read, { id: 'f', kind: 'fileChange', state: 'completed', files: [file('src/colors.css'), file('page.js')] }, { id: 't', kind: 'command', command: "/bin/zsh -lc 'npm test'", output: '14 passed', exitCode: 0, state: 'completed' }];
  assert.deepEqual(workLines(items).map(line => line.text), ['Read 3 files', 'Changed colors.css and page.js', 'Ran the tests: 14 passed']);
  assert.equal(stepOf({ id: 'x', kind: 'tool', name: 'refused', summary: 'git push', state: 'declined', detail: 'It leaves the folder.' }).text, 'Not allowed: git push');
  assert.equal(stepOf({ id: 'y', kind: 'command', command: 'npm run build', output: '', exitCode: 2, state: 'failed' }).note, 'It ended with fault 2.');
});
test('steps in a row are one block that keeps its identity, and a waiting change stands alone', () => {
  const items: AgentItem[] = [{ id: 'u', turnId: 't', kind: 'user', text: 'Hi' }, { id: 'r', turnId: 't', kind: 'reasoning', text: 'x', state: 'completed' }, { id: 'm', turnId: 't', kind: 'tool', name: 'memory_search', summary: 'x', state: 'completed' }, { id: 'w', turnId: 't', kind: 'fileChange', files: [], state: 'completed', decision: 'open' }, { id: 'a', turnId: 't', kind: 'assistant', text: 'Yes', state: 'running' }];
  const first = applyAgentEvents(emptyTranscript(), items.map(item => ({ type: 'item' as const, item }))), blocks = blocksOf(first);
  assert.deepEqual(blocks.map(block => block.kind), ['user', 'work', 'fileChange', 'assistant']);
  const next = blocksOf(applyAgentEvents(first, [{ type: 'delta', id: 'a', kind: 'assistant', text: '!' }]), new Map(blocks.map(block => [block.key, block])));
  assert.equal(next[1], blocks[1]); assert.notEqual(next[3], blocks[3]);
});
test('a diff has the numbers of the file, and a note names its line', () => {
  const rows = diffRows({ diff: '--- a/c.css\n+++ b/c.css\n@@ -1,3 +1,3 @@\n :root {\n-  --page: white;\n+  --page: black;\n }\n@@ -20 +20 @@\n-a\n+-- b' });
  assert.deepEqual(rows.map(row => [row.kind, row.number]), [['same', 1], ['del', 2], ['add', 2], ['same', 3], ['gap', undefined], ['del', 20], ['add', 20]]);
  assert.equal(rows.at(-1)!.text, '-- b');
  assert.equal(noteMessage('c.css', rows[2], ' Softer. '), 'In c.css, line 2 (--page: black;): Softer.');
});
