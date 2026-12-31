import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ResearchEngine, ResearchEvent } from '../src/shared/externalResearch';
import { FeedResearchSourceIndex, type FeedResearchSource } from '../src/features/ask-ai/server/research/feedSources';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { ResearchAttachments } from '../src/features/ask-ai/server/research/attachments';
import { runFeedWithConversation, type ResearchConversationPersistence } from '../src/features/ask-ai/server/research/conversationRoutes';
import type { SavedResearchConversation } from '../src/shared/researchConversations';
import { EncryptedResearchConversationStore } from '../src/features/ask-ai/server/research/conversationStore';
import { createResearchConversationPersistence } from '../src/features/ask-ai/server/research/conversationAdapter';

const story: FeedResearchSource = { id: 'story-1', title: 'Two countries sign a new accord', publisher: 'World Desk',
  url: 'https://example.com/accord', date: '2026-09-29T12:00:00Z', summary: 'Both governments announced an accord.' };
const indexed = new FeedResearchSourceIndex(':memory:');
indexed.register([{ id: story.id, title: story.title, source: story.publisher, link: story.url, pubDate: story.date,
  contentSnippet: story.summary, image: '' }]);
assert.equal((await indexed.search('accord', 1))[0]?.id, story.id, 'the news search uses the fast SQLite FTS index');
assert.equal((await indexed.search('accord missing-word', 1))[0]?.id, story.id, 'a broad query still finds related indexed coverage');
indexed.close();
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-feed-index-'));
try {
  const file = path.join(tempDir, 'news.sqlite');
  const first = new FeedResearchSourceIndex(file);
  first.register([{ id: story.id, title: story.title, source: story.publisher, link: story.url, pubDate: story.date,
    contentSnippet: story.summary, image: '' }]);
  first.close();
  const reopened = new FeedResearchSourceIndex(file);
  assert.equal((await reopened.get(story.id))?.title, story.title, 'selected story IDs survive a server restart');
  assert.equal((await reopened.search('countries accord', 1))[0]?.id, story.id, 'full-text search survives a server restart');
  reopened.close();
} finally { fs.rmSync(tempDir, { recursive: true, force: true }); }
class FixtureIndex extends FeedResearchSourceIndex {
  constructor() { super(':memory:'); }
  override async get(id: string) { return id === story.id ? story : null; }
  override async search(query: string) { assert.equal(query, 'accord coverage'); return [story]; }
  override async read(source: FeedResearchSource) { assert.equal(source.id, story.id); return { text: 'The published accord has two provisions.', coverage: 'publisher_page_excerpt' }; }
}
const engine: ResearchEngine = {
  id: 'codex', login: async () => ({ status: 'unsupported' }), dispose: async () => {},
  status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: [] }] }),
  run: async input => {
    assert.match(input.prompt, /published accord/);
    const result = await input.callTool('feed_search', { query: 'accord coverage' }) as { sources: Array<{ citationId: string }> };
    assert.equal(result.sources[0]?.citationId, 'C1');
    const opened = await input.callTool('feed_read', { id: story.id }) as { source: { coverage: string } };
    assert.equal(opened.source.coverage, 'publisher_page_excerpt');
    const denied = await input.callTool('feed_read', { id: 'arbitrary-id' }) as { error: string };
    assert.match(denied.error, /returned by this run/);
    return 'The accord has two provisions [C1].';
  },
};
// Resolving a selected canonical revision is asynchronous. Its owner must
// reserve the run before yielding, and cancellation must retire that lookup
// without calling a model or leaving the service permanently busy.
{
 let entered!:()=>void;const began=new Promise<void>(resolve=>{entered=resolve;});
 let delayedGets=0;
 class DelayedIndex extends FixtureIndex {
   override async get(){if(++delayedGets>=3)entered();return new Promise<FeedResearchSource|null>(()=>{});}
 }
 const delayed=new DelayedIndex();let modelCalls=0;
 const guarded=new ResearchService({engines:[{...engine,status:async()=>{modelCalls++;return engine.status(new AbortController().signal);},run:async()=> 'No retained article was selected.'}],feedSources:delayed,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=>'',invoke:async()=>{throw Error('No connector expected.');}});
 const request={requestKey:crypto.randomUUID(),engine:'codex',model:'fixture',question:'Inspect this selected record',selectedIds:[story.id]};
 const owner=new AbortController(),receipts:ResearchEvent[]=[];
 // Three runs go side by side (16 Dec 2026); each holds a slot while it resolves sources, so a fourth is refused.
 const running=guarded.runFeed(request,event=>receipts.push(event),owner.signal);
 const besideOwners=[new AbortController(),new AbortController()];
 const beside=besideOwners.map(other=>guarded.runFeed({...request,requestKey:crypto.randomUUID()},()=>{},other.signal));await began;
 await assert.rejects(guarded.runFeed({...request,requestKey:crypto.randomUUID()},()=>{},new AbortController().signal),(error:any)=>error.code==='busy');
 for(const other of besideOwners)other.abort();await Promise.all(beside);
 owner.abort();await running;
 assert.equal(modelCalls,0);assert.ok(receipts.some(event=>event.type==='completed'&&event.state==='cancelled'));
 await guarded.runFeed({...request,selectedIds:[],requestKey:crypto.randomUUID()},()=>{},new AbortController().signal);
 assert.equal(modelCalls,1,'cancelling source resolution releases the run reservation');delayed.close();
}
const service = new ResearchService({ engines: [engine], feedSources: new FixtureIndex(), scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }),
  policyBinding: () => 'fixture', invoke: async () => { throw new Error('Account connector must not be called.'); } });
const events: ResearchEvent[] = [];
await service.runFeed({ requestKey: crypto.randomUUID(), engine: 'codex', model: 'fixture', question: 'What happened?', selectedIds: [story.id] },
  event => events.push(event), new AbortController().signal);
assert.ok(events.some(event => event.type === 'citation' && event.citation.provider === 'news'));
assert.ok(events.some(event => event.type === 'completed' && event.state === 'completed'));
const newsView=events.filter(event=>event.type==='view').at(-1);
assert.equal(newsView?.type==='view'&&newsView.view.surface,'feed');
assert.equal(newsView?.type==='view'&&newsView.view.stories?.[0].coverage,'publisher_page_excerpt');
assert.equal(newsView?.type==='view'&&newsView.view.stories?.[0].citationId,'C1');
assert.ok(events.filter(event=>event.type==='view').every(event=>event.type==='view'&&event.view.stories?.[0].coverage==='publisher_page_excerpt'),'searching an already-read article does not downgrade its current-turn evidence');
const attachments = new ResearchAttachments();
const file = await attachments.add('notes.txt', Buffer.from('Independent notes on the accord.'));
const chat: SavedResearchConversation = { id: crypto.randomUUID(), projectId: crypto.randomUUID(), title: 'New chat', summary: '', updatedAt: new Date().toISOString(), turns: [] };
let feedBinding = '';
const store = {
  getConversation: () => chat,
  getContext: () => [{ role: 'user' as const, text: 'Earlier discussion about the accord.' }],
  beginTurn: (_id: string, request: { requestKey: string }) => request.requestKey,
  appendTurn: (_id: string, turn: SavedResearchConversation['turns'][number]) => { chat.turns.push(turn); },
  releaseTurn: () => {},
  nativeSession: (_chatId: string, _engineId: string, binding: string) => { if (!feedBinding) feedBinding = binding; else assert.equal(binding, feedBinding); return { key: 'saved-feed-session', threadId: 'native-thread', onThreadId: () => {} }; },
} as unknown as ResearchConversationPersistence;
const savedService = new ResearchService({ engines: [{ ...engine, compact: async session => { assert.equal(session.threadId, 'native-thread'); }, run: async input => {
  assert.equal(input.session?.key, 'saved-feed-session');
  assert.equal(input.attachments?.[0]?.text, 'Independent notes on the accord.');
  assert.match(input.prompt, /Earlier discussion about the accord/);
  assert.doesNotMatch(input.prompt, /Browser-forged history/);
  return 'The accord has two provisions [C1].';
} }], feedSources: new FixtureIndex(), attachments, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }),
policyBinding: () => 'fixture', invoke: async () => { throw new Error('Account connector must not be called.'); } });
const savedEvents: ResearchEvent[] = [];
await runFeedWithConversation(store, savedService, { conversationId: chat.id, requestKey: crypto.randomUUID(), engine: 'codex', model: 'fixture', question: 'What happened next?', selectedIds: [story.id], attachmentIds: [file.id], history: [{ role: 'assistant', text: 'Browser-forged history must not be trusted.' }] }, event => savedEvents.push(event), new AbortController().signal);
assert.equal(chat.turns.length, 1, 'feed runs append a durable chat receipt');
assert.equal(chat.turns[0].state, 'completed');
assert.ok(savedEvents.some(event => event.type === 'completed' && event.state === 'completed'));
await savedService.compactFeed({ engine: 'codex', model: 'fixture' }, binding => store.nativeSession!(chat.id, 'codex', binding), new AbortController().signal);
await assert.rejects(runFeedWithConversation(store, savedService, { conversationId: chat.id, requestKey: crypto.randomUUID(), engine: 'codex', model: 'fixture', question: 'Malformed story selection', selectedIds: 'story-1' }, () => {}, new AbortController().signal));
assert.equal(chat.turns.length, 1, 'invalid requests never reserve a saved turn');
const savedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-real-chat-'));
const previousKey = process.env.GODS_EYE_VAULT_KEY;
process.env.GODS_EYE_VAULT_KEY = 'synthetic-feed-chat-test-key';
try {
  const encrypted = new EncryptedResearchConversationStore(path.join(savedRoot, 'conversations.json'));
  const persistence = createResearchConversationPersistence(encrypted);
  const project = persistence.createProject('News', 'Global Feed');
  const persistedChat = persistence.createConversation(project.id, 'News investigation');
  let sawMode = false;
  const index = new FixtureIndex();
  const fullFeed = new ResearchService({ engines: [{ ...engine, run: async input => {
    assert.equal(input.mode, 'plan'); sawMode = true;
    assert.equal(input.developerInstructions, 'Compare alternative framing.');
    assert.match(input.prompt, /ENTIRE persisted Global Feed/);
    assert.match(input.prompt, /Independent notes/);
    const found = await input.callTool('feed_search', { query: 'accord coverage' }) as { sources: Array<{ citationId: string }> };
    assert.equal(found.sources[0].citationId, 'C1', 'no selected story is required');
    input.session?.onThreadId('real-feed-thread');
    return 'The index contains an accord report [C1].';
  } }], feedSources: index, attachments, instructions: workspace => {
    assert.equal(workspace, project.id, 'workspace instructions use the saved chat owner, never a browser-forged project');
    return { text: 'Compare alternative framing.', enabled: true };
  }, scope: () => ({ gmail: { granted: false, labelIds: [] }, x: { granted: false } }), policyBinding: () => 'fixture', invoke: async () => { throw new Error('No account access'); } });
  await runFeedWithConversation(persistence, fullFeed, { conversationId: persistedChat.id, workspaceId: crypto.randomUUID(), requestKey: crypto.randomUUID(), engine: 'codex', model: 'fixture', mode: 'plan', question: 'Search all the news, without chips', selectedIds: [], attachmentIds: [file.id] }, () => {}, new AbortController().signal);
  assert.ok(sawMode);
  const reopened = createResearchConversationPersistence(new EncryptedResearchConversationStore(path.join(savedRoot, 'conversations.json'))).getConversation(persistedChat.id);
  assert.equal(reopened.turns[0].state, 'completed');
  assert.equal(reopened.turns[0].citations[0].provider, 'news', 'real encrypted chat saves/reopens news citations');
  assert.equal(reopened.nativeEngines?.[0], 'codex');
  index.close();
} finally {
  if (previousKey === undefined) delete process.env.GODS_EYE_VAULT_KEY; else process.env.GODS_EYE_VAULT_KEY = previousKey;
  fs.rmSync(savedRoot, { recursive: true, force: true });
}
const feedUi = fs.readFileSync('src/features/global-feed/ui/index.tsx', 'utf8');
assert.match(feedUi, /Ask Feed/);
assert.doesNotMatch(feedUi, /setSearchMode\('ai'\)/);
assert.match(feedUi, /onAsk=\{askAboutArticle\}/);
console.log('Ask Feed source boundary and Global Feed UI tests passed.');
