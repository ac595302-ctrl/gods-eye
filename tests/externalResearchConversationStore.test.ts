import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { homeProject } from '../src/shared/researchConversations';
import { EncryptedResearchConversationStore, ResearchConversationStore, type ResearchConversationStoreApi } from '../src/features/ask-ai/server/research/conversationStore';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'research-conversation-store-'));
const file = path.join(root, 'conversations.json');
const originalKey = process.env.GODS_EYE_VAULT_KEY;
process.env.GODS_EYE_VAULT_KEY = 'research-conversation-test-key-never-print';

try {
  const store = new EncryptedResearchConversationStore(file);
  assert.ok(new ResearchConversationStore(file));
  const project = store.createProject({ name: 'Shipping research', workspace: 'operations', description: 'private-project-description' });
  const conversation = store.createConversation({ projectId: project.id, title: 'Port status' });
  const requestKey = 'research-request-fixture-0001';
  const accepted = store.acceptQuestion(conversation.id, { requestKey, question: 'Summarize the latest port status.' });
  assert.equal(accepted.role, 'user');
  assert.equal(store.acceptQuestion(conversation.id, { requestKey, question: 'Summarize the latest port status.' }).id, accepted.id,
    'replayed accepted requests return the original user message');
  assert.throws(() => store.acceptQuestion(conversation.id, { requestKey, question: 'Different question.' }), /Request key/);

  const citation = { id: 'C1', provider: 'x' as const, remoteId: '1234567890', title: 'Port authority update', url: 'https://example.test/port', author: 'Port Authority', date: '2026-09-28' };
  const trace = { id: 'trace-1', tool: 'research_search', summary: 'Searched approved X scope.', state: 'completed' as const, itemCount: 1 };
  const input = { requestKey, text: 'The port authority reported normal operations [C1].', citations: [citation], traces: [trace], finalStatus: 'completed' as const, engine: 'codex' as const, model: 'fixture-model' };
  const result = store.appendCompletedMessage(conversation.id, input);
  assert.equal(result.role, 'assistant');
  assert.equal(result.engine, 'codex');
  assert.equal(result.model, 'fixture-model');
  assert.deepEqual(result.citations, [citation]);
  assert.deepEqual(result.traces, [trace]);
  assert.equal(result.finalStatus, 'completed');
  assert.equal(store.appendCompletedMessage(conversation.id, input).id, result.id, 'completed-result writes are idempotent by requestKey');
  assert.throws(() => store.appendCompletedMessage(conversation.id, { ...input, text: 'conflicting result' }), /different result/);

  const summary = store.setContextSummary(conversation.id, { text: 'Operator-approved summary, revision one.', approved: true });
  assert.equal(summary.throughMessageId, result.id, 'the approved context records its history cutoff');
  assert.equal(summary.revision, 1);
  const editedSummary = store.setContextSummary(conversation.id, { text: 'Operator-edited summary.', approved: true });
  assert.equal(editedSummary.revision, 2);
  assert.equal(editedSummary.throughMessageId, result.id);
  assert.throws(() => store.setContextSummary(conversation.id, { text: 'Unapproved', approved: false } as never), /approval/);

  const restarted = new EncryptedResearchConversationStore(file);
  assert.deepEqual(restarted.listProjects(), [project]);
  assert.equal(restarted.listConversations({ projectId: project.id, limit: 1 })[0]?.messageCount, 2);
  const loaded = restarted.getConversation(conversation.id);
  assert.equal(loaded.acceptedQuestion, 'Summarize the latest port status.');
  assert.equal(loaded.messages.length, 2, 'approved context does not delete or compact messages');
  assert.equal(loaded.contextSummary?.throughMessageId, result.id);
  assert.throws(() => restarted.listProjects({ limit: 101 }), /list/i);
  assert.throws(() => restarted.getConversation('not-a-uuid'), /ID/);

  const native = store.nativeSession(conversation.id, 'codex', 'scope-binding-a');
  store.bindNativeThread(conversation.id, 'codex', native.key, 'native-thread-test');
  assert.deepEqual(restarted.nativeSession(conversation.id, 'codex', 'scope-binding-a'), { key: native.key, threadId: 'native-thread-test' });
  const rotated = store.nativeSession(conversation.id, 'codex', 'scope-binding-b');
  assert.notEqual(rotated.key, native.key, 'changed permission bindings create a new private native owner');
  assert.equal(rotated.threadId, undefined);
  assert.throws(() => store.bindNativeThread(conversation.id, 'codex', native.key, 'old-thread'), /ownership changed/);
  assert.throws(() => store.bindNativeThread(conversation.id, 'codex', rotated.key, '../foreign-thread'), /Invalid native thread/);
  const fork = store.forkConversation(conversation.id);
  assert.equal(fork.messages.length, 2);
  assert.equal(fork.nativeSessions, undefined, 'forks never inherit native thread permissions');
  assert.notEqual(fork.messages[0].id, accepted.id);
  assert.notEqual(fork.messages[0].requestKey, requestKey);
  assert.equal(fork.contextSummary?.throughMessageId, fork.messages[1].id);
  assert.equal(store.updateConversation(fork.id, { title: 'Renamed', archived: true }).archived, true);
  assert.throws(() => store.acceptQuestion(fork.id, { requestKey: 'archived-test-question', question: 'Blocked' }), /Restore/);
  assert.equal(store.updateConversation(fork.id, { archived: false }).title, 'Renamed');

  assert.equal(fs.existsSync(file), false, 'nothing is written in the old single file');
  const names = fs.readdirSync(store.folder).sort(); assert.deepEqual(names, [conversation.id, fork.id].map(id => `${id}.gec`).concat('index.geci').sort(), 'one file for each chat, and the list');
  const sealed = Object.fromEntries(names.map(name => [name, fs.readFileSync(path.join(store.folder, name))]));
  for (const [name, bytes] of Object.entries(sealed)) {
    assert.doesNotMatch(bytes.toString('latin1'), /Shipping research|private-project-description|latest port status|Port Authority update|Operator-edited summary|native-thread-test|scope-binding/);
    assert.equal(fs.statSync(path.join(store.folder, name)).mode & 0o777, 0o600);
  }
  const unchanged = (why: string) => { for (const [name, bytes] of Object.entries(sealed)) assert.ok(fs.readFileSync(path.join(store.folder, name)).equals(bytes), why); };

  process.env.GODS_EYE_VAULT_KEY = 'different-test-key';
  assert.throws(() => new EncryptedResearchConversationStore(file).listProjects(), /authenticated|read/);
  assert.throws(() => new EncryptedResearchConversationStore(file).createProject({ name: 'Over it' }), /authenticated|read/);
  unchanged('key loss never overwrites encrypted conversations');
  process.env.GODS_EYE_VAULT_KEY = 'research-conversation-test-key-never-print';

  // A damaged chat does not lock the others; a damaged list is never written over.
  const own = store.chatPath(conversation.id), broken = Buffer.from(sealed[path.basename(own)]); broken[broken.length - 3] ^= 1; fs.writeFileSync(own, broken);
  const later = new EncryptedResearchConversationStore(file);
  assert.throws(() => later.getConversation(conversation.id), /authenticated|read/); assert.throws(() => later.acceptQuestion(conversation.id, { requestKey: 'over-a-damaged-chat', question: 'Now?' }), /authenticated|read/);
  assert.ok(fs.readFileSync(own).equals(broken), 'tampering does not trigger destructive recovery'); assert.equal(later.getConversation(fork.id).title, 'Renamed');
  fs.copyFileSync(store.chatPath(fork.id), own); assert.throws(() => new EncryptedResearchConversationStore(file).getConversation(conversation.id), /authenticated|read/, 'the file of another chat is refused');
  fs.writeFileSync(own, sealed[path.basename(own)]); assert.equal(new EncryptedResearchConversationStore(file).getConversation(conversation.id).messages.length, 2);

  const plaintextFile = path.join(root, 'plaintext.json');
  fs.writeFileSync(plaintextFile, JSON.stringify({ projects: [], conversations: [] }), { mode: 0o600 });
  assert.throws(() => new EncryptedResearchConversationStore(plaintextFile).listProjects(), /authenticated|read/);
  assert.equal(fs.readFileSync(plaintextFile, 'utf8'), '{"projects":[],"conversations":[]}');

  const lifecycle = new EncryptedResearchConversationStore(path.join(root, 'lifecycle.json'));
  const disposableProject = lifecycle.createProject({ name: 'Lifecycle', workspace: 'test' });
  {
    // A project goes and its chats stay, with their dates; one in the Recycle Bin too. Undo files the same chats again.
    const home = lifecycle.createProject({ name: 'Home', workspace: 'filing' }), ports = lifecycle.createProject({ name: 'Ports', workspace: 'filing' });
    const kept = lifecycle.createConversation({ projectId: ports.id, title: 'Kept' }), binned = lifecycle.createConversation({ projectId: ports.id, title: 'Binned' }); lifecycle.trashConversation!(binned.id);
    const before = lifecycle.getConversation(kept.id).updatedAt, { project: gone, moved } = lifecycle.dissolveProject(ports.id, home.id);
    assert.equal(gone.name, 'Ports'); assert.deepEqual([...moved].sort(), [kept.id, binned.id].sort());
    assert.equal(lifecycle.getConversation(kept.id).projectId, home.id); assert.equal(lifecycle.getConversation(kept.id).updatedAt, before, 'filing is not a change of the chat');
    assert.throws(() => lifecycle.dissolveProject(home.id, home.id)); assert.throws(() => lifecycle.dissolveProject(home.id, ports.id), /not found/i);
    const again = lifecycle.createProject({ name: 'Ports', workspace: 'filing' }); assert.equal(lifecycle.fileConversations([...moved, crypto.randomUUID()], again.id), 2);
    assert.deepEqual(lifecycle.conversationIndex().filter(chat => chat.projectId === again.id).map(chat => chat.id), [kept.id], 'the list leaves out the Recycle Bin');
    assert.equal(homeProject(lifecycle.listProjects(), 'filing')?.id, home.id, 'new chats go to the first project of the feature, not to the newest');
    lifecycle.deleteConversation!(kept.id); lifecycle.deleteConversation!(binned.id); lifecycle.deleteProject!(again.id); lifecycle.deleteProject!(home.id);
  }
  const disposableConversation = lifecycle.createConversation({ projectId: disposableProject.id, title: 'Delete test' });
  assert.throws(() => lifecycle.deleteProject(disposableProject.id), /conversations/);
  lifecycle.deleteConversation(disposableConversation.id);
  lifecycle.deleteProject(disposableProject.id);
  assert.deepEqual(lifecycle.listProjects(), []);

  // No limit but the disk: the old single file of all chats held 20 MB, about 13 long investigations (F-903).
  const large = new EncryptedResearchConversationStore(path.join(root, 'large.json')), largeProject = large.createProject({ name: 'Large' }).id, report = Array.from({ length: 24_000 }, (_, at) => `Paragraph ${at} of ${crypto.randomUUID()}.`).join('\n');
  const chats = Array.from({ length: 30 }, (_, at) => large.createConversation({ projectId: largeProject, title: `Long research ${at}` }).id);
  for (const [at, id] of chats.entries()) { const key = `large-store-request-${String(at).padStart(4, '0')}`; large.acceptQuestion(id, { requestKey: key, question: 'All of it?' }); large.appendCompletedMessage(id, { requestKey: key, text: report, citations: [], traces: [], finalStatus: 'completed' }); }
  assert.ok(large.storageIndex().reduce((sum, chat) => sum + chat.recordBytes, 0) > 35_000_000, 'the chats together are far over the old limit');
  const listing = performance.now(); const reopened = new EncryptedResearchConversationStore(large.filePath); assert.equal(reopened.conversationIndex().length, 30); assert.ok(performance.now() - listing < 200, 'the list opens no chat');
  const untouched = fs.statSync(large.chatPath(chats[0])).mtimeMs; reopened.acceptQuestion(chats[9], { requestKey: 'large-store-second-turn', question: 'And?' }); assert.equal(fs.statSync(large.chatPath(chats[0])).mtimeMs, untouched, 'a change writes its own chat only');
  assert.throws(() => reopened.acceptQuestion(chats[3], { requestKey: 'large-store-second-turn', question: 'And?' }), /already used/, 'a request key of another chat is refused');
  reopened.updateConversation(chats[2], { title: 'Moved' }); assert.equal(fs.existsSync(large.chatPath(chats[2])), true); reopened.deleteConversation(chats[2]); assert.equal(fs.existsSync(large.chatPath(chats[2])), false, 'a chat deleted forever leaves no file');

  // The single file of the build before: taken over once, kept for that build, and what it changes there is taken over too.
  const { encryptLocalSecret, decryptLocalSecret } = await import('../src/platform/workspace/server/workspaceStore');
  const SINGLE = 'gods-eye.research-conversations.v1', single = path.join(root, 'single.json');
  const writeSingle = (state: unknown) => fs.writeFileSync(single, JSON.stringify({ schema: SINGLE, algorithm: 'aes-256-gcm', ...encryptLocalSecret(JSON.stringify(state), SINGLE) }));
  const readSingle = () => JSON.parse(decryptLocalSecret(JSON.parse(fs.readFileSync(single, 'utf8')), SINGLE));
  const old = { schema: SINGLE, projects: store.listProjects(), conversations: [store.getConversation(conversation.id), store.getConversation(fork.id)],
    requests: [{ requestKey, conversationId: conversation.id, question: accepted.text, userMessageId: accepted.id, resultMessageId: store.getConversation(conversation.id).messages[1].id, status: 'completed' }, { requestKey: 'deleted-long-ago-key', conversationId: null, question: '', userMessageId: null, resultMessageId: null, status: 'deleted' }] };
  writeSingle(old);
  const upgraded = new EncryptedResearchConversationStore(single);
  assert.deepEqual(upgraded.getConversation(conversation.id), old.conversations[0], 'the upgrade keeps every word and the native thread'); assert.deepEqual(upgraded.getConversation(fork.id), old.conversations[1]);
  assert.equal(upgraded.acceptQuestion(conversation.id, { requestKey, question: accepted.text }).id, accepted.id, 'a repeat of a saved request is still the same one');
  assert.throws(() => upgraded.acceptQuestion(conversation.id, { requestKey: 'deleted-long-ago-key', question: 'Again' }), /already used/);
  const newer = structuredClone(old); newer.conversations[1].title = 'Changed in the older build'; newer.conversations[1].updatedAt = new Date(Date.now() + 1000).toISOString(); newer.conversations[0].title = 'Not newer'; writeSingle(newer);
  assert.equal(upgraded.getConversation(fork.id).title, 'Changed in the older build'); assert.equal(upgraded.getConversation(conversation.id).title, old.conversations[0].title);
  upgraded.deleteConversation(fork.id); assert.deepEqual(readSingle().conversations.map((chat: { id: string }) => chat.id), [conversation.id], 'a chat deleted forever leaves the old file too');
  assert.equal(upgraded.conversationIndex().length, 1, 'and does not come back from it');
  assert.equal(upgraded.retireOldFile(), false); assert.equal(upgraded.retireOldFile(Date.now() + 15 * 86_400_000), true); assert.equal(fs.existsSync(single), false); assert.equal(new EncryptedResearchConversationStore(single).conversationIndex().length, 1);
} finally {
  if (originalKey == null) delete process.env.GODS_EYE_VAULT_KEY;
  else process.env.GODS_EYE_VAULT_KEY = originalKey;
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('Encrypted research conversation persistence, idempotence, citation provenance, approved context cutoff, and bounds passed.');
