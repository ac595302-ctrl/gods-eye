import assert from 'node:assert/strict';

// What the editors do with a shared copy (22 Dec 2026): two people write in one paragraph and nothing is lost, Undo takes
// back only one's own, the caret and the marked cells stay where the person is. No browser: the keepers are called directly.
(globalThis as any).window ??= globalThis;
const { DocSession } = await import('../src/platform/documents/client/docSession');
const { emptyStudioDocument, runsPlainText } = await import('../src/platform/documents/shared/docModel');
const { updateBlockRuns, spliceRuns } = await import('../src/platform/documents/shared/docOps');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { SheetController } = await import('../src/platform/sheets/client/sheetController');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { SharedPaper } = await import('../src/platform/studio/together/client/sharedPaper');
const { SharedSheet } = await import('../src/platform/studio/together/client/sharedSheet');
const { movedPlace } = await import('../src/platform/studio/together/client/keepField');

/** Two copies that hand each other their steps when told to: until then both write without knowing of the other. */
const none = { content: async () => { throw new Error('not here'); }, sync: async () => { throw new Error('not here'); }, start: async () => undefined } as any;
const exchange = (all: any[]) => { const steps = all.map(copy => copy.log.stepsOf(copy.me, 1)); all.forEach((copy, at) => steps.forEach((list, by) => { if (by !== at) copy.event({ type: 'steps', steps: JSON.parse(JSON.stringify(list)) }); })); };

{
  const first = emptyStudioDocument('doc', 'Harbour'); first.blocks = [{ id: 'one', kind: 'paragraph', runs: [{ text: 'The quay is deep.' }] }];
  const start = { t: 0, have: {}, saved: SharedPaper.begin('document', first) }, people = [0, 1].map(() => {
    const session = new DocSession(first), shared = new SharedPaper<any>('document', 'doc', none, () => session.doc, { show: doc => { session.show(doc); } });
    shared.copy.begins(structuredClone(start) as any); session.share(shared as any); return session;
  });
  const text = (session: any) => runsPlainText(session.doc.blocks[0].runs), type = (session: any, next: string) => { const block = session.doc.blocks[0]; session.apply(updateBlockRuns(session.doc, 'one', spliceRuns(block.runs, next))); };
  const [ann, ben] = people as any[];
  type(ann, 'The north quay is deep.'); type(ann, 'The north quay is deep and wide.'); type(ben, 'The quay is deep. Ships wait.');
  exchange([ann.shared.copy, ben.shared.copy]);
  assert.equal(text(ann), text(ben)); for (const word of ['north', 'and wide', 'Ships wait.', 'quay is deep']) assert.ok(text(ann).includes(word), `${word} is lost: ${text(ann)}`);
  // Undo takes back only one's own words.
  while (ben.canUndo) ben.undo(); assert.equal(text(ben), 'The north quay is deep and wide.'); assert.ok(ann.canUndo);
  while (ben.canRedo) ben.redo(); assert.ok(text(ben).includes('Ships wait.') && text(ben).includes('north'));
  // Both type at the same time, letter by letter: one Undo takes back what was typed in one go, not its last letter only.
  const was = text(ben), more = ' Low water.', now = 'Now it is: ';
  for (let at = 0; at < more.length; at++) { type(ben, text(ben) + more[at]); type(ann, text(ann).slice(0, at) + now[at] + text(ann).slice(at)); exchange([ann.shared.copy, ben.shared.copy]); }
  assert.equal(text(ben), now + was + more); ben.undo(); assert.equal(text(ben), now + was); exchange([ann.shared.copy, ben.shared.copy]);
  ann.undo(); assert.ok(!text(ann).includes('Now') && text(ann).includes('Ships wait.'), text(ann)); ann.redo(); assert.equal(text(ann), now + was); exchange([ann.shared.copy, ben.shared.copy]); assert.equal(text(ben), now + was);
  // Whatever is typed and taken away letter by letter: all of it undone and done again is the same text, in the same order.
  let seed = 7; const pick = (most: number) => (seed = (seed * 48271) % 2147483647) % most;
  for (let round = 0; round < 60; round++) {
    const words = text(ben), how = pick(4); let at = pick(words.length + 1);
    for (let n = 0; n < 5; n++) { const now = text(ben); if (how === 0 && at > 0) { type(ben, now.slice(0, at - 1) + now.slice(at)); at--; } else if (how === 1 && at < now.length) type(ben, now.slice(0, at) + now.slice(at + 1)); else { type(ben, now.slice(0, at) + 'abcde'[n] + now.slice(at)); at++; } if (n === 2) { type(ann, `${text(ann)}.`); exchange([ann.shared.copy, ben.shared.copy]); } }
    const done = text(ben); ben.undo(); ben.redo(); assert.equal(text(ben), done, `round ${round}`);
    if (pick(2)) { ben.undo(); ben.undo(); ben.redo(); ben.redo(); assert.equal(text(ben), done, `two steps, round ${round}`); }
    exchange([ann.shared.copy, ben.shared.copy]); assert.equal(text(ann), text(ben));
  }
  // Many steps, back and forth again and again: each stop shows the text as it was there.
  for (let round = 0; round < 30; round++) {
    const stops = [text(ben)], newest = () => (ben as any).shared.copy.log.undos.at(-1)?.n;
    for (let step = 0; step < 6; step++) {
      (ben as any).shared.last = null; const kind = pick(4), before = newest(); let at = pick(text(ben).length + 1);
      for (let n = 0, most = 1 + pick(5); n < most; n++) { const now = text(ben), how = kind === 3 ? pick(3) : kind; if (how === 0 && at > 0) { type(ben, now.slice(0, at - 1) + now.slice(at)); at--; } else if (how === 1 && at < now.length) type(ben, now.slice(0, at) + now.slice(at + 1)); else { type(ben, now.slice(0, at) + 'vwxyz'[n] + now.slice(at)); at++; } }
      if (newest() !== before) stops.push(text(ben));
    }
    for (let walk = 0, at = stops.length - 1; walk < 24; walk++) { if (at > 0 && (pick(5) < 3 || at === stops.length - 1)) { ben.undo(); at--; } else { ben.redo(); at++; } assert.equal(text(ben), stops[at], `round ${round}, stop ${at}`); }
    exchange([ann.shared.copy, ben.shared.copy]); assert.equal(text(ann), text(ben));
  }
  // While letters are composed, what others write waits; then it is there.
  ann.shared.copy.hold(true); const before = text(ann); exchange([ann.shared.copy, ben.shared.copy]); assert.equal(text(ann), before); ann.shared.copy.hold(false); assert.equal(text(ann), text(ben));
  // A change that was prepared before others wrote keeps their words too.
  const old = ann.doc, prepared = updateBlockRuns(old, 'one', [{ text: `${text(ann)} Prepared.` }]); type(ben, `${text(ben)} Later.`); exchange([ann.shared.copy, ben.shared.copy]);
  ann.apply(prepared); assert.ok(text(ann).includes('Later.') && text(ann).includes('Prepared.'), text(ann));
  for (const session of people as any[]) { await session.shared.copy.close().catch(() => undefined); session.dispose(); }
}
assert.deepEqual([movedPlace('abc', 'xabc', 2), movedPlace('abc', 'abcx', 2), movedPlace('abc', 'abxc', 2), movedPlace('abcd', 'ad', 2), movedPlace('abc', 'abc', 3)].map((at, n) => (n === 2 ? at >= 2 && at <= 3 : at)), [3, 2, true, 1, 3]);

{
  const first = emptySheetDocument('sheet', 'Tide'); const id = first.sheets[0].id; first.sheets[0].cells = { A1: { v: 1 }, A2: { v: 2 }, A3: { v: 3 }, B3: { f: 'A3*2' } };
  const start = { t: 0, have: {}, saved: SharedSheet.begin(first) }, people = [0, 1].map(() => {
    const session: any = new SheetSession(structuredClone(first)), shared = new SharedSheet('sheet', none, { before: () => session.othersCome(), changed: done => session.othersCame(done) });
    shared.copy.begins(structuredClone(start) as any); session.share(shared);
    const controller = new SheetController(session); session.keepers.add(() => shared.keepCells(controller)); return { session, shared, controller };
  });
  const [ann, ben] = people;
  ben.controller.select({ row: 2, column: 1 }); ben.controller.beginEdit({ text: '=A3+A1' }); assert.equal(ben.controller.edit?.row, 2);
  ann.controller.selectRows(1, 1); ann.controller.insertLines('rows', 'before');
  if (!ann.session.canUndo) assert.fail('a row was put in');
  // Each app marks its own copy once another person has written in it: files made from it hold outside formulas as text.
  assert.deepEqual([ann.session.doc.others, ben.session.doc.others], [undefined, undefined]); exchange([ann.shared.copy, ben.shared.copy]); assert.deepEqual([ann.session.doc.others, ben.session.doc.others], [undefined, true]);
  assert.deepEqual([ben.controller.edit?.row, ben.controller.edit?.text, ben.controller.selection.active.row], [3, '=A4+A1', 3], 'the cell being written stays on its own row');
  ben.controller.commitEdit(null); exchange([ann.shared.copy, ben.shared.copy]);
  assert.equal(ann.session.doc.others, true); assert.ok(!JSON.stringify(SharedSheet.begin(ann.session.doc)).includes('"others"'), 'the mark stays here');
  assert.equal(ann.session.doc.sheets[0].cells.B4.f, 'A4+A1'); assert.deepEqual(ann.session.doc.sheets[0].cells, ben.session.doc.sheets[0].cells);
  const place = ben.shared.nameCell(id, 3, 1); assert.deepEqual(ann.shared.placeCell(place), { sheet: id, row: 3, column: 1 });
  // The row is taken out while it is written in: the words are told, not put in another cell.
  ben.controller.select({ row: 3, column: 1 }); ben.controller.beginEdit({ text: 'low water' });
  ann.session.undo(); ann.controller.selectRows(2, 2); ann.controller.deleteLines('rows'); exchange([ann.shared.copy, ben.shared.copy]);
  assert.equal(ben.controller.edit, null); assert.match(ben.controller.message ?? '', /low water/); assert.ok(!JSON.stringify(ben.session.doc.sheets[0].cells).includes('low water'));
  for (const person of people) { await person.shared.copy.close().catch(() => undefined); person.session.dispose({ checkpoint: false }); }
}
for (const kind of ['sheet', 'document'] as const) {
  // Another person's app says which document everyone starts from, but not whose it is: this copy keeps its own name and
  // its own file, so what follows them here (a live dataset, Save) cannot be pointed at something else from outside.
  const theirs: any = kind === 'sheet' ? emptySheetDocument('steered', 'Theirs') : emptyStudioDocument('steered', 'Theirs'), mine: any = kind === 'sheet' ? emptySheetDocument('my-own', 'Mine') : emptyStudioDocument('my-own', 'Mine');
  theirs.source = { name: 'steered.xlsx', original: 'x' };
  const start = { t: 0, have: {}, saved: kind === 'sheet' ? SharedSheet.begin(theirs) : SharedPaper.begin(kind, theirs) }, session: any = kind === 'sheet' ? new SheetSession(mine) : new DocSession(mine);
  const shared: any = kind === 'sheet' ? new SharedSheet('my-own', none, { before: () => session.othersCome(), changed: done => session.othersCame(done) }) : new SharedPaper<any>(kind, 'my-own', none, () => session.doc, { show: doc => { session.show(doc); } });
  shared.copy.begins(structuredClone(start)); session.share(shared);
  assert.deepEqual([session.doc.title, session.doc.id, session.doc.source], ['Theirs', 'my-own', undefined], kind);
  const steps = kind === 'sheet' ? [['set', null, 'id', 'steered', {}], ['set', null, 'source', { name: 'x' }, {}], ['set', null, 'others', null, {}]] : [['set', '', 'id', 'steered'], ['set', '', 'source', 'x']];
  shared.copy.event({ type: 'steps', steps: [{ by: 'someoneelse1', n: 1, t: 5, at: 5, ops: steps }] });
  assert.deepEqual([session.doc.id, session.doc.source], ['my-own', undefined], `${kind}: not by a later change either`); if (kind === 'sheet') assert.equal(session.doc.others, true, 'nobody else takes the mark away');
  await shared.copy.close().catch(() => undefined); session.dispose({ checkpoint: false });
}
console.log('Two people in one paragraph and one sheet lose no words, and each stays where they are.');
process.exit(0);
