import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { ChatFiles, chatBackupFiles } from '../src/features/ask-ai/server/research/chatFiles';
import { createResearchConversationPersistence } from '../src/features/ask-ai/server/research/conversationAdapter';
import { EncryptedResearchConversationStore, type ResearchChatStorageRow } from '../src/features/ask-ai/server/research/conversationStore';
import { createSnapshot, packUse, restoreFiles } from '../src/platform/memory/server/backup/storeSnapshot';
import { repositoryKeys } from '../src/platform/memory/server/backup/repository';

// 3 Dec 2026: deleting a chat removed its record but left its native Codex folder (the whole thread) on disk, and a new
// native session after a context summary left the old one too: 46 folders, 357 MB on the operator's Mac, nothing listed.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-files-')), data = path.join(root, 'data'), temp = path.join(root, 'tmp');
const originalKey = process.env.GODS_EYE_VAULT_KEY;
process.env.GODS_EYE_VAULT_KEY = 'chat-files-test-key-never-print';
const key = () => crypto.randomUUID();
const [current, old, fresh, openKey] = [key(), key(), key(), key()];
const old2h = (Date.now() - 2 * 3_600_000) / 1000;
const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const age = (dir: string) => { for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true }) as fs.Dirent[]) { const full = path.join(entry.parentPath ?? (entry as never as { path: string }).path, entry.name); if (!entry.isSymbolicLink()) fs.utimesSync(full, old2h, old2h); } fs.utimesSync(dir, old2h, old2h); };
try {
  const codex = (k: string) => path.join(data, 'research-native', 'codex', k);
  const rollout = path.join(codex(current), 'codex-home', 'sessions', '2026', '12', '03', 'rollout-a.jsonl');
  write(rollout, '{"type":"message","text":"port status"}\n');
  write(path.join(codex(current), 'codex-home', 'logs_2.sqlite'), 'x'.repeat(5000));
  // The Codex folder links to the person's own sign-in file; nothing may follow that link.
  const ownAuth = path.join(root, 'own-auth.json'); fs.writeFileSync(ownAuth, 'secret');
  fs.symlinkSync(ownAuth, path.join(codex(current), 'codex-home', 'auth.json'));
  write(path.join(codex(old), 'codex-home', 'sessions', 'rollout-old.jsonl'), 'old thread\n'); age(codex(old));
  write(path.join(codex(fresh), 'codex-home', 'state'), 'starting');
  write(path.join(data, 'research-native', 'opencode', openKey, 'workspace', 'notes.txt'), 'n');
  write(path.join(temp, 'godseye-opencode-abc', 'config', 'x.json'), '{}'); age(path.join(temp, 'godseye-opencode-abc'));
  write(path.join(temp, 'someone-else-abc', 'file'), 'keep');
  write(path.join(data, 'research-automations.json'), '{}');

  const forgotten: Array<{ engine: string; key: string; threadId: string }> = [];
  let refuse = false;
  const files = new ChatFiles({ dataDir: data, tempRoot: temp, processStartedAt: Date.now() + 3_600_000,
    forgetThread: async (engine, session) => { if (refuse) throw new Error('OpenCode is off in this app; its copy of the chat was kept.'); forgotten.push({ engine, ...session }); } });
  const index: ResearchChatStorageRow[] = [
    { id: 'a', title: 'Port', archived: false, updatedAt: '2026-12-03T00:00:00.000Z', messageCount: 2, recordBytes: 900, native: [{ engine: 'codex', key: current, threadId: 'thread-1' }] },
    { id: 'b', title: 'Open', archived: false, updatedAt: '2026-12-03T00:00:00.000Z', messageCount: 2, recordBytes: 300, native: [{ engine: 'opencode', key: openKey, threadId: 'ses_1' }] },
  ];
  const report = await files.measure(index);
  assert.equal(report.chats[0].folderBytes, 5000 + fs.statSync(rollout).size, 'a chat counts its folder, without following the sign-in link');
  assert.deepEqual(report.leftoverFolders.map(item => item.key), [old], 'a folder no chat uses is a leftover; a folder written in the last minutes is not');
  assert.deepEqual(report.temporaryFolders.map(item => item.name), ['godseye-opencode-abc'], 'only the app\'s own temporary run folders from an earlier run');
  assert.equal(report.related.find(item => item.id === 'research-tasks')!.bytes, 2);

  const transcript = await files.transcript(index[0].native);
  assert.match(transcript[0].files[0].text, /port status/, 'an export carries the Codex thread file');
  assert.equal(transcript[0].files[0].path, path.join('codex-home', 'sessions', '2026', '12', '03', 'rollout-a.jsonl'));

  const backup = chatBackupFiles(index, data).map(item => item.path).sort();
  assert.deepEqual(backup, [`research-native/codex/${current}/codex-home/sessions/2026/12/03/rollout-a.jsonl`], 'a backup keeps chat thread files, not logs or leftovers');

  // OpenCode keeps its thread in its own database: when it cannot delete it there, the folder stays and the problem is said.
  refuse = true;
  assert.match((await files.forget(index[1].native)).problems[0], /OpenCode is off/);
  assert.ok(fs.existsSync(path.join(data, 'research-native', 'opencode', openKey)));
  refuse = false;
  assert.equal((await files.forget(index[1].native)).removedFolders, 1);
  assert.deepEqual(forgotten, [{ engine: 'opencode', key: openKey, threadId: 'ses_1' }]);

  const gone = await files.forget(index[0].native);
  assert.equal(gone.removedFolders, 1);
  assert.ok(!fs.existsSync(codex(current)), 'the deleted chat\'s folder is gone');
  assert.equal(fs.readFileSync(ownAuth, 'utf8'), 'secret', 'the linked sign-in file is untouched');

  const swept = await files.removeLeftovers([]);
  assert.equal(swept.removed, 2, 'the old leftover folder and the old temporary folder');
  assert.ok(fs.existsSync(codex(fresh)) && fs.existsSync(path.join(temp, 'someone-else-abc')), 'a recent folder and other programs\' folders stay');

  // The store and its adapter: deleting a chat hands its native folders over for removal.
  const store = new EncryptedResearchConversationStore(path.join(data, 'research-conversations.json'));
  const handed: unknown[] = [];
  const persistence = createResearchConversationPersistence(store, { forget: native => handed.push(native) });
  const project = store.createProject({ name: 'P' }), chat = store.createConversation({ projectId: project.id, title: 'T' });
  const session = store.nativeSession(chat.id, 'codex', 'binding-1');
  assert.deepEqual(store.storageIndex().map(row => row.native), [[{ engine: 'codex', key: session.key }]]);
  // Trash (3 Dec 2026): a deleted chat waits in Trash, hidden and closed to new turns, with its files, until it is
  // restored or deleted forever (deleteConversation, the Recycle Bin's delete).
  persistence.trashConversation!(chat.id);
  assert.equal(store.listConversations().length, 0, 'a chat in Trash leaves the chat list');
  assert.ok(store.storageIndex()[0].trashedAt, 'the storage index marks it');
  assert.throws(() => store.acceptQuestion(chat.id, { requestKey: 'request-key-0001', question: 'Still there?' }), /Restore this chat from Trash/);
  assert.deepEqual(handed, [], 'moving to Trash keeps its thread files');
  persistence.trashConversation!(chat.id, true);
  assert.equal(store.listConversations().length, 1, 'restore puts it back');
  assert.equal(store.storageIndex()[0].trashedAt, undefined);
  persistence.trashConversation!(chat.id);
  persistence.deleteConversation!(chat.id);
  assert.deepEqual(handed, [[{ engine: 'codex', key: session.key }]]);
  assert.deepEqual(store.storageIndex(), []);

  // A Drive backup keeps these files in the same packs as the store, and a restore check reads them back by hash.
  const dbFile = path.join(root, 'store.sqlite'), db = new Database(dbFile);
  db.exec('CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT)'); db.prepare('INSERT INTO notes(body) VALUES(?)').run('harbour'); db.close();
  const keys = repositoryKeys('ABCDE-FGHJK-LMNPQ', Buffer.alloc(16, 3)), packs = new Map<string, Buffer>();
  const big = path.join(root, 'big.jsonl'); fs.writeFileSync(big, crypto.randomBytes(9 * 1024 * 1024));
  const made = await createSnapshot({ file: dbFile, keys, files: [{ path: 'research-automations.json', file: path.join(data, 'research-automations.json') }, { path: 'research-native/codex/k/big.jsonl', file: big }, { path: 'gone.json', file: path.join(root, 'missing') }],
    writePack: async bytes => { const name = `p${packs.size}`; packs.set(name, bytes); return name; } });
  assert.deepEqual(made.snapshot.files!.map(item => [item.path, item.bytes]), [['research-automations.json', 2], ['research-native/codex/k/big.jsonl', 9 * 1024 * 1024]], 'a missing file is left out');
  assert.ok(packUse(made.snapshot).every(pack => pack.used > 0), 'packs that hold only files count as used');
  const readPack = async (name: string) => packs.get(name)!;
  assert.deepEqual(await restoreFiles({ snapshot: made.snapshot, keys, readPack }), { files: 2, bytes: 9 * 1024 * 1024 + 2 });
  const into = path.join(root, 'restored');
  await restoreFiles({ snapshot: made.snapshot, keys, readPack, directory: into });
  assert.ok(fs.readFileSync(path.join(into, 'research-native', 'codex', 'k', 'big.jsonl')).equals(fs.readFileSync(big)));
  const tampered = structuredClone(made.snapshot); tampered.files![0].sha256 = '0'.repeat(64);
  await assert.rejects(restoreFiles({ snapshot: tampered, keys, readPack }), /did not come back/);
  const unsafe = structuredClone(made.snapshot); unsafe.files![0].path = '../outside.json';
  await assert.rejects(restoreFiles({ snapshot: unsafe, keys, readPack, directory: into }), /unsafe path/);
  const again = await createSnapshot({ file: dbFile, keys, previous: made.snapshot, files: [{ path: 'research-native/codex/k/big.jsonl', file: big }], writePack: async bytes => { const name = `p${packs.size}`; packs.set(name, bytes); return name; } });
  assert.equal(again.addedBytes, 0, 'an unchanged chat file is not sent again');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  if (originalKey === undefined) delete process.env.GODS_EYE_VAULT_KEY; else process.env.GODS_EYE_VAULT_KEY = originalKey;
}
console.log('Chat files: sizes, leftovers, exports, removal with the chat, and Drive backups of chat threads.');
