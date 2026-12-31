import assert from 'node:assert/strict';
import { captionClampTargetHeight, captionEndsOnCompleteWord, clampTextToCompleteSentences, trimTextToCompleteSentences, wholeSentences } from '../src/features/global-feed/runtime/for-you/completeLineClamp';

// Owner, 4 Dec 2026: no ellipsis and no cut sentence. A caption shows the whole sentences that fit, or none.
const unlimited = clampTextToCompleteSentences('One. Two. Three.', () => true);
assert.equal(unlimited.text, 'One. Two. Three.');
assert.equal(unlimited.clamped, false);
const sentences = (candidate: string) => (candidate.match(/[.!?]/g) || []).length;
const fitted = clampTextToCompleteSentences('First point here. Second point here. Third point here.', candidate => sentences(candidate) <= 2);
assert.equal(fitted.text, 'First point here. Second point here.');
assert.equal(fitted.clamped, true);
assert.equal(/…|\.\.\./.test(fitted.text), false, 'no ellipsis');
assert.deepEqual(clampTextToCompleteSentences('One long sentence that does not fit.', () => false), { text: '', clamped: true }, 'nothing rather than a cut sentence');
assert.equal(wholeSentences('Rivers rose overnight. Officials said the dam…'), 'Rivers rose overnight.', "a publisher's cut tail is dropped");
assert.equal(wholeSentences('Rivers rose overnight. Officials said [...]'), 'Rivers rose overnight.');
assert.equal(wholeSentences('Officials said the dam…'), '', 'one cut sentence is nothing');
assert.equal(wholeSentences('A headline without a full stop'), 'A headline without a full stop', 'one unpunctuated phrase stays');
assert.equal(captionEndsOnCompleteWord('line stays cleanly bounded', 'line stays cleanly bounded'), true);
assert.equal(captionEndsOnCompleteWord('lin', 'line stays cleanly bounded'), false);

assert.equal(captionClampTargetHeight({ unconstrained: 200, leftover: 72, clientHeight: 72, maxHeight: 94 }), 72);
assert.equal(captionClampTargetHeight({ unconstrained: 40, leftover: 36, clientHeight: 36, maxHeight: 94 }), 36);
assert.equal(captionClampTargetHeight({ unconstrained: 200, leftover: 120, clientHeight: 72, maxHeight: 94 }), 72);
assert.equal(captionClampTargetHeight({ unconstrained: 200, leftover: 5, clientHeight: 5, maxHeight: 94, minReadable: 20 }), 94);
assert.equal(captionClampTargetHeight({ unconstrained: 40, leftover: 5, clientHeight: 5, maxHeight: 94, minReadable: 20 }), 40);
// A four-line title leaves one line: the caption must fit that line (whole sentences, or none), not show a cut one.
assert.equal(captionClampTargetHeight({ unconstrained: 74, leftover: 90, clientHeight: 19, maxHeight: 18.6, minReadable: 27.9 }), 18.6);

const fixtureSnippet = 'A deterministic intercepted-news fixture for card visual regression coverage. Detailed reporting remains visible when the card row has vertical room, while the final complete line stays cleanly bounded without exposing a clipped fragment underneath. Additional neutral context extends beyond the visible limit so the browser must clamp at a complete fourth line.';
const persisted = trimTextToCompleteSentences(fixtureSnippet, 360);
assert.equal(/…|\.\.\./.test(persisted), false, 'stored snippets carry no ellipsis');
assert.ok(fixtureSnippet.startsWith(persisted) && /[.!?]$/.test(persisted), 'stored snippets end on a whole sentence');
assert.equal(trimTextToCompleteSentences(fixtureSnippet, 1_200), wholeSentences(fixtureSnippet));
assert.equal(trimTextToCompleteSentences('', 360), '');

// A publisher's WordPress feed footer is dropped for display; a cut marker before it drops the cut sentence too.
const words = await import('../src/shared/wordLines');
const footer = 'Widows met today. Her Majesty will deliver the keynote [...] The post Widows Dialogue Conference first appeared on The Reporter | Fresh News, Daily.';
assert.equal(words.wholeSentences(footer), 'Widows met today.');
assert.equal(words.withoutFeedFooter('A full story. The post A full story appeared first on Wire.'), 'A full story.');
assert.equal(words.withoutFeedFooter('The post office reopened today.'), 'The post office reopened today.', 'ordinary text that starts the same way stays');
assert.equal(words.sentencesWithin(footer, 280), 'Widows met today.');
// 22 Dec 2026: a card ended in "programa de [...]": the feed's own line stood after the cut, in the publisher's language.
const cutSpanish = 'El fondo aprobó el plan. El país pidió un nuevo programa de [...] La entrada Un análisis del fondo se publicó primero en Ahora.';
assert.equal(words.wholeSentences(cutSpanish), 'El fondo aprobó el plan.');
assert.equal(words.wholeSentences('El país pidió un nuevo programa de [...] La entrada Un análisis del fondo aparece primero en Ahora.'), '', 'one cut sentence is nothing');
assert.equal(words.wholeSentences('Der Plan steht. Die Regierung will [...] Der Beitrag Plan erschien zuerst auf Heute.'), 'Der Plan steht.');
assert.equal(words.wholeSentences('Rivers rose overnight. Officials said the [...] Read the full story'), 'Rivers rose overnight.', 'a line after the cut goes with the cut sentence');
assert.equal(words.sentencesWithin(cutSpanish, 400), 'El fondo aprobó el plan.');
assert.equal(clampTextToCompleteSentences(cutSpanish, () => true).text, 'El fondo aprobó el plan.');
assert.equal(words.wholeSentences('He said "we [...] will go" and left. Officials agreed.'), 'He said "we [...] will go" and left. Officials agreed.', 'an omission inside a quotation stays');
assert.equal(words.withoutFeedFooter('La entrada del museo es gratuita los lunes.'), 'La entrada del museo es gratuita los lunes.', 'ordinary text that starts the same way stays');
// 14 Dec 2026: a card showed only "Sen." because the sentence rules ended a sentence at the title. Titles, initials
// and "U.S." stay inside their sentence; the fit check then keeps the whole sentence or nothing.
const senator = 'Sen. Bill Cassidy unveiled a plan on Sunday that would raise payroll taxes. It also widens benefits.';
assert.deepEqual(words.sentenceUnits(senator).map(unit => unit.trim()), ['Sen. Bill Cassidy unveiled a plan on Sunday that would raise payroll taxes.', 'It also widens benefits.']);
assert.equal(clampTextToCompleteSentences(senator, candidate => candidate.length <= 20).text, '', 'never just "Sen."');
assert.equal(words.sentencesWithin(senator, 80), 'Sen. Bill Cassidy unveiled a plan on Sunday that would raise payroll taxes.');
assert.equal(words.sentenceUnits('Dr. Lee met John F. Kennedy Jr. in the U.S. capital. Then she left.').length, 2);
assert.deepEqual(words.sentenceUnits('Rivers rose. Officials left.').map(unit => unit.trim()), ['Rivers rose.', 'Officials left.'], 'ordinary sentences still split');
console.log('Whole-sentence caption tests passed.');
