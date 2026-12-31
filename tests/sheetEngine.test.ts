import assert from 'node:assert/strict';

// The Sheet engine host and its worker (F-407 C1c), run in this process with a stand-in for the worker thread. Checks:
// a load computes every formula and spill; an edit sends only what changed and the readers update; a style alone asks
// nothing; undo puts results back; a blocked spill reports #SPILL! and the old spilled cells go; a sheet change reloads;
// replies to an older load are ignored; requests answer in order. Expected values are worked out by hand.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope: Scope = { onmessage: null, postMessage: () => undefined };
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const ops = await import('../src/platform/sheets/shared/sheetOps');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};

/** A worker stand-in: messages are copied (as a real thread copies them) and answered on a later turn. */
let posted = 0;
let hold: Array<() => void> | null = null;
const fakeWorker = () => {
  const worker = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onerror: null as unknown,
    postMessage(data: unknown) {
      posted++;
      const run = () => scope.onmessage!({ data: structuredClone(data) });
      if (hold) hold.push(run); else setTimeout(run, 0);
    },
    terminate() {},
  };
  scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
  return worker as unknown as Worker;
};

const doc = emptySheetDocument('engine-test', 'Engine test');
const id = doc.sheets[0].id;
const enter = (entries: Array<[number, number, string]>) => {
  const patch = ops.enterText(doc, id, entries.map(([row, column, raw]) => ({ row, column, raw })))!;
  ops.applyPatch(doc, patch);
  return patch;
};
enter([[0, 0, '2'], [1, 0, '=A1*3'], [0, 1, '=SEQUENCE(3)'], [5, 5, '=NOSUCHFUNCTION(1)']]);

const engine = new SheetEngine(fakeWorker);
let notified = 0;
engine.subscribe(() => { notified++; });
const value = (row: number, column: number) => engine.result(id, row, column)?.v;

await engine.load(doc);
same([value(1, 0), value(0, 1), value(1, 1), value(2, 1), engine.result(id, 1, 1)?.from, engine.result(id, 0, 1)?.spill], [6, 1, 2, 3, [0, 1], [2, 1]], 'a load computes formulas and spills');
same(engine.state.phase, 'ready', 'ready after the load');
same(engine.state.missing.map(([name]) => name), ['NOSUCHFUNCTION'], 'functions not yet built are listed');
same(value(0, 0), undefined, 'a typed value has no result: the document holds it');

let patch = enter([[0, 0, '5']]);
await engine.applyPatch(doc, patch);
same(value(1, 0), 15, 'an edit updates its readers');

const before = posted;
patch = ops.styleAreas(doc, id, [{ top: 0, left: 0, bottom: 1, right: 0 }], style => ({ ...style, font: { ...style.font, bold: true } }), 'Bold')!;
ops.applyPatch(doc, patch);
await engine.applyPatch(doc, patch);
same(posted, before, 'a style alone asks the engine nothing');

patch = enter([[0, 0, '7']]);
await engine.applyPatch(doc, patch);
same(value(1, 0), 21, 'second edit');
ops.applyPatch(doc, patch, true);
await engine.applyPatch(doc, patch, true);
same(value(1, 0), 15, 'undo puts the reader back');

patch = enter([[2, 1, 'x']]);
await engine.applyPatch(doc, patch);
same([(value(0, 1) as { e?: string })?.e, value(1, 1), value(2, 1)], ['#SPILL!', undefined, undefined], 'a blocked spill reports #SPILL! and its old cells go');
ops.applyPatch(doc, patch, true);
await engine.applyPatch(doc, patch, true);
same([value(0, 1), value(1, 1), value(2, 1)], [1, 2, 3], 'clearing the block spills again');

const added = ops.addSheet(doc, 's2');
ops.applyPatch(doc, added);
patch = ops.enterText(doc, 's2', [{ row: 0, column: 0, raw: '=Sheet1!A2+1' }])!;
ops.applyPatch(doc, patch);
await engine.applyPatch(doc, added);
await engine.applyPatch(doc, patch);
same(engine.result('s2', 0, 0)?.v, 16, 'a new sheet reloads and reads across sheets');

// Two loads in flight: the reply to the first must not replace the second's results.
hold = [];
enter([[0, 0, '1']]);
const first = engine.load(structuredClone(doc));
enter([[0, 0, '100']]);
const second = engine.load(doc);
const queued = hold;
hold = null;
queued[0]();
await first;
same(value(1, 0), 15, 'the reply to an older load is ignored');
queued[1]();
await second;
same(value(1, 0), 300, 'the latest load counts');

// Edits answer in order: the last typed value wins.
const edits = [enter([[0, 0, '8']]), enter([[0, 0, '9']])];
await Promise.all(edits.map(item => engine.applyPatch(doc, item)));
same([value(1, 0), engine.state.phase], [27, 'ready'], 'edits apply in order');
same(notified > 0, true, 'listeners hear each change');

engine.dispose();
assert.deepEqual(failures, [], `${failures.length} sheet engine checks failed:\n${failures.join('\n')}`);
console.log('sheet engine: load, edits, style skip, undo, spills, sheets, stale loads and order pass');
