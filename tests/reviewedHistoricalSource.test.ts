import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { restoreReviewedGitSource } from './reviewedHistoricalSource';

const root = process.cwd();
const checkout = mkdtempSync(path.join(os.tmpdir(), 'owner-review-'));
const file = 'test.txt';
function git(...args: string[]) {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' }).trim();
}
function commit(body: string) {
  writeFileSync(file, body);
  git('add', '--', file);
  git('commit', '-qm', body);
  return git('rev-parse', 'HEAD');
}
try {
  process.chdir(checkout);
  git('init', '-q');
  const original = commit('source');
  const first = commit('first');
  const reviewed = commit('reviewed');
  const history = [reviewed, first, original];
  const restore = () => restoreReviewedGitSource(file, 'reviewed', history);
  assert.equal(restore(), 'source');
  assert.equal(restoreReviewedGitSource(file, 'ordinary'), 'ordinary');
  assert.throws(() => restoreReviewedGitSource(file, 'altered', history), /changed outside/);
  assert.throws(() => restoreReviewedGitSource(file, 'reviewed', [reviewed, original]), /intervening/);
  assert.throws(() => restoreReviewedGitSource(file, 'reviewed', ['HEAD', first]), /full commit/);
  writeFileSync(file, 'not reviewed');
  git('add', '--', file);
  writeFileSync(file, 'reviewed');
  assert.throws(restore, /staged/);
  commit('later');
  commit('reviewed');
  assert.throws(restore, /intervening/);
} finally {
  process.chdir(root);
  rmSync(checkout, { recursive: true, force: true });
}
