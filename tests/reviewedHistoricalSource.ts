import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

/**
 * Verify an explicitly reviewed path, then give the existing migration proof
 * its original input. The complete path history is checked through HEAD so a
 * later change and revert cannot hide behind an identical working file.
 */
export function restoreReviewedGitSource(file: string, source: string, revisions?: readonly string[]): string {
  if (!revisions) return source;
  assert.ok(revisions.length >= 2 && revisions.every(revision => /^[0-9a-f]{40}$/.test(revision)),
    'A reviewed source needs explicit full commit IDs: ' + file);
  const newest = revisions[0], oldest = revisions[revisions.length - 1];
  execFileSync('git', ['merge-base', '--is-ancestor', oldest, newest], { stdio: 'ignore' });
  const history = execFileSync('git', ['log', '--full-history', '--format=%H', oldest + '..HEAD', '--', file],
    { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(history, revisions.slice(0, -1), file + ': every intervening path change must have been reviewed');
  const read = (object: string) =>
    execFileSync('git', ['show', object + ':' + file], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const approved = read(newest);
  assert.ok(source === approved, file + ' changed outside its exact reviewed commit');
  assert.ok(read('') === approved, file + ' has unreviewed staged changes');
  return read(oldest);
}
