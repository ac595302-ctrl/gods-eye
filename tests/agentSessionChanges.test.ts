import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { AgentChanges } from '../src/features/ask-ai/server/agentSessions/agentChanges';
import { AgentCopies } from '../src/features/ask-ai/server/agentSessions/agentCopies';

// The change record and the separate copy, on real repositories in a temporary folder.
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-changes-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], { cwd, encoding: 'utf8' }).trim();
const write = (root: string, name: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), text); };
const read = (root: string, name: string) => fs.readFileSync(path.join(root, name), 'utf8');
const lines = (...change: string[]) => `${Array.from({ length: 20 }, (_, index) => change[index] ?? `line ${index + 1}`).join('\n')}\n`;
let count = 0;
function project(files: Record<string, string> = { 'page.js': lines(), 'colors.css': 'a { color: red }\n', '.gitignore': 'dist/\nnode_modules\n' }, commit = true) {
  const root = path.join(base, `project-${++count}`); fs.mkdirSync(root);
  for (const [name, text] of Object.entries(files)) write(root, name, text);
  git(root, 'init', '--quiet', '-b', 'main');
  if (commit) { git(root, 'add', '-A'); git(root, 'commit', '--quiet', '-m', 'start'); }
  return root;
}
/** Everything that belongs to the project's own history: if one byte moves, the app did something to git. */
const history = (root: string) => JSON.stringify({ head: git(root, 'rev-parse', 'HEAD'), log: git(root, 'log', '--all', '--format=%H'), index: crypto.createHash('sha256').update(fs.readFileSync(path.join(root, '.git/index'))).digest('hex'), stash: git(root, 'stash', 'list') });

test('in the project: only what an allowed action changed waits, Undo takes exactly that back, and git is not touched', async () => {
  const root = project(), before = history(root), record = new AgentChanges(path.join(base, 'r1'), root, 'ask');
  write(root, 'mine.txt', 'my own work\n');
  assert.deepEqual(await record.review(), []);
  await record.begin();
  write(root, 'page.js', lines('agent 1')); write(root, 'new/file.txt', 'hello\n'); write(root, '.env', 'KEY=1'); write(root, 'dist/out.js', 'built');
  await record.end();
  write(root, 'page.js', read(root, 'page.js').replace('line 20', 'person 20')); write(root, 'mine.txt', 'my own work, more\n');
  const files = await record.review();
  assert.deepEqual(files.map(file => [file.path, file.change, file.additions, file.deletions]), [['new/file.txt', 'add', 1, 0], ['page.js', 'update', 1, 1]], 'no secret file, no ignored file, nothing of the person');
  assert.match(files[1].diff, /^@@ .*\n-line 1\n\+agent 1\n/);
  await record.undo(files.map(file => ({ path: file.path, version: file.version! })));
  assert.equal(read(root, 'page.js'), lines().replace('line 20', 'person 20'), 'the later edit of the person stays');
  assert.equal(fs.existsSync(path.join(root, 'new/file.txt')), false);
  assert.equal(read(root, 'mine.txt'), 'my own work, more\n');
  assert.deepEqual(await record.review(), []);
  assert.equal(history(root), before, 'no commit, no index change, no stash');
});

test('in the project: a decision counts only for the change that was seen, and Undo refuses at the same place', async () => {
  const root = project(), record = new AgentChanges(path.join(base, 'r2'), root, 'ask');
  await record.begin(); write(root, 'page.js', lines('agent 1')); await record.end();
  const [seen] = await record.review();
  await record.begin(); write(root, 'page.js', lines('agent 1', 'agent 2')); await record.end();
  await assert.rejects(record.keep([{ path: 'page.js', version: seen.version! }], root), { status: 409, message: /changed after you looked/ });
  await assert.rejects(record.undo([{ path: 'colors.css', version: 'x' }]), { status: 409 });
  const [now] = await record.review();
  write(root, 'page.js', lines('person 1', 'agent 2'));
  await assert.rejects(record.undo([{ path: 'page.js', version: now.version! }]), { status: 409, message: /Nothing was undone/ });
  assert.equal(read(root, 'page.js'), lines('person 1', 'agent 2'), 'nothing changes when it cannot be undone as a whole');
  assert.equal((await record.review()).length, 1);
  await record.keep([{ path: 'page.js', version: now.version! }], root);
  assert.deepEqual(await record.review(), []);
  assert.deepEqual(await new AgentChanges(path.join(base, 'r2'), root, 'ask').review(), [], 'the decision is written down');
});

test('a copy is a git worktree with its own branch and holds the project as it is now', async () => {
  const root = project(), id = crypto.randomUUID(), folder = path.join(base, 'copies'), marks = path.join(base, 'hook-ran');
  write(root, 'page.js', lines('not committed yet')); write(root, 'fresh.txt', 'new\n'); write(root, '.env', 'KEY=1'); write(root, 'node_modules/pkg/index.js', 'x');
  fs.mkdirSync(path.join(root, '.git/hooks'), { recursive: true }); fs.writeFileSync(path.join(root, '.git/hooks/post-checkout'), `#!/bin/sh\necho ran > ${marks}\n`, { mode: 0o755 });
  const before = history(root), copies = new AgentCopies(folder), record = path.join(base, 'r3');
  const copy = await copies.make(id, 'Make the night colours softer, please!', root, new AgentChanges(record, root, 'copy'));
  assert.equal(copy.branch, `gods-eye/make-the-night-colours-softer-please-${id.slice(0, 6)}`);
  assert.ok(copy.path.startsWith(fs.realpathSync(folder)));
  assert.equal(read(copy.path, 'page.js'), lines('not committed yet')); assert.equal(read(copy.path, 'fresh.txt'), 'new\n');
  assert.equal(fs.existsSync(path.join(copy.path, '.env')), false, 'a file with keys is not copied');
  assert.equal(fs.lstatSync(path.join(copy.path, 'node_modules')).isSymbolicLink(), true);
  assert.equal(git(copy.path, 'rev-parse', '--abbrev-ref', 'HEAD'), copy.branch);
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(history(root), before); assert.equal(fs.existsSync(marks), false, 'no hook of the project runs');

  const changes = new AgentChanges(record, copy.path, 'copy'); await changes.start();
  assert.deepEqual(await changes.review(), []);
  write(copy.path, 'page.js', lines('not committed yet', 'agent 2')); write(copy.path, 'fresh.txt', 'newer\n'); fs.rmSync(path.join(copy.path, 'colors.css'));
  const files = await changes.review();
  assert.deepEqual(files.map(file => [file.path, file.change]), [['colors.css', 'delete'], ['fresh.txt', 'update'], ['page.js', 'update']]);
  assert.equal(read(root, 'page.js'), lines('not committed yet'), 'nothing reaches the project before a yes');

  // Keep it: one reviewed file, and only that one.
  const page = files.find(file => file.path === 'page.js')!;
  await changes.keep([{ path: page.path, version: page.version! }], root);
  assert.equal(read(root, 'page.js'), lines('not committed yet', 'agent 2')); assert.equal(read(root, 'fresh.txt'), 'new\n'); assert.ok(fs.existsSync(path.join(root, 'colors.css')));
  assert.equal(history(root), before, 'Keep it never commits, merges or stages');
  assert.deepEqual((await changes.review()).map(file => file.path), ['colors.css', 'fresh.txt']);

  // The project changed at the same place: nothing at all is changed.
  write(root, 'fresh.txt', 'the person wrote here\n');
  const left = await changes.review();
  await assert.rejects(changes.keep(left.map(file => ({ path: file.path, version: file.version! })), root), { status: 409, message: /The project changed at the same place\. Nothing was changed/ });
  assert.equal(read(root, 'fresh.txt'), 'the person wrote here\n'); assert.ok(fs.existsSync(path.join(root, 'colors.css')), 'all or nothing');
  await changes.undo([{ path: 'fresh.txt', version: left.find(file => file.path === 'fresh.txt')!.version! }]);
  assert.equal(read(copy.path, 'fresh.txt'), 'new\n');

  // Removing: only a folder of this app, the packages of the project stay, the branch goes.
  await assert.rejects(copies.remove(root, { ...copy, path: root }), { status: 409 });
  await assert.rejects(copies.remove(root, { ...copy, path: path.join(folder, id) }), { status: 409 });
  await copies.remove(root, copy);
  assert.equal(fs.existsSync(copy.path), false); assert.ok(fs.existsSync(path.join(root, 'node_modules/pkg/index.js'))); assert.equal(git(root, 'branch', '--list', 'gods-eye/*'), ''); assert.equal(git(root, 'worktree', 'list').split('\n').length, 1);
});

test('Keep it refuses a path that leaves the project: links, history, secret files', async () => {
  const root = project(), outside = path.join(base, 'elsewhere'); fs.mkdirSync(outside);
  const copy = await new AgentCopies(path.join(base, 'copies-2')).make(crypto.randomUUID(), 'x', root, new AgentChanges(path.join(base, 'r4'), root, 'copy'));
  const changes = new AgentChanges(path.join(base, 'r4'), copy.path, 'copy'); await changes.start();
  fs.symlinkSync(outside, path.join(copy.path, 'way-out')); write(copy.path, 'sub/new.txt', 'x\n'); write(copy.path, '.codex/config.toml', 'x\n'); write(copy.path, 'deploy.pem', 'x\n');
  const files = await changes.review(), pick = (name: string) => { const file = files.find(entry => entry.path === name)!; return [{ path: file.path, version: file.version! }]; };
  assert.equal(files.some(file => file.path === 'deploy.pem'), false, 'a key file is never listed or brought back');
  await assert.rejects(changes.keep(pick('way-out'), root), { status: 409, message: /link to a place outside/ });
  await assert.rejects(changes.keep(pick('.codex/config.toml'), root), { status: 409 });
  fs.symlinkSync(outside, path.join(root, 'sub'));
  await assert.rejects(changes.keep(pick('sub/new.txt'), root), { status: 409, message: /outside the folder/ });
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('a copy needs a repository with a commit and enough free space; nothing is left behind when it fails', async () => {
  const plain = path.join(base, 'plain'); fs.mkdirSync(plain); const folder = path.join(base, 'copies-3'), copies = new AgentCopies(folder), make = (root: string, owner = copies) => owner.make(crypto.randomUUID(), 'x', root, new AgentChanges(path.join(base, `r5-${++count}`), root, 'copy'));
  await assert.rejects(make(plain), { status: 409, message: /git repository/ });
  await assert.rejects(make(project(undefined, false)), { status: 409, message: /no commit/ });
  const root = project(); fs.mkdirSync(path.join(root, 'sub')); await assert.rejects(make(path.join(root, 'sub')), { status: 409 });
  await assert.rejects(make(root, new AgentCopies(folder, async () => 1000)), { status: 507, message: /free space/ });
  assert.equal(git(root, 'worktree', 'list').split('\n').length, 1); assert.equal(git(root, 'branch', '--list', 'gods-eye/*'), '');
});
