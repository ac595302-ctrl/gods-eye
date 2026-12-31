import assert from 'node:assert/strict';

// Editing together, sheets (21 Dec 2026): people type, move rows, format, make tables and rules, and undo at the same
// time; their steps arrive late, in another order, twice, or after a restart. Everyone must end with the same workbook.
const { goodOps, goodStart } = await import('../src/platform/studio/together/shared/checkOps');
const { readSteps, SharedLog } = await import('../src/platform/studio/together/shared/sharedLog');
const { gridAdapter, joinText, patchChanges } = await import('../src/platform/studio/together/shared/gridShared');
const ops = await import('../src/platform/sheets/shared/sheetOps');
const { shiftCells } = await import('../src/platform/sheets/shared/sheetStructure');
const { checkSheetDocument, emptySheetDocument, styleKey } = await import('../src/platform/sheets/shared/sheetDocument');
const { stableKey } = await import('../src/platform/sheets/shared/files/xlsxStylePatch');
type Doc = ReturnType<typeof emptySheetDocument>; type Patch = import('../src/platform/sheets/shared/sheetOps').SheetPatch;
type Log = InstanceType<typeof SharedLog<any, any, any>>; type Step = NonNullable<ReturnType<Log['local']>>;

let seed = Number(process.env.SEED ?? 11);
const pick = (count: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % count; };
const look = (doc: Doc, at: number) => { const text = styleKey(Object.fromEntries(Object.entries(doc.styles[at]).filter(([, value]) => typeof value !== 'object' || Object.values(value as object).some(item => item !== undefined))) as never); return text === '{}' ? undefined : text; };
/** A workbook as it reads, whatever order its parts were made in. */
const shown = (doc: Doc) => stableKey({
  title: doc.title, names: [...doc.names].sort((a, b) => (`${a.name}${a.sheet}` < `${b.name}${b.sheet}` ? -1 : 1)), font: doc.font,
  sheets: doc.sheets.map(({ cells, merges, zoom: _zoom, rows, columns, validations, formatRules, ...sheet }) => ({
    // The same rule twice says no more than once.
    ...sheet, validations: [...new Set((validations ?? []).map(stableKey))], formatRules: [...new Set((formatRules ?? []).map(stableKey))], ...(merges?.length ? { merges: [...merges].sort() } : {}),
    cells: Object.fromEntries(Object.entries(cells).map(([address, { s, v, f, ...cell }]) => [address, { ...cell, ...(f === undefined ? { v } : { f }), ...(s ? { s: look(doc, s) } : {}) }]).filter(([, cell]) => Object.values(cell).some(value => value !== undefined))),
    rows: Object.fromEntries(Object.entries(rows ?? {}).map(([at, { style, ...line }]) => [at, { ...line, ...(style ? { style: look(doc, style) } : {}) }])),
    columns: Object.fromEntries(Object.entries(columns ?? {}).map(([at, { style, ...line }]) => [at, { ...line, ...(style ? { style: look(doc, style) } : {}) }])),
  })),
}).replace(/'([A-Za-z]\w*)'!/g, '$1!');
let clock = 1;
class Person {
  log: Log; sheets = 0;
  constructor(readonly me: string, start: any) { this.log = new SharedLog(gridAdapter, start, me, () => clock++) as Log; }
  get doc(): Doc { return this.log.state.doc; }
  fresh = () => `${this.me}.${this.sheets++}`;
  change(make: (doc: Doc, person: Person) => Patch | null): Step | null {
    let patch: Patch | null; const was = shown(this.doc);
    try { patch = make(this.doc, this); } catch (problem) { assert.ok(!/undefined|not a function|null/.test((problem as Error).message), (problem as Error).stack); assert.equal(shown(this.doc), was, 'a refused change leaves nothing'); return null; }
    if (!patch) return null;
    const wanted = shown(this.doc), step = this.log.local(patchChanges(this.log.state, patch, { by: this.me, next: this.log.next }));
    if (shown(this.doc) !== wanted) { differ(`a change shows here at once, as it was made: ${patch.label} ${JSON.stringify(step?.ops ?? patch).slice(0, 900)}`, wanted, shown(this.doc)); }
    checkSheetDocument(this.doc); return step;
  }
}
const differ = (what: string, a: string, b: string) => { let at = 0; while (at < a.length && a[at] === b[at]) at++; assert.fail(`${what}\n  ${a.slice(Math.max(0, at - 160), at + 200)}\n  ${b.slice(Math.max(0, at - 160), at + 200)}`); };
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const startOf = (doc: Doc) => ({ saved: { doc: copy(doc), lines: [] }, t: 0, have: {} });

const at = (row: number, column: number) => `${'ABCDEFGHIJ'[column]}${row + 1}`;
const WORDS = ['quay', 'north tide', '12', '7.5', 'the port opened', '', '=A1+B2', '=SUM(A1:B5)', "=SUM('Port log'!A2:A6)", '=$B$3*2', '=IF(C4>2,A1,"none")', '=SUM(A:A)', '=Totals+1', '=Sheet1!B2&"x"'];
function edit(doc: Doc, person: Person): Patch | null {
  const sheet = doc.sheets[pick(doc.sheets.length)], row = pick(9), column = pick(6), what = pick(34), area = { top: row, left: column, bottom: row + pick(3), right: column + pick(3) };
  const field = (after: any) => ops.setSheetFields(doc, sheet.id, after, 'Set');
  // A formula names only a sheet that is there: one that names none would be taken by a later rename.
  const has = (name: string) => doc.sheets.some(item => item.name === name), words = WORDS.filter(word => (has('Sheet1') || !word.includes('Sheet1')) && (has('Port log') || !word.includes('Port log')));
  if (what < 10) return ops.enterText(doc, sheet.id, Array.from({ length: 1 + pick(3) }, (_, n) => ({ row: row + n, column, raw: words[pick(words.length)] })));
  if (what < 12) { const cell = sheet.cells[at(row, column)]; return typeof cell?.v === 'string' ? ops.writeCells(doc, sheet.id, [{ row, column, cell: { ...cell, v: pick(2) ? `${cell.v} more` : `very ${cell.v}` } }], 'Type') : null; }
  if (what < 14) return shiftCells(doc, { sheet: sheet.id, axis: pick(3) ? 'rows' : 'columns', at: pick(7), count: 1 + pick(2) });
  if (what < 16) return shiftCells(doc, { sheet: sheet.id, axis: pick(3) ? 'rows' : 'columns', at: pick(7), count: -1 - pick(2) });
  if (what === 16) return shiftCells(doc, { sheet: sheet.id, axis: 'rows', at: row, count: pick(2) ? 1 : -1, band: { from: column, to: column + 1 } });
  if (what < 19) return ops.styleAreas(doc, sheet.id, [area], style => (pick(2) ? { ...style, font: { ...style.font, bold: style.font?.bold ? undefined : true } } : { ...style, fill: { color: ['#aa0000', '#00aa00'][pick(2)] } }) as never, 'Look');
  if (what === 19) return ops.clearAreas(doc, sheet.id, [area], (['contents', 'formats', 'all'] as const)[pick(3)]);
  if (what === 20) return ops.setEachLineSize(doc, sheet.id, pick(2) ? 'rows' : 'columns', new Map([[row, 10 + pick(5)]]));
  if (what === 21) return ops.mergeArea(doc, sheet.id, area);
  if (what === 22) return ops.unmergeAreas(doc, sheet.id, [area]);
  if (what === 23) { const rules = [...sheet.validations ?? []]; if (rules.length && pick(2)) rules.splice(pick(rules.length), 1, ...(pick(2) ? [{ ...rules[0], first: String(pick(9)) }] : [])); else rules.push({ areas: [`${at(row, column)}:${at(row + 2, column)}`], kind: 'custom', first: `${at(row, column)}>B2` }); return field({ validations: rules.length ? rules : undefined }); }
  if (what === 24) { const rules = [...sheet.formatRules ?? []]; if (rules.length > 1 && pick(2)) rules.reverse(); else rules.push({ areas: [`${at(row, column)}:${at(row + 1, column + 1)}`], kind: 'cells', test: { kind: 'formula', formula: `${at(row, column)}=$A$1+${pick(4)}` }, style: { bold: true } }); return field({ formatRules: rules }); }
  if (what === 25 && doc.sheets.length < 5) return pick(2) ? ops.addSheet(doc, person.fresh()) : ops.duplicateSheet(doc, sheet.id, person.fresh());
  if (what === 26) return pick(3) ? ops.moveSheet(doc, sheet.id, pick(doc.sheets.length)) : ops.removeSheet(doc, sheet.id);
  if (what === 27) return ops.renameSheet(doc, sheet.id, ['Port log', 'Sheet1', 'Data 2', 'Tides'][pick(4)]);
  if (what === 28) return pick(2) ? ops.setTitle(doc, `Harbour ${pick(5)}`) : ops.setFreeze(doc, sheet.id, pick(3), pick(3));
  if (what === 29) { const names = doc.names.filter(item => item.name !== 'Totals'); if (pick(3)) names.push({ name: 'Totals', formula: `${ops.sheetById(doc, sheet.id).name === 'Sheet1' ? 'Sheet1' : `'${sheet.name}'`}!$A$${1 + row}:$B$${3 + row}` }); const patch: Patch = { label: 'Names', cells: [], doc: { before: { names: doc.names }, after: { names } } }; ops.applyPatch(doc, patch); return patch; }
  if (what === 30) { const tables = [...sheet.tables ?? []]; if (tables.length) { const table = { ...tables[0] }; if (pick(3) === 0) return field({ tables: undefined }); if (pick(2)) table.fields = { [table.columns[0].toLowerCase()]: { filter: { values: [String(pick(3))] } } }; else table.columns = table.columns.map((name, n) => (n === 1 ? `Col ${pick(9)}` : name)); if (new Set(table.columns.map(name => name.toLowerCase())).size < table.columns.length) return null; return field({ tables: [table] }); } return field({ tables: [{ name: `T${person.me.replace(/\W/g, '')}${person.sheets++}`, ref: `${at(row, column)}:${at(row + 3, column + 2)}`, header: true, columns: ['One', 'Two', 'Three'] }] }); }
  if (what === 31) return field({ filter: sheet.filter ? undefined : `${at(0, 0)}:${at(5, 3)}`, filterRules: sheet.filter ? undefined : { 1: { values: ['12'] } } });
  if (what === 32) return field({ charts: [...(sheet.charts ?? []).slice(pick(2)), { id: person.fresh(), title: 'Depth', kind: 'bar', source: `'${sheet.name}'!A1:B4`, anchor: { row, column } }] });
  const cell = sheet.cells[at(row, column)];
  return ops.writeCells(doc, sheet.id, [{ row, column, cell: { ...cell, ...(pick(2) ? { note: { text: `note ${pick(9)}` } } : { link: 'https://example.org' }) } }], 'Note');
}

function run(rounds: number, turns: number, first: Doc) {
  let made = 0, undone = 0, joined = 0, forgotten = 0;
  for (let round = 0; round < rounds; round++) {
    let count = 0;
    const people = ['ann', 'ben', 'cy'].map(me => new Person(me, startOf(first))), wire: Array<{ to: Person; step: Step }> = [];
    const send = (from: Person, step: Step | null) => { if (!step) return; made++; const text = JSON.stringify([step]); for (const to of people) if (to !== from) { wire.push({ to, step: readSteps<any>(JSON.parse(text))[0] }); if (!pick(8)) wire.push({ to, step: readSteps<any>(JSON.parse(text))[0] }); } };
    const deliver = (n: number) => { const [{ to, step }] = wire.splice(n, 1); assert.ok(goodOps('sheet', step.ops), JSON.stringify(step.ops).slice(0, 600)); if (people.includes(to)) to.log.receive([step]); };
    const standings = (me: Person) => people.filter(other => other !== me).map(other => other.log.standing);
    for (let turn = 0; turn < turns; turn++) {
      const person = people[pick(people.length)], act = pick(20);
      if (act < 11) send(person, person.change(edit));
      else if (act === 11) { const step = person.log.undo(); if (step) { undone++; checkSheetDocument(person.doc); send(person, step); } }
      else if (act === 12) { const step = person.log.redo(); if (step) { checkSheetDocument(person.doc); send(person, step); } }
      else if (act === 13) forgotten += person.log.forget(standings(person));
      else if (act === 14 && people.length < 6 && !pick(3)) {
        const { start, steps } = copy(person.log.start(standings(person))) as ReturnType<Log['start']>; assert.ok(goodStart('sheet', start.saved), 'a start of this app passes the check'); const next = new Person(`new${round}-${count++}`, start); next.log.receive(steps); joined++;
        for (const other of people) if (other !== person) { const missing = other.log.missing(next.log.standing.have); assert.ok(missing, 'nothing the newcomer needs is forgotten'); wire.push(...missing.map(step => ({ to: next, step: copy(step) }))); }
        people.push(next);
        if (shown(next.doc) !== shown(person.doc)) differ('a newcomer sees what the person beside them sees', shown(person.doc), shown(next.doc));
      } else while (wire.length && pick(4)) deliver(pick(wire.length));
    }
    while (wire.length) deliver(pick(wire.length));
    const texts = people.map(person => shown(person.doc));
    texts.forEach((text, who) => { if (text !== texts[0]) differ(`round ${round}: ${people[0].me} and ${people[who].me} differ`, texts[0], text); });
    for (const person of people) { checkSheetDocument(person.doc); person.log.forget(standings(person)); assert.equal(person.log.count, 0, 'everything known to all is settled'); assert.equal(shown(person.doc), texts[0]); }
  }
  return `Sheets: ${made} steps, ${undone} undone, ${joined} joined later, ${forgotten} settled on the way`;
}

const doc = emptySheetDocument('w', 'Harbour');
doc.sheets.push({ id: 's2', name: 'Port log', cells: { A1: { v: 'Ship' }, A2: { v: 4 }, A3: { v: 6 }, B2: { f: 'Sheet1!A2*2' }, B3: { v: 'late' } } });
ops.enterText(doc, 's1', [{ row: 0, column: 0, raw: 'Port' }, { row: 0, column: 1, raw: 'Depth' }, { row: 1, column: 0, raw: 'North quay' }, { row: 1, column: 1, raw: '9' }, { row: 2, column: 0, raw: 'South quay' }, { row: 2, column: 1, raw: '7' }, { row: 4, column: 1, raw: '=SUM(B2:B3)' }]);

assert.equal(joinText('the port opened', 'the north port opened', 'the port opened in May'), 'the north port opened in May');
assert.equal(joinText('late', 'very late', ''), 'very ');
{ // Someone puts a row in above; another writes a formula and types in the same cell at the same time.
  const pair = () => [new Person('ann', startOf(doc)), new Person('ben', startOf(doc))];
  const both = (ann: Person, ben: Person, a: Step | null, b: Step | null) => { if (b) ann.log.receive([copy(b)]); if (a) ben.log.receive([copy(a)]); assert.equal(shown(ann.doc), shown(ben.doc)); };
  let [ann, ben] = pair();
  const a = ann.change(own => shiftCells(own, { sheet: 's1', axis: 'rows', at: 1, count: 2 })), b = ben.change(own => ops.enterText(own, 's1', [{ row: 5, column: 1, raw: '=B2+$B$3' }, { row: 1, column: 0, raw: 'North quay, new' }]));
  both(ann, ben, a, b);
  assert.equal(ann.doc.sheets[0].cells.B8.f, 'B4+$B$5'); assert.equal(ann.doc.sheets[0].cells.A4.v, 'North quay, new'); assert.equal(ann.doc.sheets[0].cells.B7.f, 'SUM(B4:B5)');
  // Ben takes his typing back: Ann's rows stay. Then Ann takes hers back: the sheet is as it was at the start.
  ann.log.receive([copy(ben.log.undo()!)]); assert.equal(ann.doc.sheets[0].cells.A4.v, 'North quay'); assert.equal(shown(ann.doc), shown(ben.doc));
  ben.log.receive([copy(ann.log.undo()!)]); assert.equal(shown(ann.doc), shown(doc)); assert.equal(shown(ben.doc), shown(doc));
  // Ann deletes a row that Ben's formula reads; her undo brings the row, its look and the formula back.
  [ann, ben] = pair();
  const look = ben.change(own => ops.styleAreas(own, 's1', [{ top: 1, left: 0, bottom: 1, right: 1 }], style => ({ ...style, font: { bold: true } }), 'Bold')); ann.log.receive([copy(look!)]);
  const f = ben.change(own => ops.enterText(own, 's2', [{ row: 5, column: 0, raw: '=Sheet1!B2' }])); ann.log.receive([copy(f!)]);
  const before = shown(ann.doc), gone = ann.change(own => shiftCells(own, { sheet: 's1', axis: 'rows', at: 1, count: -1 })); ben.log.receive([copy(gone!)]);
  assert.equal(ben.doc.sheets[1].cells.A6.f, '#REF!');
  const more = ben.change(own => ops.enterText(own, 's1', [{ row: 1, column: 2, raw: 'south' }]));
  const undo = ann.log.undo(); both(ann, ben, undo, more);
  assert.equal(ann.doc.sheets[1].cells.A6.f, 'Sheet1!B2'); assert.equal(ann.doc.sheets[0].cells.C3.v, 'south'); assert.equal(ann.doc.sheets[0].cells.B5.f, 'SUM(B2:B3)');
  ann.log.receive([copy(ben.log.undo()!)]); assert.equal(shown(ann.doc), before);
  // Both typed in one cell, and one made it bold.
  [ann, ben] = pair();
  const typed = (person: Person, value: string) => person.change(own => ops.writeCells(own, 's1', [{ row: 1, column: 0, cell: { ...own.sheets[0].cells.A2, v: value } }], 'Type'));
  both(ann, ben, typed(ann, 'New north quay'), typed(ben, 'North quay, closed')); assert.equal(ann.doc.sheets[0].cells.A2.v, 'New north quay, closed');
  // A rename and a formula that knows the sheet by its old name.
  both(ann, ben, ann.change(own => ops.renameSheet(own, 's2', 'Log')), ben.change(own => ops.enterText(own, 's1', [{ row: 7, column: 0, raw: "=SUM('Port log'!A2:A3)" }]))); assert.equal(ben.doc.sheets[0].cells.A8.f, 'SUM(Log!A2:A3)');
}
{ // Alone, taking back every step gives the workbook of the start, and doing them again the workbook of the end.
  for (let round = 0; round < 60; round++) {
    const one = new Person('ann', startOf(doc)), states = [shown(one.doc)], labels: string[] = [];
    while (states.length < 16) { const step = one.change((own, person) => { const patch = edit(own, person); labels.push(patch?.label ?? ''); return patch; }); if (step) states.push(shown(one.doc)); }
    const end = states[states.length - 1];
    for (let n = states.length - 2; n >= 0; n--) { const ops = JSON.stringify((one.log as any).undos.at(-1)); one.log.undo(); if (shown(one.doc) !== states[n]) differ(`round ${round}: undo of step ${n + 1} (${labels.filter(Boolean)[n]}) ${ops.slice(0, 1500)}`, states[n], shown(one.doc)); }
    while (one.log.redo()); if (shown(one.doc) !== end) differ(`round ${round}: all done again`, end, shown(one.doc));
  }
}
console.log(run(Number(process.env.ROUNDS ?? 70), 220, doc));
console.log('Everyone who edits together ends with the same workbook.');
