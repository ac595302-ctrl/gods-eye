import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

// Large files in Report Studio (22 Dec 2026): what opening, typing, sharing and saving cost with 80,000 cells and with
// 2,000 paragraphs, all made here in memory. The limits are wide, so a slow computer passes and a step that suddenly
// works through the whole file again for each key does not. STUDIO_MEASURE=<file> writes the times down.
(globalThis as any).window ??= globalThis;
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { saveXlsxFile } = await import('../src/platform/sheets/server/sheetFiles');
const { applyPatch, enterText } = await import('../src/platform/sheets/shared/sheetOps');
const { emptyStudioDocument } = await import('../src/platform/documents/shared/docModel');
const { saveDocxFile } = await import('../src/platform/documents/server/docFiles');
const { updateBlockRuns } = await import('../src/platform/documents/shared/docOps');
const { openOriginal, patchOriginal } = await import('../src/platform/studio/originals/server/patchOriginal');
const { originalIds } = await import('../src/platform/studio/originals/shared/originalKinds');
const { joinOriginal } = await import('../src/platform/studio/originals/shared/joinOriginal');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { DocSession } = await import('../src/platform/documents/client/docSession');
const { SharedSheet } = await import('../src/platform/studio/together/client/sharedSheet');
const { SharedPaper } = await import('../src/platform/studio/together/client/sharedPaper');
type Paper = ReturnType<typeof emptyStudioDocument>;

const times: Array<[string, number, string?]> = [];
const timed = async <T,>(what: string, work: () => T | Promise<T>, note?: (result: T) => string): Promise<T> => { const at = performance.now(), result = await work(); times.push([what, performance.now() - at, note?.(result)]); return result; };
/** The middle of several runs, so one garbage collection does not decide. */
const middle = async (what: string, runs: number, work: (n: number) => unknown) => { const all: number[] = []; for (let n = 0; n < runs; n++) { const at = performance.now(); await work(n); all.push(performance.now() - at); } all.sort((a, b) => a - b); times.push([what, all[runs >> 1], `slowest ${all.at(-1)!.toFixed(1)} ms`]); return all[runs >> 1]; };
const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`, none = { content: async () => { throw Error('none'); }, sync: async () => { throw Error('none'); }, start: async () => undefined } as any;
setFlagsFromString('--expose_gc'); const collect = runInNewContext('gc') as () => void, held = () => { collect(); return process.memoryUsage().heapUsed; };
const pass = (from: any, to: any, after: number) => { const steps = JSON.parse(JSON.stringify(from.copy.log.stepsOf(from.copy.log.me, after))); to.copy.event({ type: 'steps', steps }); return JSON.stringify(steps).length; };

{ // 10,000 rows of 8 columns, one of them a formula.
  const book = emptySheetDocument('book', 'Depths'), cells: any = {};
  for (let row = 1; row <= 10_000; row++) { for (let at = 0; at < 7; at++) cells[`${'ABCDEFG'[at]}${row}`] = { v: at ? row * at : `Quay ${row}` }; cells[`H${row}`] = { f: `SUM(B${row}:G${row})` }; }
  book.sheets[0].cells = cells;
  const file = (await timed('sheet: write a new file', () => saveXlsxFile(book), made => kb(made.bytes.length))).bytes;
  const doc = await timed('sheet: open the file', () => openOriginal(file, 'big.xlsx', 'sheet', 'big')) as typeof book, sheet = doc.sheets[0].id;
  const ids = originalIds('sheet', doc), write = (change: { row: number; column: number; raw: string }) => { const next = structuredClone(doc); applyPatch(next, enterText(next, sheet, [change])!); return next; }, edited = write({ row: 500, column: 1, raw: '77' });
  const patched = await timed('sheet: save one cell into the file', () => patchOriginal(Buffer.from(file), 'big.xlsx', 'sheet', edited, { ids }), made => kb(made.bytes.length));
  assert.equal((openOriginal(Buffer.from(patched.bytes), 'big.xlsx', 'sheet', 'read') as typeof book).sheets[0].cells.B501.v, 77);
  const other = write({ row: 9_000, column: 2, raw: '5' });
  const joined = await timed('sheet: join with a changed file', () => joinOriginal('sheet', doc, edited, other)); assert.equal((joined.doc as typeof book).sheets[0].cells.C9001.v, 5);
  const session: any = new SheetSession(structuredClone(doc)); let row = 0;
  const alone = await middle('sheet: one cell written, not shared', 15, () => session.apply(enterText(session.doc, sheet, [{ row: ++row, column: 1, raw: String(row) }])!));
  { // What Undo holds for changes of very many cells: the limit counts cells (sheetSession.ts).
    const own: any = new SheetSession(structuredClone(doc)), changes = (add: number) => Array.from({ length: 60_000 }, (_, n) => ({ row: Math.floor(n / 6), column: 1 + n % 6, raw: String(n + add) })); own.apply(enterText(own.doc, sheet, changes(0))!); const write = async (n: number) => { own.apply(enterText(own.doc, sheet, changes(n))!); await own.engine.settled?.(); await new Promise(done => setTimeout(done, 20)); }; await write(0); const from = held();
    for (let n = 1; n <= 4; n++) await write(n); const bytes = (held() - from) / 240_000; times.push(['sheet: Undo holds for one changed cell (bytes)', bytes]);
    for (let n = 5; n <= 14; n++) await write(n); const most = (held() - from) / 1024 / 1024; times.push(['sheet: Undo holds after 15 changes of 60,000 cells (MB)', most]); assert.ok(most < 90, `${most} MB`); assert.ok(own.undo()); own.dispose({ checkpoint: false });
  }
  const saved = await timed('sheet: begin to share', () => SharedSheet.begin(doc), value => kb(JSON.stringify(value).length));
  const people = [0, 1].map(() => { const own: any = new SheetSession(structuredClone(doc)), shared = new SharedSheet('big', none, { before: () => own.othersCome(), changed: done => own.othersCame(done) }); return { own, shared }; });
  await timed('sheet: another window opens the shared sheet', () => { for (const { own, shared } of people) { shared.copy.begins(structuredClone({ t: 0, have: {}, saved }) as any); own.share(shared); } });
  const [ann, ben] = people; row = 100;
  const typing = await middle('sheet: one cell written, shared', 15, () => ann.own.apply(enterText(ann.own.doc, sheet, [{ row: ++row, column: 1, raw: String(row) }])!));
  let after = 1, sent = 0; const arriving = await middle('sheet: a change of another person arrives', 15, () => { sent = pass({ copy: { log: { stepsOf: (me: string, from: number) => ann.shared.copy.log.stepsOf(me, from).slice(0, 1), me: ann.shared.copy.log.me } } }, ben.shared, after++); }); times.push(['sheet: letters sent for one cell', sent]);
  assert.equal(ben.own.doc.sheets[0].cells.B102.v, 101); assert.ok(sent < 2_000, 'one cell does not send the sheet');
  assert.ok(alone < 120 && typing < 200 && arriving < 200, `a cell is written at once: ${alone} ${typing} ${arriving}`);
  for (const { own, shared } of people) { await shared.copy.close().catch(() => undefined); own.dispose({ checkpoint: false }); } session.dispose({ checkpoint: false });
}
{ // 2,000 paragraphs of 60 words.
  const words = (n: number) => Array.from({ length: 60 }, (_, at) => `word${(n * 7 + at) % 900}`).join(' '), made = emptyStudioDocument('paper', 'Harbour') as Paper;
  made.blocks = Array.from({ length: 2_000 }, (_, n) => ({ id: `b${n}`, kind: 'paragraph', runs: [{ text: words(n) }] })) as Paper['blocks'];
  const file = (await timed('document: write a new file', () => saveDocxFile(made), result => kb(result.bytes.length))).bytes;
  const doc = await timed('document: open the file', () => openOriginal(file, 'big.docx', 'document', 'big')) as Paper, ids = originalIds('document', doc);
  const type = (paper: Paper, at: number, more: string) => { const block = paper.blocks[at] as { id: string; runs: Array<{ text: string }> }; return updateBlockRuns(paper, block.id, [{ text: `${block.runs[0].text}${more}` }]); };
  const edited = type(doc, 900, ' Mine.').after, other = type(doc, 1_500, ' Theirs.').after;
  await timed('document: save one paragraph into the file', () => patchOriginal(Buffer.from(file), 'big.docx', 'document', structuredClone(edited), { ids }), result => kb(result.bytes.length));
  await timed('document: join with a changed file', () => joinOriginal('document', doc, edited, other));
  const session: any = new DocSession(structuredClone(doc)), alone = await middle('document: one letter, not shared', 25, n => session.apply(type(session.doc, 1_000, 'abcdefghijklmnopqrstuvwxyz'[n])));
  { // What the steps of Undo hold in memory. `copied` is how each step was kept before 22 Dec 2026.
    const holds = (copied: boolean) => { const own: any = new DocSession(structuredClone(doc)), from = held(); for (let n = 0; n < 120; n++) { const patch = type(own.doc, n * 9, ' More.'); own.apply(copied ? { label: patch.label, before: structuredClone(patch.before), after: structuredClone(patch.after) } : patch); } const mb = (held() - from) / 1024 / 1024; assert.ok(own.undo()); own.dispose(); return mb; };
    const now = holds(false), before = holds(true); times.push(['document: 120 steps of Undo hold (MB)', now, `${Math.round(before)} MB when each step keeps the whole document`]); assert.ok(now < 20, `${now} MB`);
  }
  const saved = await timed('document: begin to share', () => SharedPaper.begin('document', doc), value => kb(JSON.stringify(value).length));
  const people = [0, 1].map(() => { const own: any = new DocSession(structuredClone(doc)), shared = new SharedPaper<any>('document', 'big', none, () => own.doc, { show: next => { own.show(next); } }); return { own, shared }; });
  await timed('document: another window opens the shared document', () => { for (const { own, shared } of people) { shared.copy.begins(structuredClone({ t: 0, have: {}, saved }) as any); own.share(shared); } });
  const [ann, ben] = people, typing = await middle('document: one letter, shared', 25, n => ann.own.apply(type(ann.own.doc, 1_000, 'abcdefghijklmnopqrstuvwxyz'[n])));
  let after = 1, sent = 0; const arriving = await middle('document: a letter of another person arrives', 15, () => { sent = pass({ copy: { log: { stepsOf: (me: string, from: number) => ann.shared.copy.log.stepsOf(me, from).slice(0, 1), me: ann.shared.copy.log.me } } }, ben.shared, after++); }); times.push(['document: letters sent for one letter', sent]);
  assert.ok(sent < 1_000, 'one letter does not send the document');
  assert.ok(alone < 60 && typing < 150 && arriving < 150, `a letter is written at once: ${alone} ${typing} ${arriving}`);
  for (const { own, shared } of people) { await shared.copy.close().catch(() => undefined); own.dispose(); } session.dispose();
}
const report = times.map(([what, ms, note]) => `${what.padEnd(56)}${ms.toFixed(1).padStart(9)}${note ? `   ${note}` : ''}`).join('\n');
if (process.env.STUDIO_MEASURE) fs.writeFileSync(process.env.STUDIO_MEASURE, `${report}\n`);
console.log(report);
process.exit(0);
