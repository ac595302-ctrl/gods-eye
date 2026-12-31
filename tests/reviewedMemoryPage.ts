import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

type Review = {
  sha256: string;
  beforeSha256: string;
  replacements: Array<{ after: string; before: string }>;
};

const { readers }: { readers: Record<string, Review> } = JSON.parse(
  readFileSync('tests/ledgers/memory-page-reviewed-edits.json', 'utf8'),
);
const digest = (source: string) => createHash('sha256').update(source).digest('hex');

/** Keep the original extraction proofs. Reverse only the reviewed paging and visibility
 * edits, with a complete fingerprint on each side and write checks on the live module. */
export function beforeMemoryPaging(modulePath: string, current: string): string {
  const review = readers[modulePath];
  assert.ok(review, 'Missing query review for ' + modulePath);
  assert.doesNotMatch(current, /\bthis\.|\b(?:INSERT INTO|UPDATE intel_|DELETE FROM)\b/);
  assert.equal(digest(current), review.sha256, modulePath + ' changed outside its reviewed edits');
  let source = current;
  for (const { after, before } of review.replacements) {
    assert.ok(after && after !== before);
    assert.equal(source.split(after).length, 2, 'Each reviewed block must appear exactly once');
    source = source.replace(after, () => before);
  }
  assert.equal(digest(source), review.beforeSha256, 'Must recover the full previous reader');
  return source;
}
