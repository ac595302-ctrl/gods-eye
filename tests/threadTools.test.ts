import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** A native thread keeps the tools it was started with. A chat that has a new tool goes on in a new thread with its own
 * words (26 Dec 2026: a chat from before the live sources said that X, Bluesky and the aircraft layers were "unavailable
 * in this session"). No model and no network. */
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'thread-tools-')); process.env.GODS_EYE_DATA_DIR = data;
const { EncryptedResearchConversationStore } = await import('../src/features/ask-ai/server/research/conversationStore');
const { createResearchConversationPersistence, chatSoFar } = await import('../src/features/ask-ai/server/research/conversationAdapter');
const { createCodexResearchEngine } = await import('../src/features/ask-ai/server/research/codexEngine');
const { ResearchService } = await import('../src/features/ask-ai/server/research/researchService');

const store = new EncryptedResearchConversationStore(path.join(data, 'research-conversations.json')), chats = createResearchConversationPersistence(store);
const project = store.createProject({ name: 'P' }), chat = store.createConversation({ projectId: project.id, title: 'Long investigation' }), long = `Start of the answer. ${'word '.repeat(12_000)}End of the answer.`;
const ask = (question: string) => { const requestKey = crypto.randomUUID(); store.acceptQuestion(chat.id, { requestKey, question }); return requestKey; };
const answer = (requestKey: string, text: string, finalStatus: 'completed' | 'failed' = 'completed') => store.appendCompletedMessage(chat.id, { requestKey, text, citations: [], traces: [], finalStatus } as any);
answer(ask('First question'), long); answer(ask('Second question'), 'Half an answer', 'failed'); ask('The question of this turn');

const said = chatSoFar(store.getConversation(chat.id));
assert.match(said, /^PERSON:\nFirst question\n\nYOUR ANSWER:\nStart of the answer\./); assert.ok(said.includes('End of the answer.'), 'a long answer goes along whole');
assert.match(said, /YOUR ANSWER \(stopped before its end\):\nHalf an answer$/); assert.ok(!said.includes('The question of this turn'), 'this turn brings its own question');
const huge = { messages: Array.from({ length: 4 }, (_, index) => ({ id: String(index), role: index % 2 ? 'assistant' : 'user', text: `${index} ${'x'.repeat(60_000)}`, finalStatus: index % 2 ? 'completed' : null })), contextSummary: null } as any, bounded = chatSoFar(huge);
assert.ok(bounded.length < 101_000); assert.match(bounded, /^\[2 older messages are in the saved chat\]/); assert.match(bounded, /[\d,]+ more characters of this message are in the saved chat\]/, 'what does not fit is named');

const engine = createCodexResearchEngine({ codexPath: process.execPath, nativeCodexHome: path.join(data, 'home'), tempRoot: data, sessionRoot: path.join(data, 'native') });
const binding = 'b'.repeat(64), first = chats.nativeSession!(chat.id, 'codex', binding), threadId = '01a2b145-3c54-7e73-a4d7-1021e1445315'; first.onThreadId(threadId);
const session = () => chats.nativeSession!(chat.id, 'codex', binding), day = path.join(data, 'native', 'codex', first.key, 'codex-home', 'sessions', '2026', '12', '26'), record = path.join(day, `rollout-2026-12-26T01-33-54-${threadId}.jsonl`);
assert.equal(await engine.threadTools!(session()), null, 'no record, no claim');
fs.mkdirSync(day, { recursive: true });
const write = (tools: string[] | null) => fs.writeFileSync(record, `${JSON.stringify({ type: 'session_meta', payload: { id: threadId, base_instructions: 'é'.repeat(400_000), ...(tools ? { dynamic_tools: tools.map(name => ({ name })) } : {}) } })}\n{"type":"event"}\n`);
write(null); assert.equal(await engine.threadTools!(session()), null);
write(['memory_search', 'feed_search']); assert.deepEqual([...(await engine.threadTools!(session()))!], ['memory_search', 'feed_search']);

const service = new ResearchService({ engines: [engine], scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => ({}) } as any) as any, tools = (...names: string[]) => names.map(name => ({ name }));
let went = await service.threadWith(engine, session(), tools('feed_search')); assert.deepEqual([went.session.key, went.session.threadId, went.earlier], [first.key, threadId, ''], 'a thread that has the tools goes on');
went = await service.threadWith(engine, session(), tools('feed_search', 'live_search')); assert.notEqual(went.session.key, first.key); assert.equal(went.session.threadId, undefined); assert.equal(went.earlier, said);
went.session.onThreadId('01a2b145-3c54-7e73-a4d7-aaaaaaaaaaaa'); const next = session(); assert.deepEqual([next.key, next.threadId], [went.session.key, '01a2b145-3c54-7e73-a4d7-aaaaaaaaaaaa'], 'the chat keeps the new thread under the same grants');
const again = await service.threadWith({ threadTools: async () => new Set(['feed_search']) }, next, tools('live_search')); assert.equal(again.session.key, next.key, 'a runtime that leaves a tool out does not start a new thread at every turn');
fs.rmSync(data, { recursive: true, force: true });
console.log('thread tools: ok');
