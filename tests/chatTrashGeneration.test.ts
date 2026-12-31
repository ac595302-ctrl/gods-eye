import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express, { type RequestHandler } from 'express';
import { ChatFiles } from '../src/features/ask-ai/server/research/chatFiles';
import { registerChatStorageRoutes } from '../src/features/ask-ai/server/research/chatStorageRoutes';
import { createResearchConversationPersistence } from '../src/features/ask-ai/server/research/conversationAdapter';
import { registerConversationRoutes } from '../src/features/ask-ai/server/research/conversationRoutes';
import { EncryptedResearchConversationStore, type ChatTrashSelection } from '../src/features/ask-ai/server/research/conversationStore';
import type { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { changeTrashedChats } from '../src/features/ask-ai/ui/research/chatStorageClient';
import { conversationClient } from '../src/features/ask-ai/ui/research/conversationClient';
import { decryptLocalSecret, encryptLocalSecret } from '../src/platform/workspace/server/workspaceStore';

test('chat preview, Undo and group actions can only change the reviewed move, even with a frozen clock', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T12:00:00Z') });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trash-generations-'));
  const previousKey = process.env.GODS_EYE_VAULT_KEY;
  process.env.GODS_EYE_VAULT_KEY = crypto.randomUUID();
  t.after(() => {
    if (previousKey === undefined) delete process.env.GODS_EYE_VAULT_KEY;
    else process.env.GODS_EYE_VAULT_KEY = previousKey;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const store = new EncryptedResearchConversationStore(path.join(root, 'research-conversations.json'));
  const project = store.createProject({ name: 'Port research' });
  const { id } = store.createConversation({ projectId: project.id, title: 'Closed port' });
  const other = store.createConversation({ projectId: project.id, title: 'Canal' });
  const { key } = store.nativeSession(id, 'codex', 'synthetic');
  const thread = path.join(root, 'research-native', 'codex', key, 'receipt');
  fs.mkdirSync(path.dirname(thread), { recursive: true });
  fs.writeFileSync(thread, 'retained thread');
  store.acceptQuestion(id, { question: 'When did it close?', requestKey: crypto.randomUUID() });
  const files = new ChatFiles({ dataDir: root, tempRoot: path.join(root, 'empty') });
  const conversations = createResearchConversationPersistence(store, { forget: refs => { void files.forget(refs); } });
  const app = express(), pass: RequestHandler = (_req, _res, next) => next();
  app.use(express.json());
  const withdrawn: string[] = [];
  registerConversationRoutes(app, { store: conversations, read: pass, mutate: pass, operator: pass, service: {} as ResearchService });
  registerChatStorageRoutes(app, { conversations, files, requireRead: pass, requireMutation: pass, assertOperator() {},
    notes: { sync() {}, withdraw(chat, forever) { if (forever) withdrawn.push(chat.id); } } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => originalFetch(new URL(String(url), `http://127.0.0.1:${address.port}`), init);
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  const base = '/api/connectors/research/storage/trash';
  const read = async () => (await (await fetch(base)).json()).chats as (ChatTrashSelection & { trashedAt: string; updatedAt: string })[];
  const preview = (item: ChatTrashSelection) => fetch(`${base}/${item.id}?trashVersion=${item.trashVersion}`);
  const post = (route: string, body: unknown) => fetch(`${base}/${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const undo = await conversationClient.remove(id);
  const [old] = await read();
  assert.ok(old.trashVersion);
  assert.equal(undo.trashVersion, old.trashVersion);
  assert.equal((await (await preview(old)).json()).turns[0].question, 'When did it close?');
  const second = await conversationClient.remove(other.id);
  assert.equal((await changeTrashedChats('restore', [{ id, trashVersion: undo.trashVersion }])).restored, 1,
    'a different chat moving does not invalidate Undo');
  store.updateConversation(id, { title: 'Reopened port' });
  store.acceptQuestion(id, { question: 'When did it reopen?', requestKey: crypto.randomUUID() });
  await conversationClient.remove(id);
  const [current, peer] = await read();
  assert.equal(old.trashedAt, current.trashedAt);
  assert.equal(old.updatedAt, current.updatedAt);
  assert.notEqual(old.trashVersion, current.trashVersion);
  assert.equal(second.trashVersion, peer.trashVersion);
  assert.equal((await preview(old)).status, 409);
  assert.equal((await (await preview(current)).json()).turns[1].question, 'When did it reopen?');
  const before = fs.readFileSync(store.indexPath);
  for (const action of ['restore', 'delete'] as const) {
    for (const rows of [[old], [peer, old], [current, current], [{ id, trashVersion: peer.trashVersion }]]) {
      await assert.rejects(changeTrashedChats(action, rows), { status: 409, message: /Refresh Trash/ });
    }
    assert.equal((await post(action, { ids: [id], ...(action === 'delete' ? { confirm: true } : {}) })).status, 400);
  }
  assert.equal((await post('delete', { confirm: true, all: true })).status, 400);
  assert.equal((await post('delete', { chats: [{ id, trashVersion: current.trashVersion }] })).status, 400);
  assert.deepEqual(fs.readFileSync(store.indexPath), before, 'a stale member blocks the whole batch before any write');
  assert.deepEqual(withdrawn, []);
  assert.equal(fs.readFileSync(thread, 'utf8'), 'retained thread');
  assert.equal(store.getConversation(id).title, 'Reopened port');
  assert.equal((await changeTrashedChats('restore', [current, peer])).restored, 2);
  assert.equal(store.listConversations().length, 2);
  await assert.rejects(changeTrashedChats('delete', [current]), { status: 409 });
  // Same content and same instant. Neither a row digest alone nor the two timestamps distinguish these moves.
  await conversationClient.remove(id);
  const [again] = await read();
  assert.notEqual(again.trashVersion, current.trashVersion);
  await assert.rejects(changeTrashedChats('restore', [current]), { status: 409 });
  // A second store (or an earlier build) changes the sealed index during the preview's asynchronous read.
  const reopened = new EncryptedResearchConversationStore(store.filePath);
  assert.throws(() => reopened.changeTrash([again], 'delete'), /Refresh Trash/);
  const ready = conversations.ready;
  conversations.ready = async chatId => {
    reopened.trashConversation(chatId, true);
    reopened.trashConversation(chatId);
  };
  assert.equal((await preview(again)).status, 409);
  conversations.ready = ready;
  await assert.rejects(changeTrashedChats('delete', [again]), { status: 409 });
  assert.ok(fs.existsSync(thread));
  await conversationClient.remove(other.id);
  const fresh = await read();
  assert.equal((await changeTrashedChats('delete', fresh)).deleted, 2);
  assert.deepEqual(withdrawn.sort(), [id, other.id].sort());
  assert.equal(fs.existsSync(thread), false);
  assert.equal(fs.existsSync(store.chatPath(id)), false);
  assert.deepEqual(new EncryptedResearchConversationStore(store.filePath).storageIndex(), []);
});

test('legacy chats already in Trash acquire receipts without changing the old schema', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trash-legacy-'));
  const previousKey = process.env.GODS_EYE_VAULT_KEY;
  process.env.GODS_EYE_VAULT_KEY = crypto.randomUUID();
  t.after(() => {
    if (previousKey === undefined) delete process.env.GODS_EYE_VAULT_KEY;
    else process.env.GODS_EYE_VAULT_KEY = previousKey;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const schema = 'gods-eye.research-conversations.v1', file = path.join(root, 'legacy.json');
  const date = '2026-10-11T09:00:00.000Z', projectId = crypto.randomUUID();
  const projects = [{ id: projectId, name: 'Maps', workspace: 'Desk', description: '', createdAt: date, updatedAt: date }];
  const conversations = ['Bay', 'Canal', 'River'].map(title => ({ id: crypto.randomUUID(), projectId, title,
    acceptedQuestion: null, contextSummary: null, messages: [], createdAt: date, updatedAt: date, trashedAt: date }));
  fs.writeFileSync(file, JSON.stringify({ schema, algorithm: 'aes-256-gcm',
    ...encryptLocalSecret(JSON.stringify({ schema, projects, conversations, requests: [] }), schema) }));
  const store = new EncryptedResearchConversationStore(file);
  const items = store.storageIndex().map(row => ({ id: row.id, trashVersion: row.trashVersion! }));
  assert.ok(items.every(item => item.trashVersion));
  store.changeTrash(items.slice(0, 1), 'restore');
  store.changeTrash(items.slice(1), 'delete');
  assert.deepEqual(JSON.parse(decryptLocalSecret(JSON.parse(fs.readFileSync(file, 'utf8')), schema)).conversations, conversations.slice(0, 1));
  assert.deepEqual(new EncryptedResearchConversationStore(file).listConversations().map(chat => chat.title), ['Bay']);
});
