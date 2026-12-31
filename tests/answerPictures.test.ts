import assert from 'node:assert/strict';
import { answerPictureRun } from '../src/features/ask-ai/ui/research/answerPictures';

const answer = [
  '### Official pictures', '',
  '![Warped dust disk](https://science.nasa.gov/a.jpg)', '',
  '[Centaurus A · NASA Science](https://science.nasa.gov/asset/a/)', '',
  '![Deep field](https://cdn.esawebb.org/b.jpg)', '[**bold**](https://esawebb.org/b/)', '',
  '![Disks](https://cdn.esawebb.org/c.jpg)', '',
  'Both disks are seen edge-on.', '',
  '![Alone](https://cdn.esawebb.org/d.jpg)',
];
const run = answerPictureRun(answer, 2)!;
assert.equal(run.pictures.length, 3, 'three pictures stand in a row');
assert.deepEqual(run.pictures[0], { url: 'https://science.nasa.gov/a.jpg', alt: 'Warped dust disk', credit: { title: 'Centaurus A · NASA Science', url: 'https://science.nasa.gov/asset/a/' } });
assert.equal(run.pictures[1].credit?.url, 'https://esawebb.org/b/');
assert.equal(run.pictures[2].credit, undefined, 'a picture without a link line has no credit');
assert.equal(answer[run.end].trim(), '', 'the run ends at its last picture');
assert.ok(answer.slice(run.end).join('\n').startsWith('\nBoth disks'), 'the sentence after the run stays in the answer');
assert.equal(answerPictureRun(answer, 0), null, 'a heading is not a picture');
assert.equal(answerPictureRun(answer, 13)!.pictures.length, 1, 'one picture stays an ordinary figure');
// A picture inside a sentence, and a second link line, are not swallowed.
assert.equal(answerPictureRun(['See ![x](https://a.b/c.png) here'], 0), null);
const twoLinks = answerPictureRun(['![x](https://a.b/c.png)', '[one](https://a.b/1)', '[two](https://a.b/2)', '![y](https://a.b/d.png)'], 0)!;
assert.equal(twoLinks.pictures.length, 1); assert.equal(twoLinks.end, 2, 'the second link line stays in the answer');
console.log('answer pictures: runs, credits and boundaries passed');
