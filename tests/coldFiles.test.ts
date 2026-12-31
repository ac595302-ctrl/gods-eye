import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// Chats, threads, pictures and large files that wait in Google Drive (owner, 26 Dec 2026: "make sure everything we have
// mentioned can be backed up/streamed from drive"). Mocked Drive; synthetic files. Expected: the bytes written before the
// move, the owner's 30 days, and the mock's own list of stored files.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gods-eye-cold-files-'));
process.env.GODS_EYE_DATA_DIR = root; process.env.GODS_EYE_VAULT_KEY = 'cold-files-test-key';
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const DAY = 86_400_000, md5 = (bytes: Buffer) => crypto.createHash('md5').update(bytes).digest('hex');
class Drive {
  readonly provider = 'google-drive' as const; files = new Map<string, Buffer>(); trashed: string[] = []; next = 0; broken: 'size' | 'bytes' | null = null; duringPut: (() => void) | null = null; gets = 0;
  async put(_name: string, bytes: Buffer) { this.duringPut?.(); const id = `f${++this.next}`; this.files.set(id, this.broken === 'bytes' ? Buffer.alloc(bytes.length) : Buffer.from(bytes)); return { id, bytes: this.broken === 'size' ? 1 : bytes.length, md5: md5(bytes) }; }
  async get(id: string) { this.gets++; const bytes = this.files.get(id); if (!bytes) throw new Error('File not found'); return Buffer.from(bytes); }
  async trash(id: string) { this.trashed.push(id); this.files.delete(id); }
}
const setup = async () => {
  const { ColdFiles } = await import('../src/platform/memory/server/coldTier/coldFiles');
  const folder = fs.mkdtempSync(path.join(root, 'data-')), drive = new Drive(); let connected = true, now = Date.now();
  const open = () => new ColdFiles({ root: folder, transport: () => connected ? drive : null, now: () => now });
  const write = (name: string, bytes: Buffer, ageDays: number) => { const file = path.join(folder, ...name.split('/')); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes, { mode: 0o600 }); const at = new Date(now - ageDays * DAY); fs.utimesSync(file, at, at); return file; };
  return { drive, folder, open, write, connect: (value: boolean) => { connected = value; }, pass: (days: number) => { now += days * DAY; } };
};
const text = (size: number) => Buffer.from(Array.from({ length: size / 40 }, () => crypto.randomUUID() + '    ').join(''));

test('an idle file goes to Drive only after Drive gives it back, and returns the same when it is opened', async () => {
  const { drive, folder, open, write, connect, pass } = await setup(), cold = open();
  const bytes = text(80_000), old = write('chats/old.gec', bytes, 45), fresh = write('chats/new.gec', text(80_000), 3), small = write('chats/small.gec', Buffer.from('a'), 90);
  const list = () => [old, fresh, small]; cold.register({ name: 'chats', files: list });
  assert.equal((await cold.run({ on: false, afterDays: 30 })).state, 'off'); assert.equal(drive.next, 0);
  connect(false); assert.equal((await cold.run({ on: true, afterDays: 30 })).state, 'not-connected'); connect(true);
  for (const fault of ['size', 'bytes'] as const) {
    drive.broken = fault; assert.equal((await cold.run({ on: true, afterDays: 30 })).state, 'failed', fault); assert.ok(fs.readFileSync(old).equals(bytes), 'a copy that is not right leaves the file here'); assert.equal(drive.files.size, 0);
  }
  drive.broken = null;
  assert.deepEqual(await cold.run({ on: true, afterDays: 30 }), { state: 'moved', files: 1, freedBytes: bytes.length });
  assert.equal(fs.existsSync(old), false); assert.ok(fs.existsSync(fresh) && fs.existsSync(small)); assert.equal(cold.has(old), true); assert.deepEqual(cold.usage(), { files: 1, bytes: [...drive.files.values()][0].length, plainBytes: bytes.length });
  assert.ok([...drive.files.values()].every(stored => !stored.includes(bytes.subarray(0, 36))), 'Drive holds no readable text');

  // Another start of the app; offline it says so, and nothing is lost.
  const later = open(); connect(false); await assert.rejects(later.ensure(old), /Connect Google Drive in External Apps/); connect(true);
  drive.gets = 0; await Promise.all([later.ensure(old), later.ensure(old), later.ensureUnder(path.join(folder, 'chats'))]); assert.equal(drive.gets, 1, 'callers at the same time share one download');
  assert.ok(fs.readFileSync(old).equals(bytes)); assert.equal(fs.statSync(old).mode & 0o777, 0o600);
  later.register({ name: 'chats', files: list }); assert.equal((await later.run({ on: true, afterDays: 30 })).files, 0, 'it was opened now, so it stays');
  const puts = drive.next; pass(31); assert.equal((await later.run({ on: true, afterDays: 30 })).files, 2, 'the opened one and the one that is old by now'); assert.equal(drive.next, puts + 1, 'a file that did not change is not sent again');
});

test('a changed file leaves its older copy for the kept backups, and a deleted one leaves nothing', async () => {
  const { drive, open, write, pass, folder } = await setup(), cold = open(), file = write('threads/one/log.jsonl', text(40_000), 40);
  cold.register({ name: 'threads', files: () => fs.existsSync(file) ? [file] : [] });
  // It is written while it is being sent: the file stays.
  drive.duringPut = () => fs.appendFileSync(file, 'more'); assert.equal((await cold.run({ on: true, afterDays: 30 })).files, 0); assert.ok(fs.existsSync(file)); drive.duringPut = null;
  pass(31); assert.equal((await cold.run({ on: true, afterDays: 30 })).files, 1); await cold.ensure(file); fs.appendFileSync(file, 'and more'); pass(31); fs.utimesSync(file, new Date(), new Date());
  assert.equal((await cold.run({ on: true, afterDays: 30 })).files, 1); const kept = drive.files.size; assert.ok(kept >= 2 && !drive.trashed.length, 'a kept backup may still name the older copy');
  pass(61); await cold.run({ on: true, afterDays: 30 }); assert.equal(drive.files.size, 1, 'after 60 days it goes to the trash of Drive');
  cold.forget(path.join(folder, 'threads', 'one')); await cold.run({ on: false, afterDays: 30 }); assert.equal(drive.files.size, 0, 'a deleted chat leaves no copy, also when the switch is off'); assert.equal(cold.has(file), false);
  fs.writeFileSync(cold.listPath, '{"broken'); assert.throws(() => open().has(file), 'a damaged list is an error, not an empty one');
});

test('a saved chat and its thread come back when the chat is opened', async () => {
  const { coldFiles } = await import('../src/platform/memory/server/coldTier/coldFiles'), { registerColdStorageTransport } = await import('../src/platform/memory/server/coldTier/coldTier');
  const { EncryptedResearchConversationStore } = await import('../src/features/ask-ai/server/research/conversationStore'), { createResearchConversationPersistence } = await import('../src/features/ask-ai/server/research/conversationAdapter');
  const { idleChatFiles, ChatFiles } = await import('../src/features/ask-ai/server/research/chatFiles');
  const drive = new Drive(); let connected = true; registerColdStorageTransport(() => connected ? drive as never : null);
  const store = new EncryptedResearchConversationStore(path.join(root, 'research-conversations.json')), chats = createResearchConversationPersistence(store);
  const project = store.createProject({ name: 'Harbour' }), chat = store.createConversation({ projectId: project.id, title: 'Old research' }), requestKey = crypto.randomUUID(), answer = text(60_000).toString();
  store.acceptQuestion(chat.id, { requestKey, question: 'What changed?' }); store.appendCompletedMessage(chat.id, { requestKey, text: answer, citations: [], traces: [], finalStatus: 'completed' });
  const file = store.chatPath(chat.id), old = new Date(Date.now() - 40 * DAY); fs.utimesSync(file, old, old);
  assert.ok(await coldFiles().move(file, Date.now() - 30 * DAY)); assert.equal(fs.existsSync(file), false);
  const again = createResearchConversationPersistence(new EncryptedResearchConversationStore(path.join(root, 'research-conversations.json')));
  assert.equal(again.listConversations().length, 1, 'the list needs no file from Drive');
  assert.throws(() => again.getConversation(chat.id), /Google Drive/); connected = false; await assert.rejects(again.ready!(chat.id), /Google Drive/); connected = true;
  await again.ready!(chat.id); assert.equal(again.getConversation(chat.id).turns[0].answer, answer);
  // Which files may go: the words and the thread, never the sign-in link, the settings, or a chat in use.
  const key = crypto.randomUUID(), home = path.join(root, 'research-native', 'codex', key, 'codex-home'); fs.mkdirSync(path.join(home, 'sessions'), { recursive: true }); fs.mkdirSync(path.join(home, 'skills'));
  for (const name of ['sessions/a.jsonl', 'state.sqlite', 'config.toml', 'skills/x.jsonl']) fs.writeFileSync(path.join(home, name), 'x'); fs.symlinkSync('/nowhere/auth.json', path.join(home, 'auth.json'));
  const row = { id: chat.id, title: '', archived: false, updatedAt: old.toISOString(), messageCount: 2, recordBytes: 1, native: [{ engine: 'codex', key, threadId: 't' }] };
  const names = async (busy: { chat(id: string): boolean; keys: string[] }, at = Date.now() - 30 * DAY) => (await idleChatFiles([row] as never, at, busy, root)).map(item => path.basename(item)).sort();
  assert.deepEqual(await names({ chat: () => false, keys: [] }), ['a.jsonl', `${chat.id}.gec`, 'state.sqlite'].sort()); assert.deepEqual(await names({ chat: () => true, keys: [] }), []); assert.deepEqual(await names({ chat: () => false, keys: [key] }), [`${chat.id}.gec`]); assert.deepEqual(await names({ chat: () => false, keys: [] }, Date.now() - 50 * DAY), []);
  fs.utimesSync(file, old, old); (coldFiles() as unknown as { list: { used: Record<string, string> } }).list.used = {}; await coldFiles().move(file, Date.now() - 30 * DAY);
  assert.equal((await new ChatFiles({ dataDir: root, tempRoot: path.join(root, 'none') }).measure(store.storageIndex())).chats[0].inDrive, true);
  again.deleteConversation!(chat.id); await coldFiles().run({ on: false, afterDays: 30 }); assert.equal(drive.files.size, 0, 'a chat deleted forever leaves no copy in Drive');
});

test('a backup keeps every file that a person made, whole, and no sign-in', async () => {
  const { backupFiles } = await import('../src/server/bootstrap/backupFiles'), { createSnapshot, restoreFiles } = await import('../src/platform/memory/server/backup/storeSnapshot'), { repositoryKeys } = await import('../src/platform/memory/server/backup/repository');
  const Database = (await import('better-sqlite3')).default, data = fs.mkdtempSync(path.join(root, 'backup-')), put = (name: string, value: string) => { const file = path.join(data, ...name.split('/')); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); };
  const kept = { 'cold-files.json': '{}', 'research-automations.json': '{"a":1}', 'hub/posting.json': '{"places":[1]}', 'alerts/dataset-rules.json': '[]', 'agent-chats/index.json': '[]', 'agent-chats/one/codex-home/sessions/a.jsonl': 'thread', 'node-builds/b.json': '{"b":1}', 'report-studio-originals/r/file.docx': 'docx', 'window-state/index.json': '{}', 'window-state/abc.gec': 'sealed', 'research-generated-images/p.json': '{}' };
  const never = ['oauth-tokens.json', 'hub/accounts.json', 'agents/gemini.key', 'workspace-vault.key', 'connectors.sqlite', 'agent-chats/one/codex-home/skills/s.md', 'agent-chats/one/codex-home/auth.json', 'intel-browser-profiles/p/Cookies', 'feed-research.sqlite', 'node-builds/x.tmp'];
  for (const [name, value] of Object.entries(kept)) put(name, value); for (const name of never) put(name, 'SECRET');
  put('alerts/alerts.json', JSON.stringify({ rules: [{ id: 'r' }], settings: { channels: [{ id: 'c', label: 'Team', sealed: 'SEALED-WEBHOOK' }] } }));
  const runs = new Database(path.join(data, 'workflow-runtime.sqlite')); runs.pragma('journal_mode = WAL'); runs.exec("CREATE TABLE runs(id TEXT); INSERT INTO runs VALUES ('only in the write-ahead log')");
  const list = backupFiles([], data); assert.deepEqual(list.map(item => item.path).sort(), [...Object.keys(kept), 'alerts/alerts.json', 'workflow-runtime.sqlite'].sort());
  const memory = path.join(data, 'workspace.sqlite'), db = new Database(memory); db.exec('CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT); INSERT INTO t(v) VALUES (1)'); db.close();
  const keys = repositoryKeys('test passphrase of a backup', crypto.randomBytes(32)), packs = new Map<string, Buffer>();
  const { snapshot } = await createSnapshot({ file: memory, keys, files: list, writePack: async bytes => { const id = `p${packs.size}`; packs.set(id, bytes); return id; } });
  runs.close(); const back = path.join(data, 'back'); await restoreFiles({ snapshot, keys, readPack: async id => packs.get(id)!, directory: back });
  for (const [name, value] of Object.entries(kept)) assert.equal(fs.readFileSync(path.join(back, ...name.split('/')), 'utf8'), value, name);
  const alerts = fs.readFileSync(path.join(back, 'alerts/alerts.json'), 'utf8'); assert.doesNotMatch(alerts, /SEALED/); assert.deepEqual(JSON.parse(alerts).settings.channels, [{ id: 'c', label: 'Team' }]);
  const restored = new Database(path.join(back, 'workflow-runtime.sqlite'), { readonly: true }); assert.deepEqual(restored.prepare('SELECT id FROM runs').all(), [{ id: 'only in the write-ahead log' }]); restored.close();
});

test('the window storage goes to the data folder in parts, only what changed, without keys', async () => {
  const { WindowState } = await import('../src/platform/workspace/server/windowState'), { keepable, textVersion } = await import('../src/platform/workspace/client/windowState');
  const folder = path.join(root, 'window'), state = new WindowState(folder), note = JSON.stringify({ notes: ['Call the harbour office'] });
  assert.deepEqual(state.plan({ 'local:notes': textVersion(note), 'sheet:a': '1' }), ['local:notes', 'sheet:a']); state.save('local:notes', textVersion(note), Buffer.from(note)); state.save('sheet:a', '1', Buffer.from('{}'));
  const later = new WindowState(folder); assert.deepEqual(later.plan({ 'local:notes': textVersion(note), 'sheet:a': '2' }), ['sheet:a']); assert.equal(later.read('local:notes').toString(), note);
  for (const name of fs.readdirSync(folder)) assert.doesNotMatch(fs.readFileSync(path.join(folder, name), 'latin1'), /harbour office/);
  assert.deepEqual(later.plan({ 'sheet:a': '2' }), ['sheet:a']); assert.equal(fs.readdirSync(folder).length, 2, 'a part that the window no longer has is removed'); assert.throws(() => later.plan({ '../x': '1' }), /cannot be kept/);
  assert.equal(keepable('google-access-token', 'abc'), null); assert.equal(keepable('reader-cache', '{}'), null); assert.equal(keepable('app-store', '{"theme":"dark","openaiApiKey":"sk-1","tokens":5}'), '{"theme":"dark","tokens":5}'); assert.equal(keepable('notes', note), note);
  assert.notEqual(textVersion('a'), textVersion('b')); assert.equal(textVersion(note), textVersion(note));
});
