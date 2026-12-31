import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DECK_PARITY, deckParityScore } from '../src/platform/decks/parity/deckParity';
import { checkDeckDocument, deckStats, emptyDeckDocument, newDeckId } from '../src/platform/decks/shared/deckModel';
import {
  addDeckSlide, addSlideElement, applyDeckDiff, deleteDeckSlide, deleteSlideElement, diffDeckDocuments,
  duplicateDeckSlide, moveDeckSlide, replaceDeckDocument, setDeckTheme, setDeckTitle, updateSlideElement,
  updateSlideMeta,
} from '../src/platform/decks/shared/deckOps';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

console.log('Report Studio Deck editor model, ops, diff & parity checks');

check('empty deck validates cleanly and creates title + summary slides', () => {
  const deck = checkDeckDocument(emptyDeckDocument('deck-synq-1', 'Synthetic Holdings Board Deck'));
  assert.equal(deck.slides.length, 2);
  assert.equal(deck.slides[0].layout, 'title');
  assert.ok(deckStats(deck).words >= 6);
});

check('add, duplicate, move, edit elements, notes, theme and delete slides', () => {
  let deck = emptyDeckDocument('deck-ops', 'Q4 Update');
  deck = setDeckTitle(deck, 'Synthetic Holdings Q4 Deck')!.after;
  assert.equal(setDeckTitle(deck, 'Synthetic ')!.after.title, 'Synthetic ', 'a space typed before the next word stays');
  deck = setDeckTheme(deck, 'midnight-slate')!.after;
  assert.equal(deck.theme, 'midnight-slate');

  const added = addDeckSlide(deck, 1, 'metrics', 'Headline KPIs');
  deck = added.patch.after;
  assert.equal(deck.slides.length, 3);
  assert.equal(deck.slides[2].elements.filter(e => e.kind === 'metric').length, 3);

  deck = updateSlideMeta(deck, added.slideId, { notes: 'Walk through gross margin expansion first.' })!.after;
  assert.equal(deck.slides[2].notes, 'Walk through gross margin expansion first.');

  const elId = newDeckId('el');
  deck = addSlideElement(deck, added.slideId, { id: elId, kind: 'text', x: 6, y: 74, w: 88, h: 16, text: 'Source: SYNQ model rev 2' })!.after;
  deck = updateSlideElement(deck, added.slideId, elId, el => (el.kind === 'text' ? { ...el, text: 'Source: SYNQ model rev 3' } : el))!.after;
  assert.ok(deck.slides[2].elements.some(e => e.kind === 'text' && e.text === 'Source: SYNQ model rev 3'));

  const dup = duplicateDeckSlide(deck, added.slideId);
  assert.ok(dup.patch && dup.slideId);
  deck = dup.patch.after;
  assert.equal(deck.slides.length, 4);

  deck = moveDeckSlide(deck, dup.slideId, -1)!.after;
  assert.equal(deck.slides[2].id, dup.slideId);

  deck = deleteSlideElement(deck, added.slideId, elId)!.after;
  deck = deleteDeckSlide(deck, dup.slideId)!.after;
  assert.equal(deck.slides.length, 3);
});

check('returning-file diff & selective slide accept preserves rejected slides', () => {
  let mine = emptyDeckDocument('deck-ret', 'Quarterly Review');
  mine = updateSlideMeta(mine, mine.slides[0].id, { title: 'Quarterly Review v1' })!.after;
  mine = updateSlideMeta(mine, mine.slides[1].id, { title: 'My Executive Summary', notes: 'My notes' })!.after;

  const incoming = structuredClone(mine);
  incoming.slides[0].title = 'Quarterly Review v2 (Edited in PowerPoint)';
  incoming.slides[1].title = 'Unwanted external rewrite';
  incoming.slides.push({ id: 'sld-ext', layout: 'title-body', title: 'Appendix from Reviewer', elements: [], notes: '' });

  const diff = diffDeckDocuments(mine, incoming);
  assert.equal(diff.items.length, 3);

  // Accept slide 0 and slide 2, reject slide 1!
  const chosen = new Set(diff.items.filter(d => d.slideIndex === 0 || d.slideIndex === 2).map(d => d.id));
  const merged = applyDeckDiff(mine, incoming, chosen)!;
  assert.equal(merged.after.slides[0].title, 'Quarterly Review v2 (Edited in PowerPoint)');
  assert.equal(merged.after.slides[1].title, 'My Executive Summary');
  assert.equal(merged.after.slides[2].title, 'Appendix from Reviewer');

  const restored = replaceDeckDocument(merged.after, mine, 'Restore earlier version');
  assert.equal(restored.after.id, 'deck-ret');
  assert.equal(restored.after.slides.length, 2);
});

check('Deck parity checklist references real test files for every working feature', () => {
  const score = deckParityScore(DECK_PARITY);
  assert.ok(score.works >= 12, `expected >= 12 working deck parity items, got ${score.works}`);
  for (const item of DECK_PARITY) {
    if (item.status === 'works') {
      assert.ok(item.tests && item.tests.length > 0, `working feature missing tests: ${item.feature}`);
      for (const rel of item.tests) {
        assert.ok(fs.existsSync(path.join(process.cwd(), rel)), `missing test file ${rel}`);
      }
    }
  }
});

console.log(`All ${passed} Deck editor checks passed.`);
