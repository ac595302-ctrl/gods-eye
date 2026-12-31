// An answer names each source once: numbers in the text, the list in the row under it (owner, 22 Dec 2026).
import assert from 'node:assert/strict';
import { foldSourceLines } from '../src/features/ask-ai/ui/research/answerLines';
import { plainLabel } from '../src/features/ask-ai/runtime/plainLabel';
import { sourceNumbers } from '../src/features/ask-ai/ui/research/sourceNumbers';
import type { ResearchCitation } from '../src/shared/externalResearch';

const source = (id: string, url: string) => ({ id, provider: 'web', title: id, url }) as unknown as ResearchCitation;
const numbers = sourceNumbers([source('C1', 'https://a.example/one'), source('C2', 'https://b.example/two')]);
const fold = (text: string) => foldSourceLines(text.split('\n'), numbers).join('\n').replaceAll('\uE000', '#');

assert.equal(fold('The vote passed.\n\n[A](https://a.example/one) · [C2]'), 'The vote passed.#1##2#\n', 'a line of links becomes numbers at the end of the text before it');
assert.equal(fold('The vote passed.\nSources: [A](https://a.example/one), [B](https://b.example/two).'), 'The vote passed.#1##2#');
assert.equal(fold('- first\n- second\n\n[C1]'), '- first\n- second#1#\n');
assert.equal(fold('Text.\n\n## Sources\n- [A](https://a.example/one)\n- [B](https://b.example/two)').trim(), 'Text.', 'a list of links under its own heading goes');
for (const kept of ['See [A](https://a.example/one) for the vote.', '[Elsewhere](https://c.example/x)', '![Photo](https://a.example/one)', 'Text.\n\n## Sources\n\nTwo reports agree.', '```\n[C1]\n```'])
  assert.equal(fold(kept), kept, `kept: ${kept}`);
assert.equal(fold('| a | b |\n|---|---|\n| 1 | 2 |\n\n[C1]'), '| a | b |\n|---|---|\n| 1 | 2 |\n\n#1#', 'under a table the number keeps its own line');
assert.equal(fold('![Photo](https://p.example/a.png)\n\n[The Paper](https://a.example/one)'), '![Photo](https://p.example/a.png)\n\n[The Paper](https://a.example/one)', 'a link directly under a picture is the credit of the picture');
assert.equal(fold('![Photo](https://p.example/a.png)\n\n[C1]'), '![Photo](https://p.example/a.png)\n\n#1#', 'a number under a picture stays a number');
assert.deepEqual(foldSourceLines(['Text.', '', '[C1]'], null), ['Text.', '', '[C1]'], 'an unfinished answer has no numbers yet');

// Names of sources after a full stop become numbers, each once and in order; a link inside a sentence keeps its words.
assert.equal(fold('It passed. [C2] [The Paper](https://a.example/one) [C1]'), 'It passed.#1##2#');
assert.equal(fold('It passed. [C1] [A](https://a.example/one) The council voted. [B](https://b.example/two)'), 'It passed.#1# The council voted.#2#');
for (const kept of ['It passed. [A](https://a.example/one) reported the count.', 'It passed. [Elsewhere](https://c.example/x)', 'The [plan](https://a.example/one) stands.'])
  assert.equal(fold(kept), kept, `kept: ${kept}`);

assert.equal(plainLabel('✅ Confirmed'), 'Confirmed');
assert.equal(plainLabel('**⚠️ Open question**'), '**Open question**');
assert.equal(plainLabel('🇩🇪 Germany'), 'Germany');
assert.equal(plainLabel('✅'), 'Yes');
assert.equal(plainLabel('© 2026 Agency'), '© 2026 Agency');
assert.equal(plainLabel('4 goals'), '4 goals');
console.log('Answer lines: one place for sources, plain labels.');
