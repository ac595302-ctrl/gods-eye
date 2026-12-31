import assert from 'node:assert/strict';
import { openDocFile, saveDocxFile, saveOdtFile } from '../src/platform/documents/server/docFiles';
import { openDeckFile, savePptxFile } from '../src/platform/decks/server/deckFiles';
import { blockPlainText, emptyStudioDocument, type DocBlock, type StudioDocument } from '../src/platform/documents/shared/docModel';
import { emptyDeckDocument, makeLayoutSlide, type DeckDocument } from '../src/platform/decks/shared/deckModel';
import { applyStudioDocDiff, diffStudioDocuments } from '../src/platform/documents/shared/docOps';
import { applyDeckDiff, diffDeckDocuments } from '../src/platform/decks/shared/deckOps';
import { alignSequences } from '../src/platform/studio/shared/sequenceAlign';
import { lineChanges } from '../src/platform/studio/shared/lineChanges';

/**
 * Returning-file review (F-407 C2/C3): a file that comes back from an office app is lined up with the open document by
 * content, not by position, so accepting some changes never drops or moves anything the person did not accept.
 * Expected results are written out by hand.
 */

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

const para = (id: string, text: string): DocBlock => ({ id, kind: 'paragraph', runs: [{ text }] });
const texts = (doc: StudioDocument) => doc.blocks.map(blockPlainText).filter(text => text.trim());

function memo(): StudioDocument {
  const doc = emptyStudioDocument('doc-ret-2', 'Port memo');
  doc.blocks = [
    { id: 'h', kind: 'heading', level: 1, runs: [{ text: 'Port memo' }] },
    para('a', 'Alpha paragraph about Rotterdam.'),
    para('b', 'Bravo paragraph about Singapore.'),
    para('c', 'Charlie paragraph about Busan.'),
  ];
  return doc;
}

await check('a paragraph inserted in the office app is one addition; accepting it alone keeps every other paragraph', () => {
  const mine = memo();
  const incoming = structuredClone(mine);
  incoming.blocks.splice(2, 0, para('x', 'Inserted paragraph from the office app.'));
  const diff = diffStudioDocuments(mine, incoming);
  assert.deepEqual(diff.items.map(item => [item.kind, item.afterText]), [['added', 'Inserted paragraph from the office app.']]);
  const merged = applyStudioDocDiff(mine, incoming, new Set([diff.items[0].id]))!.after;
  assert.deepEqual(texts(merged), ['Port memo', 'Alpha paragraph about Rotterdam.', 'Inserted paragraph from the office app.', 'Bravo paragraph about Singapore.', 'Charlie paragraph about Busan.']);
  assert.deepEqual(merged.blocks.filter(b => b.id !== 'h').map(b => b.id).filter(id => ['a', 'b', 'c'].includes(id)), ['a', 'b', 'c']);
});

await check('a removed paragraph and an edited one are told apart; rejecting the removal keeps the paragraph in its place', () => {
  const mine = memo();
  const incoming = structuredClone(mine);
  incoming.blocks.splice(1, 1); // Alpha removed
  incoming.blocks[2] = para('c', 'Charlie paragraph about Busan, revised.');
  const diff = diffStudioDocuments(mine, incoming);
  assert.deepEqual(diff.items.map(item => [item.kind, item.label]), [['removed', 'Paragraph 1 removed'], ['changed', 'Paragraph 3']]);
  const change = diff.items.find(item => item.kind === 'changed')!;
  const merged = applyStudioDocDiff(mine, incoming, new Set([change.id]))!.after;
  assert.deepEqual(texts(merged), ['Port memo', 'Alpha paragraph about Rotterdam.', 'Bravo paragraph about Singapore.', 'Charlie paragraph about Busan, revised.']);
  assert.equal(merged.blocks[3].id, 'c', 'a changed paragraph keeps its ID');
});

await check('a document saved as .docx and opened again shows no changes: citations come back as citations', async () => {
  const mine = memo();
  mine.blocks.push(
    { id: 't', kind: 'table', headers: [[{ text: 'Port' }], [{ text: 'Calls' }]], rows: [[[{ text: 'Rotterdam' }], [{ text: '12' }]]] },
    para('end', 'Closing line.'),
  );
  mine.citations = [{ id: 'cit-1', label: 'Port weekly notice', url: 'https://example.test/notice' }];
  const { bytes } = await saveDocxFile(mine, { now: new Date('2026-12-10T12:00:00Z') });
  const back = openDocFile(bytes, 'Port memo.docx', 'doc-back');
  assert.deepEqual(back.citations.map(c => [c.label, c.url]), [['Port weekly notice', 'https://example.test/notice']]);
  assert.ok(!back.blocks.some(b => blockPlainText(b).trim() === 'References'), 'the References list is not body text');
  assert.deepEqual(diffStudioDocuments(mine, back).items, []);

  // A citation added in the office app is one new citation.
  const edited = structuredClone(back);
  edited.citations.push({ id: 'x', label: 'Harbour statistics', url: 'https://example.test/stats' });
  const diff = diffStudioDocuments(mine, edited);
  assert.deepEqual(diff.items.map(item => [item.kind, item.label, item.afterText]), [['added', 'New citation', 'Harbour statistics · https://example.test/stats']]);
  const merged = applyStudioDocDiff(mine, edited, new Set([diff.items[0].id]))!.after;
  assert.deepEqual(merged.citations.map(c => c.label), ['Port weekly notice', 'Harbour statistics']);
});

await check('a document saved as .odt and opened again shows no changes: citations come back as citations', async () => {
  const mine = memo();
  mine.citations = [
    { id: 'cit-1', label: 'Port weekly notice', url: 'https://example.test/notice' },
    { id: 'cit-2', label: 'Harbour office call', note: 'by phone, 9 Dec' },
  ];
  const { bytes } = await saveOdtFile(mine, { now: new Date('2026-12-10T12:00:00Z') });
  const back = openDocFile(bytes, 'Port memo.odt', 'doc-back-odt');
  assert.deepEqual(back.citations.map(c => [c.label, c.url, c.note]), [['Port weekly notice', 'https://example.test/notice', undefined], ['Harbour office call', undefined, 'by phone, 9 Dec']]);
  assert.ok(!back.blocks.some(b => blockPlainText(b).trim() === 'References'), 'the References list is not body text');
  assert.deepEqual(diffStudioDocuments(mine, back).items, []);
});

await check('a deck saved as .pptx and opened again shows no changes, empty placeholders included', async () => {
  const deck: DeckDocument = emptyDeckDocument('deck-ret', 'Ports');
  const figures = makeLayoutSlide('metrics', 'Port calls');
  if (figures.elements[0].kind === 'metric') { figures.elements[0].label = 'Rotterdam'; figures.elements[0].value = '12'; }
  deck.slides.push(figures);
  const { bytes } = await savePptxFile(deck, { now: new Date('2026-12-10T12:00:00Z') });
  const back = openDeckFile(bytes, 'Ports.pptx', 'deck-back');
  assert.deepEqual(diffDeckDocuments(deck, back).items, []);

  // A slide inserted at the start is one addition; accepting it keeps every slide in order.
  const edited = structuredClone(back);
  edited.slides.unshift({ ...makeLayoutSlide('title-body', 'Agenda'), id: 'new' });
  const diff = diffDeckDocuments(deck, edited);
  assert.deepEqual(diff.items.map(item => [item.kind, item.label]), [['added', 'New slide: Agenda']]);
  const merged = applyDeckDiff(deck, edited, new Set([diff.items[0].id]))!.after;
  assert.deepEqual(merged.slides.map(s => s.title), ['Agenda', ...deck.slides.map(s => s.title)]);
  assert.deepEqual(merged.slides.slice(1).map(s => s.id), deck.slides.map(s => s.id));
});

await check('the aligner keeps every base item once, in order, whatever the two versions are', () => {
  const spec = { key: (x: string) => x, kind: () => 'k', text: (x: string) => x, significant: (x: string) => x !== '' };
  const cases: Array<[string[], string[]]> = [
    [['a', 'b', 'c'], ['a', 'x', 'b', 'c']],
    [['a', '', 'b', 'c'], ['c', 'b', 'a']],
    [[], ['a']],
    [['a', 'b'], []],
    [['a', 'a', 'b'], ['a', 'b', 'b']],
  ];
  for (const [base, incoming] of cases) {
    const ops = alignSequences(base, incoming, spec);
    const baseSeen = ops.filter(op => op.op !== 'add').map(op => (op as { base: number }).base);
    assert.deepEqual(baseSeen, base.map((_, i) => i), `base order for ${JSON.stringify([base, incoming])}`);
    const incomingSeen = ops.flatMap(op => (op.op === 'add' || op.op === 'change' ? [op.incoming] : []));
    assert.deepEqual(incomingSeen, [...incomingSeen].sort((x, y) => x - y), 'incoming order');
  }
});

await check('a changed slide shows only its changed lines; the lines both versions share are shown once', () => {
  assert.deepEqual(lineChanges('Draft heading\nRotterdam: 12\nSingapore: 9', 'Port calls this week\nRotterdam: 12\nSingapore: 9'), [
    { kind: 'removed', text: 'Draft heading' }, { kind: 'added', text: 'Port calls this week' },
    { kind: 'same', text: 'Rotterdam: 12' }, { kind: 'same', text: 'Singapore: 9' },
  ]);
  assert.deepEqual(lineChanges('', 'New paragraph'), [{ kind: 'added', text: 'New paragraph' }]);
  assert.deepEqual(lineChanges('Gone', ''), [{ kind: 'removed', text: 'Gone' }]);
  assert.deepEqual(lineChanges('a\nb\nc', 'a\nx\nc').map(l => l.kind), ['same', 'removed', 'added', 'same']);
});

console.log(`\nstudioReturningDiff.test.ts: ${passed} passed`);
process.exit(0);
