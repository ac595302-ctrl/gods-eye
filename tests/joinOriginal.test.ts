import assert from 'node:assert/strict';

// Joining a document with its file that was changed elsewhere (21 Dec 2026).
const { joinOriginal } = await import('../src/platform/studio/originals/shared/joinOriginal');
const { emptySheetDocument, checkSheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { checkStudioDocument } = await import('../src/platform/documents/shared/docModel');
const { checkDeckDocument } = await import('../src/platform/decks/shared/deckModel');
const { shiftCells } = await import('../src/platform/sheets/shared/sheetStructure');
const { renameSheet } = await import('../src/platform/sheets/shared/sheetOps');
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

// ---------- sheets ----------
{
  const base = emptySheetDocument('doc', 'Depths');
  base.sheets[0].id = 's1'; base.sheets[0].name = 'Quays';
  base.sheets[0].cells = { A1: { v: 'Quay' }, B1: { v: 'Depth' }, A2: { v: 'North' }, B2: { v: 9 }, A3: { v: 'South' }, B3: { v: 7 }, A4: { v: 'East' }, B4: { v: 5 }, A5: { v: 'All' }, B5: { f: 'SUM(B2:B4)', v: 21 } };
  base.sheets.push({ id: 's2', name: 'Notes', cells: { A1: { v: 'keep dry' } } });
  const mine = copy(base), theirs = copy(base);
  theirs.sheets.forEach((sheet, at) => { sheet.id = `x${at}`; }); // a file has no names of ours
  // Here: one depth, and a new line at the end. There: a row put in, another depth, the same depth as here, a renamed sheet, a wider column.
  mine.sheets[0].cells.B2 = { v: 11 }; mine.sheets[0].cells.B4 = { v: 6 }; mine.sheets[0].cells.A7 = { v: 'mine' };
  shiftCells(theirs, { sheet: 'x0', axis: 'rows', at: 2, count: 1 });
  Object.assign(theirs.sheets[0].cells, { A3: { v: 'West' }, B3: { v: 4 }, B4: { v: 8 }, B2: { v: 10 } });
  theirs.sheets[0].columns = { 0: { size: 20 } };
  renameSheet(theirs, 'x1', 'Remarks');
  const joined = joinOriginal('sheet', base, mine, theirs), doc = checkSheetDocument(copy(joined.doc)) as typeof base, start = joined.start as typeof base, { cells } = doc.sheets[0];
  assert.deepEqual(joined.ids, ['s1', 's2'], 'the file’s sheets keep our names');
  assert.deepEqual([cells.A3?.v, cells.B3?.v, cells.B4?.v, cells.B5?.v, cells.A8?.v, cells.B6?.f], ['West', 4, 8, 6, 'mine', 'SUM(B2:B5)'], 'both sides’ changes are in');
  assert.equal(cells.B2.v, 10, 'the same cell: the file’s is offered');
  assert.equal(doc.sheets[1].name, 'Remarks'); assert.equal(doc.sheets[0].columns?.[0]?.size, 20);
  assert.equal(start.sheets[0].cells.A8?.v, 'mine', 'the row put in needs no choice'); assert.equal(start.sheets[0].cells.B2.v, 11);
  const { items } = joined, chosen = (from: typeof items) => new Set(from.filter(item => !item.off).map(item => item.id));
  assert.equal(joined.moved, true);
  assert.deepEqual(items.map(item => item.label.split(':')[0]), ['Quays, B2', 'Quays, A3', 'Quays, B3', 'Quays, B4'], 'only the file’s changes are shown');
  assert.deepEqual(items.map(item => item.both && item.off), [true, false, false, false]);
  const taken = joined.take(chosen(items)) as typeof base;
  assert.deepEqual([taken.sheets[0].cells.B2.v, taken.sheets[0].cells.B3.v, taken.sheets[0].cells.B5.v], [11, 4, 6]);
  assert.equal(base.sheets[0].cells.B2.v, 9, 'the versions given are left alone'); assert.equal(mine.sheets[0].cells.A7?.v, 'mine');

  // A row that one side took out and the other changed stays.
  const less = copy(base), more = copy(base);
  shiftCells(less, { sheet: 's1', axis: 'rows', at: 2, count: -1 }); more.sheets[0].cells.B3 = { v: 70 };
  const there = joinOriginal('sheet', base, less, more), back = joinOriginal('sheet', base, more, less);
  assert.equal(there.kept, 1); assert.equal((there.doc as typeof base).sheets[0].cells.B3.v, 70);
  assert.equal(back.kept, 1); assert.equal((back.doc as typeof base).sheets[0].cells.B3.v, 70); assert.equal(back.items.length, 0);
  // Nothing to choose from when only the document changed.
  assert.equal(joinOriginal('sheet', base, mine, copy(base)).items.length, 0);
  // Without the version both started from, nothing is chosen for the person.
  const blind = joinOriginal('sheet', null, mine, theirs); assert.ok(blind.unknown && blind.items.length && blind.items.every(item => item.off));
}

// ---------- documents ----------
{
  const words = (id: string, text: string) => ({ id, kind: 'paragraph' as const, runs: [{ text }] });
  const base = checkStudioDocument({ schema: 'gods-eye.studio-document', id: 'doc', title: 'Harbour', updatedAt: 1, citations: [], comments: [], blocks: [
    { id: 'h', kind: 'heading', level: 1, runs: [{ text: 'The harbour' }] }, words('p1', 'The north quay is deep.'), words('p2', 'The south quay is shallow.'), words('p3', 'Ships wait outside.'), words('p4', 'The pilot is on call.'),
  ] });
  const mine = copy(base), theirs = copy(base), text = (doc: unknown) => (doc as typeof base).blocks.map(block => ('runs' in block ? block.runs.map(run => run.text).join('') : ''));
  const set = (doc: typeof base, id: string, to: string) => { (doc.blocks.find(block => block.id === id) as { runs: unknown }).runs = [{ text: to }]; };
  set(mine, 'p1', 'The north quay is very deep.'); set(mine, 'p3', 'Ships wait outside, two today.'); mine.blocks = mine.blocks.filter(block => block.id !== 'p4');
  set(theirs, 'p1', 'The old north quay is deep.'); set(theirs, 'p2', 'The south quay is dredged.'); set(theirs, 'p4', 'The pilot is on call at night.'); theirs.blocks = theirs.blocks.filter(block => block.id !== 'p3'); theirs.blocks.push(words('new', 'A last line.'));
  theirs.blocks.forEach((block, at) => { block.id = `f${at}`; });
  const joined = joinOriginal('document', base, mine, theirs), doc = checkStudioDocument(copy(joined.doc)), { items } = joined;
  assert.deepEqual(text(doc), ['The harbour', 'The old north quay is very deep.', 'The south quay is dredged.', 'The pilot is on call at night.', 'A last line.']);
  assert.equal(items.filter(item => item.both).length, 3, 'the words both changed, the line removed there, the line removed here');
  const removed = items.find(item => item.off)!; assert.ok(removed.after === '' && removed.before.includes('two today'));
  const taken = joined.take(new Set(items.filter(item => !item.off).map(item => item.id)));
  assert.ok(text(taken).includes('Ships wait outside, two today.') && text(taken).includes('The old north quay is very deep.'));
  assert.equal(joined.ids.length, theirs.blocks.length); assert.deepEqual(joined.ids.slice(0, 3), ['h', 'p1', 'p2']);
}

// ---------- decks ----------
{
  const say = (id: string, text: string, x = 10) => ({ id, kind: 'text' as const, text, x, y: 20, w: 40, h: 10 });
  const base = checkDeckDocument({ schema: 'gods-eye.studio-deck', id: 'deck', title: 'Harbour', aspect: '16:9', updatedAt: 1, theme: undefined, slides: [
    { id: 'a', layout: 'title', title: 'The harbour', notes: '', elements: [say('a1', 'North')] }, { id: 'b', layout: 'blank', title: 'Depths', notes: '', elements: [say('b1', 'Nine metres'), say('b2', 'Seven metres', 50)] },
  ] } as never);
  const mine = copy(base), theirs = copy(base);
  mine.slides[1].title = 'Depths today'; theirs.slides[1].elements[1] = { ...theirs.slides[1].elements[1], text: 'Eight metres' } as never; theirs.slides[0].elements[0].x = 30;
  theirs.slides.forEach((slide, at) => { slide.id = `f${at}`; slide.elements.forEach((element, n) => { element.id = `f${at}.${n}`; }); });
  const joined = joinOriginal('deck', base, mine, theirs), deck = checkDeckDocument(copy(joined.doc));
  assert.equal(deck.slides[1].title, 'Depths today'); assert.equal((deck.slides[1].elements[1] as { text: string }).text, 'Eight metres');
  assert.equal((joined.start as typeof base).slides[0].elements[0].x, 30, 'a moved shape comes with the file'); assert.deepEqual(joined.ids, ['a', 'a1', 'b', 'b1', 'b2']);
  assert.deepEqual(joined.items.map(item => [item.both, item.off]), [[true, false]]);
}
console.log('A document and its changed file are joined without losing a change of either side.');
