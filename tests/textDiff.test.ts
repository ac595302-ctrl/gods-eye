import assert from 'node:assert/strict';
// What changed between two texts (21 Dec 2026): small pieces, and they give the second text back for any two texts.
const { applyHunks, characterMap, diffText } = await import('../src/platform/studio/shared/textDiff');
assert.deepEqual(diffText('Same', 'Same'), []);
assert.deepEqual(diffText('The depth is 9 m.', 'The depths are 9 m.'), [{ start: 9, end: 9, text: 's' }, { start: 10, end: 12, text: 'are' }]);
assert.deepEqual(diffText('one two three', 'one three'), [{ start: 4, end: 8, text: '' }]);
assert.deepEqual([...characterMap('abc', 'aXbc')], [0, -1, 1, 2]);
let seed = 7;
const pick = (count: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % count; };
const alphabet = ['a', 'b', ' ', 'é', '😀', '😁', '-', 'word ', '\n'];
for (let round = 0; round < 4000; round++) {
  const text = () => Array.from({ length: pick(14) }, () => alphabet[pick(alphabet.length)]).join('');
  const a = text(), b = text(), hunks = diffText(a, b), map = characterMap(a, b);
  assert.equal(applyHunks(a, hunks), b);
  let last = -1;
  for (let at = 0; at < b.length; at++) if (map[at] >= 0) { assert.equal(a[map[at]], b[at]); assert.ok(map[at] > last); last = map[at]; }
  for (const hunk of hunks) assert.doesNotMatch(hunk.text, /^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/, 'a character pair is never cut');
}
console.log('Text changes are found in small pieces and give the second text back.');
