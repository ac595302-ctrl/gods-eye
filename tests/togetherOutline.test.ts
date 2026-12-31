import assert from 'node:assert/strict';

// Editing together, documents and decks (21 Dec 2026): people type, move, take out and undo at the same time; their steps
// arrive late, in another order, twice, or after a restart. Everyone must end with the same document.
const { goodOps, goodStart } = await import('../src/platform/studio/together/shared/checkOps');
const { readSteps, SharedLog } = await import('../src/platform/studio/together/shared/sharedLog');
const { outlineAdapter, outlineChanges, outlineOf, outlineState } = await import('../src/platform/studio/together/shared/outlineShared');
const shapes = await import('../src/platform/studio/together/shared/outlineDocuments');
const { checkStudioDocument, emptyStudioDocument } = await import('../src/platform/documents/shared/docModel');
const { checkDeckDocument, emptyDeckDocument } = await import('../src/platform/decks/shared/deckModel');
const { stableKey } = await import('../src/platform/sheets/shared/files/xlsxStylePatch');
const text = (value: unknown) => stableKey(JSON.parse(JSON.stringify(value)));
type Doc = ReturnType<typeof emptyStudioDocument>; type Deck = ReturnType<typeof emptyDeckDocument>;
type Log = InstanceType<typeof SharedLog<any, any, any>>; type Step = NonNullable<ReturnType<Log['local']>>;

let seed = 7;
const pick = (count: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % count; };
const WORDS = ['quay', 'tide', '9.5', ' ', ', ', 'the port', 'é', '😀', 'north '];
const some = () => Array.from({ length: 1 + pick(3) }, () => WORDS[pick(WORDS.length)]).join('');

type Kind<D> = { outline(doc: D, state: any, fresh: () => string): any; make(outline: any, own: D): D; check(doc: unknown): unknown; edit(doc: D, fresh: () => string): void };
class Person<D> {
  log: Log; doc: D; names = 0;
  constructor(readonly kind: Kind<D>, readonly me: string, start: any, own: D) { this.log = new SharedLog(outlineAdapter, start, me, () => clock++); this.doc = this.shown(own); }
  shown(own: D) { return this.kind.make(outlineOf(this.log.state), own); }
  fresh = () => `${this.me}.${this.names++}`;
  change(edit: (doc: D) => void): Step | null {
    const next = structuredClone(this.doc); edit(next);
    const step = this.log.local(outlineChanges(this.log.state, this.kind.outline(next, this.log.state, this.fresh), this.log.next));
    const wanted = text(this.kind.make(outlineOf(outlineState(this.kind.outline(next, null, () => 'x'))), next)); this.doc = this.shown(this.doc);
    assert.equal(text(this.doc), wanted, 'a change shows here at once, as it was made');
    this.kind.check(this.doc); return step;
  }
}
let clock = 1;
const startOf = <D,>(kind: Kind<D>, doc: D) => ({ saved: outlineAdapter.save(outlineState(kind.outline(doc, null, () => 'none'))), t: 0, have: {} });

/** Text edits like a person's: put in, take out, make bold. */
const edited = (text: string) => { const at = pick(text.length + 1); return pick(3) ? text.slice(0, at) + some() + text.slice(at) : text.slice(0, at) + text.slice(at + pick(6)); };
const whole = (text: string) => text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
const documents: Kind<Doc> = {
  outline: shapes.documentOutline, make: shapes.outlineDocument, check: checkStudioDocument,
  edit(doc, fresh) {
    const at = pick(doc.blocks.length), block = doc.blocks[at], what = pick(12);
    const runs = (list: Array<{ text: string; bold?: boolean; color?: string }>) => { const n = pick(list.length), run = { ...list[n] }; if (pick(4)) run.text = whole(edited(run.text)); else if (pick(2)) run.bold = !run.bold || undefined; else run.color = pick(2) ? '#aa2200' : undefined; const next = list.map((item, index) => (index === n ? run : item)).filter(item => item.text); if (!pick(5)) next.push({ text: some(), bold: true }); return next.length ? next : [{ text: '' }]; };
    if (what < 5 && 'runs' in block) block.runs = runs(block.runs);
    else if (what < 5 && block.kind === 'list') { const item = block.items[pick(block.items.length)]; if (pick(2)) item.runs = runs(item.runs); else if (pick(2)) block.items.splice(pick(block.items.length + 1), 0, { id: fresh(), runs: [{ text: some() }] }); else if (block.items.length > 1) block.items.splice(pick(block.items.length), 1); }
    else if (what < 5 && block.kind === 'table') { const row = pick(block.rows.length + 1), column = pick(block.headers.length), act = pick(6); if (act < 3) { const line = row ? block.rows[row - 1] : block.headers; if (line) line[column] = runs(line[column]); } else if (act === 3) block.rows.splice(row, 0, block.headers.map(() => [{ text: some() }])); else if (act === 4 && block.rows.length > 1) block.rows.splice(Math.min(row, block.rows.length - 1), 1); else for (const line of [block.headers, ...block.rows]) line.splice(column, 0, [{ text: some() }]); }
    else if (what === 5) doc.blocks.splice(at, 0, { id: fresh(), kind: 'paragraph', runs: [{ text: some() }] });
    else if (what === 6) doc.blocks.splice(at, 0, { id: fresh(), kind: 'list', ordered: Boolean(pick(2)), items: [{ id: fresh(), runs: [{ text: some() }] }, { id: fresh(), runs: [{ text: some() }] }] });
    else if (what === 7 && doc.blocks.length > 3) doc.blocks.splice(at, 1);
    else if (what === 8) doc.blocks.splice(pick(doc.blocks.length), 0, doc.blocks.splice(at, 1)[0]);
    else if (what === 9 && 'runs' in block) doc.blocks[at] = pick(2) ? { id: block.id, kind: 'heading', level: (1 + pick(4)) as 1, runs: block.runs } : { id: block.id, kind: 'list', ordered: false, items: [{ id: fresh(), runs: block.runs }] };
    else if (what === 10) { doc.title = `Title ${pick(9)}`; doc.page = { ...doc.page!, header: pick(2) ? some().trim() || undefined : undefined } as Doc['page']; }
    else if (pick(2)) doc.comments.push({ id: fresh(), blockId: block.id, text: some(), createdAt: 1 }); else if (doc.comments.length) doc.comments[0].resolved = !doc.comments[0].resolved || undefined;
  },
};
const decks: Kind<Deck> = {
  outline: shapes.deckOutline, make: shapes.outlineDeck, check: checkDeckDocument,
  edit(deck, fresh) {
    const at = pick(deck.slides.length), slide = deck.slides[at], what = pick(9), element = slide.elements[pick(slide.elements.length || 1)];
    if (what === 0) slide.title = whole(edited(slide.title)); else if (what === 1) slide.notes = whole(edited(slide.notes));
    else if (what === 2) deck.slides.splice(at, 0, { id: fresh(), layout: 'blank', title: some(), notes: '', elements: [{ id: fresh(), kind: 'text', x: 1, y: 2, w: 3, h: 4, text: some() }] });
    else if (what === 3 && deck.slides.length > 1) deck.slides.splice(at, 1); else if (what === 4) deck.slides.splice(pick(deck.slides.length), 0, deck.slides.splice(at, 1)[0]);
    else if (what === 5) slide.elements.push({ id: fresh(), kind: 'table', x: 5, y: 5, w: 50, h: 40, headers: ['A', 'B'], rows: [['1', '2'], ['3', '4']] });
    else if (!element) slide.elements.push({ id: fresh(), kind: 'bullets', x: 5, y: 5, w: 50, h: 40, items: [some(), some()] });
    else if (what === 6) { element.x = pick(90); element.y = pick(90); } else if (what === 7 && slide.elements.length > 1) slide.elements.splice(slide.elements.indexOf(element), 1);
    else if (element.kind === 'text') element.text = whole(edited(element.text)); else if (element.kind === 'bullets') element.items = whole(edited(element.items.join('\n'))).split('\n'); else if (element.kind === 'table') { if (pick(2)) element.rows[pick(element.rows.length)][0] = some(); else element.rows.splice(pick(element.rows.length), 0, element.headers.map(some)); }
  },
};

function run<D>(name: string, kind: Kind<D>, first: D, rounds: number, turns: number) {
  let made = 0, undone = 0, joined = 0, forgotten = 0;
  for (let round = 0; round < rounds; round++) {
    let count = 0;
    const start = startOf(kind, first), people = ['ann', 'ben', 'cy'].map(me => new Person(kind, me, start, first)), wire: Array<{ to: Person<D>; step: Step }> = [];
    const send = (from: Person<D>, step: Step | null) => { if (!step) return; made++; for (const to of people) if (to !== from) { wire.push({ to, step: readSteps<any>(JSON.parse(JSON.stringify([step])))[0] }); if (!pick(8)) wire.push({ to, step }); } };
    const deliver = (n: number) => { const [{ to, step }] = wire.splice(n, 1); assert.ok(goodOps('document', step.ops), JSON.stringify(step.ops).slice(0, 600)); if (people.includes(to) && to.log.receive([step])) to.doc = to.shown(to.doc); };
    const standings = (me: Person<D>) => people.filter(other => other !== me).map(other => other.log.standing);
    for (let turn = 0; turn < turns; turn++) {
      const person = people[pick(people.length)], act = pick(20);
      if (act < 11) send(person, person.change(doc => kind.edit(doc, person.fresh)));
      else if (act === 11) { const step = person.log.undo(); if (step) { undone++; person.doc = person.shown(person.doc); kind.check(person.doc); send(person, step); } }
      else if (act === 12) { const step = person.log.redo(); if (step) { person.doc = person.shown(person.doc); send(person, step); } }
      else if (act === 13) forgotten += person.log.forget(standings(person));
      else if (act === 14 && people.length < 6 && !pick(3)) { // Someone new, or the same person after a restart: a start and the steps after it, then whatever is on its way.
        const { start: now, steps } = JSON.parse(JSON.stringify(person.log.start(standings(person)))) as ReturnType<Log['start']>; assert.ok(goodStart('document', now.saved), 'a start of this app passes the check'); const next = new Person(kind, `new${round}-${count++}`, now, first); next.log.receive(steps); next.doc = next.shown(first); joined++;
        for (const other of people) if (other !== person) { const missing = other.log.missing(next.log.standing.have); assert.ok(missing, 'nothing the newcomer needs is forgotten'); wire.push(...missing.map(step => ({ to: next, step }))); }
        people.push(next);
        assert.equal(text(next.doc), text(person.doc), 'a newcomer sees what the person beside them sees');
      }
      else while (wire.length && pick(4)) deliver(pick(wire.length));
    }
    while (wire.length) deliver(pick(wire.length));
    const texts = people.map(person => text({ ...person.doc, updatedAt: 0 }));
    for (const [who, one] of texts.entries()) if (one !== texts[0]) { let at = 0; while (one[at] === texts[0][at]) at++; assert.fail(`${name} round ${round}, ${people[0].me} and ${people[who].me} differ: …${texts[0].slice(Math.max(0, at - 80), at + 60)}… …${one.slice(Math.max(0, at - 80), at + 60)}…`); }
    for (const person of people) { person.log.forget(standings(person)); assert.equal(person.log.count, 0, 'everything known to all is settled'); assert.equal(text({ ...person.shown(person.doc), updatedAt: 0 }), texts[0]); }
  }
  return `${name}: ${made} steps, ${undone} undone, ${joined} joined later, ${forgotten} settled on the way`;
}

const doc = emptyStudioDocument('d', 'Harbour'); doc.updatedAt = 1;
doc.blocks = [{ id: 'h', kind: 'heading', level: 1, runs: [{ text: 'Harbour' }] }, { id: 'p', kind: 'paragraph', runs: [{ text: 'The north quay ' }, { text: 'opened', bold: true }, { text: ' in May.' }] }, { id: 'l', kind: 'list', ordered: false, items: [{ id: 'l1', runs: [{ text: 'One' }] }, { id: 'l2', runs: [{ text: 'Two' }] }] },
  { id: 't', kind: 'table', headers: [[{ text: 'Port' }], [{ text: 'Depth' }]], rows: [[[{ text: 'North' }], [{ text: '9' }]], [[{ text: 'South' }], [{ text: '7' }]]] }, { id: 'q', kind: 'quote', runs: [{ text: 'Said.' }] }];
const deck = emptyDeckDocument('k', 'Harbour'); deck.updatedAt = 1; deck.slides.forEach((slide, at) => { slide.id = `s${at}`; slide.elements.forEach((element, n) => { element.id = `s${at}e${n}`; }); });

{ // Two people in one paragraph: both changes stay, letter by letter; undo takes back only one's own.
  const start = startOf(documents, doc), ann = new Person(documents, 'ann', start, doc), ben = new Person(documents, 'ben', start, doc), words = (person: Person<Doc>, at = 1) => (person.doc.blocks[at] as { runs: Array<{ text: string }> }).runs.map(part => part.text).join('');
  const a = ann.change(own => { (own.blocks[1] as any).runs = [{ text: 'The new north quay ' }, { text: 'opened', bold: true }, { text: ' in May.' }]; })!, b = ben.change(own => { (own.blocks[1] as any).runs[2].text = ' in June 2026.'; own.blocks.splice(4, 1); })!;
  ann.log.receive([b]); ben.log.receive([a]); ann.doc = ann.shown(ann.doc); ben.doc = ben.shown(ben.doc);
  assert.equal(words(ann), 'The new north quay opened in June 2026.'); assert.equal(words(ben), words(ann)); assert.equal((ann.doc.blocks[1] as any).runs[1].bold, true); assert.equal(ann.doc.blocks.length, 4);
  // Ann changes the quote Ben took out: it stays out, and Ben's undo brings it back.
  const undo = ben.log.undo()!; ann.log.receive([undo]); ann.doc = ann.shown(ann.doc); ben.doc = ben.shown(ben.doc); assert.equal(words(ann), 'The new north quay opened in May.'); assert.equal(ann.doc.blocks[4].id, 'q'); assert.deepEqual(ann.doc.blocks, ben.doc.blocks);
  const redo = ben.log.redo()!; ann.log.receive([redo]); ann.doc = ann.shown(ann.doc); assert.equal(words(ann), 'The new north quay opened in June 2026.'); assert.equal(ben.log.undo()!.ops.length > 0, true);
}
console.log(run('Documents', documents, doc, 60, 260));
console.log(run('Decks', decks, deck, 60, 200));
console.log('Everyone who edits together ends with the same document and the same deck.');
