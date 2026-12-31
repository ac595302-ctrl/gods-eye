import assert from 'node:assert/strict';

// Undo in documents and decks (22 Dec 2026): each step shares every part that did not change, so a long session does not
// hold the document over and over, and a document that is shown is never changed in place.
(globalThis as any).window ??= globalThis;
const { keepAlike } = await import('../src/platform/studio/shared/keepAlike');
const docs = await import('../src/platform/documents/shared/docOps'), decks = await import('../src/platform/decks/shared/deckOps');
const { emptyStudioDocument } = await import('../src/platform/documents/shared/docModel'), { emptyDeckDocument } = await import('../src/platform/decks/shared/deckModel');
const { DocSession } = await import('../src/platform/documents/client/docSession'), { DeckSession } = await import('../src/platform/decks/client/deckSession');
const copy = <T,>(value: T): T => structuredClone(value);

{ // The parts that are alike are the same objects; what changed, came or went is new.
  const before = { title: 'Quay', list: [{ id: 'a', runs: [{ text: 'one' }] }, { id: 'b', runs: [{ text: 'two' }] }, { id: 'c', runs: [{ text: 'three' }] }], page: { size: 'a4' } };
  assert.equal(keepAlike(before, copy(before)), before);
  const typed = copy(before); typed.list[1].runs[0].text = 'two!'; const after = keepAlike(before, typed);
  assert.deepEqual(after.list.map((item, at) => item === before.list[at]), [true, false, true]); assert.equal(after.page, before.page); assert.equal(after.list[1].runs[0].text, 'two!'); assert.equal(before.list[1].runs[0].text, 'two');
  const put = copy(before); put.list.splice(1, 0, { id: 'n', runs: [{ text: 'new' }] }); const more = keepAlike(before, put); assert.deepEqual(more.list.map(item => before.list.indexOf(item)), [0, -1, 1, 2]);
  const gone = copy(before); gone.list.shift(); assert.deepEqual(keepAlike(before, gone).list.map(item => before.list.indexOf(item)), [1, 2]);
  const moved = copy(before); moved.list.reverse(); const turned = keepAlike(before, moved); assert.notEqual(turned.list, before.list); assert.deepEqual(turned.list.map(item => before.list.indexOf(item)), [2, 1, 0]);
  const less = copy(before) as { page?: unknown }; delete less.page; assert.notEqual(keepAlike(before, less), before); assert.equal(keepAlike({ a: 1, b: undefined }, { a: 1 }) && true, true);
  const none = { a: 1, b: undefined }; assert.equal(keepAlike(none, { a: 1 }), none, 'a setting without a value is none'); assert.deepEqual(keepAlike([1, 2], { 0: 1, 1: 2 }), { 0: 1, 1: 2 }); assert.equal(keepAlike(null, 'x'), 'x');
}
/** Any write to it now throws. */
const still = <T,>(value: T): T => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(still); } return value; };
type Session = { apply(patch: any): boolean; undo(): boolean; redo(): boolean; dispose(options?: any): void };
/** Every step on a document that cannot be written to, then back to the first state and forward to the last. */
function walk(session: Session, now: () => any, steps: Array<(doc: any) => any>) {
  still(now()); const states = [JSON.stringify(now())];
  for (const [n, step] of steps.entries()) { const patch = step(now()); assert.ok(patch, `step ${n} changes something`); still(patch.before); still(patch.after); session.apply({ ...patch, label: `${patch.label} ${n}` }); states.push(JSON.stringify(now())); }
  const parts = new Set<unknown>(), last = states.at(-1);
  while (session.undo()) { states.pop(); assert.equal(JSON.stringify(now()), states.at(-1)); for (const part of now().blocks ?? now().slides) parts.add(part); }
  while (session.redo()) { /* to the end */ } assert.equal(JSON.stringify(now()), last); return parts.size;
}
{
  const doc = emptyStudioDocument('doc', 'Harbour') as any; doc.blocks = [...Array.from({ length: 400 }, (_, n) => ({ id: `p${n}`, kind: 'paragraph', runs: [{ text: `Paragraph ${n}` }] })), { id: 'l', kind: 'list', ordered: false, items: [{ id: 'i1', runs: [{ text: 'one' }] }, { id: 'i2', runs: [{ text: 'two' }] }] }, { id: 't', kind: 'table', headers: ['Quay', 'Depth'], rows: [['North', '9'], ['South', '7']] }];
  const incoming = copy(doc); incoming.blocks[3].runs = [{ text: 'From a file' }]; const session = new DocSession(doc) as any;
  const steps: Array<(doc: any) => any> = [
    d => docs.setDocTitle(d, 'Harbour review'), d => docs.updateBlockRuns(d, 'p1', [{ text: 'Typed' }]), d => docs.toggleBlockMark(d, 'p1', 'bold'), d => docs.setBlockKind(d, 'p2', { kind: 'heading', level: 2 }), d => docs.setBlockAlign(d, 'p2', 'center'),
    d => docs.insertDocBlock(d, 5, { id: 'new', kind: 'paragraph', runs: [{ text: 'New' }] } as any), d => docs.moveDocBlock(d, 'new', 1), d => docs.deleteDocBlock(d, 'p7'), d => docs.updateListItemText(d, 'l', 'i1', 'one more'), d => docs.addListItem(d, 'l', 'i1'), d => docs.removeListItem(d, 'l', 'i2'),
    d => docs.addTableRow(d, 't'), d => docs.addTableColumn(d, 't'), d => docs.addDocCitation(d, { label: 'Port log', url: 'https://example.org' } as any), d => docs.removeDocCitation(d, d.citations[0].id),
    d => docs.replaceStudioDocument(d, incoming, 'Take the file’s version'), ...Array.from({ length: 90 }, (_, n) => (d: any) => docs.updateBlockRuns(d, `p${n + 20}`, [{ text: `Edit ${n}` }])),
  ];
  const parts = walk(session, () => session.doc, steps); assert.ok(parts < 402 + steps.length * 2 + 20, `106 steps in 402 blocks hold ${parts} blocks, not 42,000`); assert.equal(docs.setDocTitle(session.doc, session.doc.title), null); session.dispose();
}
{
  const deck = emptyDeckDocument('deck', 'Briefing') as any; deck.slides = Array.from({ length: 60 }, (_, n) => ({ id: `s${n}`, layout: 'title-body', title: `Slide ${n}`, notes: '', elements: [{ id: `e${n}`, kind: 'text', text: `Text ${n}`, x: 8, y: 30, w: 60, h: 12 }] }));
  const session = new DeckSession(deck) as any;
  const steps: Array<(deck: any) => any> = [
    d => decks.setDeckTitle(d, 'Briefing today'), d => decks.setDeckTheme(d, 'executive-light'), d => decks.addDeckSlide(d, 1, 'title-body' as any).patch, d => (decks.duplicateDeckSlide(d, 's2') as any).patch ?? decks.duplicateDeckSlide(d, 's2'), d => decks.moveDeckSlide(d, 's3', 1), d => decks.deleteDeckSlide(d, 's4'),
    d => decks.updateSlideMeta(d, 's5', { title: 'Changed' }), d => decks.addSlideElement(d, 's5', { id: 'x', kind: 'text', text: 'More', x: 1, y: 1, w: 9, h: 9 } as any), d => decks.updateSlideElement(d, 's5', 'x', element => ({ ...element, text: 'Less' }) as any), d => decks.deleteSlideElement(d, 's5', 'x'), ...Array.from({ length: 50 }, (_, n) => (d: any) => decks.updateSlideMeta(d, `s${n + 6}`, { notes: `Note ${n}` })),
  ];
  const parts = walk(session, () => session.deck, steps); assert.ok(parts < 60 + steps.length * 2 + 10, `60 steps in 60 slides hold ${parts} slides`); session.dispose();
}
console.log('Undo shares what did not change, and nothing that is shown is changed in place.');
process.exit(0);
