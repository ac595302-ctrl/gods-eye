import assert from 'node:assert/strict';

// The device draft (F-407): every change is kept on this device between Memory checkpoints. The draft is written a
// moment after the last change, and no more than three seconds after the first one, so a steady run of changes is kept
// too. As the page goes away (a reload, the window closing) changes not yet written go to the leaving stash at once,
// because a browser stops an IndexedDB write as the page unloads. Found by the sheet-tab browser test: a quick run of
// tab changes followed by a reload had kept nothing.
type Scope = { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (data: unknown) => void };
const scope = globalThis as unknown as Scope;
scope.onmessage = null; scope.postMessage = () => undefined;
(globalThis as unknown as { self: Scope }).self = scope;
await import('../src/platform/sheets/client/sheetEngine.worker');
const { SheetEngine } = await import('../src/platform/sheets/client/sheetEngine');
const { SheetSession } = await import('../src/platform/sheets/client/sheetSession');
const { openStoredSheet, stashOnLeave, SHEET_LEAVE_LIMIT } = await import('../src/platform/sheets/client/sheetStorage');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { setTitle } = await import('../src/platform/sheets/shared/sheetOps');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: unknown }) => void) | null, onerror: null, postMessage(data: unknown) { setTimeout(() => scope.onmessage!({ data: structuredClone(data) }), 0); }, terminate() {} };
  scope.postMessage = reply => setTimeout(() => worker.onmessage!({ data: structuredClone(reply) }), 0);
  return worker as unknown as Worker;
};
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Put = { at: number; sha256: string; title: string; entry: { draftSha256: string; committedSha256?: string; committedAt?: number } };
const store = () => {
  const puts: Put[] = [];
  const items = new Map<string, { draft: unknown; entry: unknown }>();
  return {
    puts,
    put: async (draft: { id: string; sha256: string; doc: { title: string } }, entry: Put['entry']) => {
      puts.push({ at: Date.now(), sha256: draft.sha256, title: draft.doc.title, entry: { ...entry } });
      items.set(draft.id, { draft: structuredClone(draft), entry: structuredClone(entry) });
    },
    get: async (id: string) => items.get(id)?.draft as never,
    entry: async (id: string) => items.get(id)?.entry as never,
    setEntry: async () => undefined,
    list: async () => [...items.values()].map(item => item.entry) as never,
    remove: async (id: string) => { items.delete(id); },
  };
};

// ---------- a steady run of changes is kept within three seconds ----------
{
  const drafts = store();
  const doc = emptySheetDocument('steady', 'Steady');
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: drafts as never });
  const start = Date.now();
  for (let step = 0; step < 14; step++) { session.apply(setTitle(doc, `Steady ${step}`)); await wait(300); }
  const first = drafts.puts[0];
  same(Boolean(first) && first.at - start <= 3300, true, `a change every 0.3 s still writes the draft within about 3 s (first write after ${first ? first.at - start : 'never'} ms)`);
  same(Boolean(first) && first.sha256.length === 64, true, 'a draft written on time has its checksum');
  await wait(1000);
  same(drafts.puts.at(-1)?.title, 'Steady 13', 'a moment after the last change the draft has it');
  session.dispose({ checkpoint: false });
}

// ---------- leaving the page: the last changes go to the leaving stash at once ----------
const leaveStore = () => {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); },
    removeItem: (key: string) => { items.delete(key); },
    key: (index: number) => [...items.keys()][index] ?? null,
    get length() { return items.size; },
  };
};
{
  const drafts = store();
  const leave = leaveStore();
  const doc = emptySheetDocument('leave', 'Leave');
  const session = new SheetSession(doc, { engine: new SheetEngine(fakeWorker), drafts: drafts as never, leave, committedSha256: 'c'.repeat(64), committedAt: 1234 });
  session.keepDraftOnLeave();
  same([drafts.puts.length, leave.items.size], [0, 0], 'with nothing changed, leaving writes nothing');
  same(session.save.phase, 'saved', 'a sheet that Memory holds says so');
  session.apply(setTitle(doc, 'Leave 1'));
  same(session.save.phase, 'draft', 'from the first change on it no longer says that Memory holds it');
  session.keepDraftOnLeave();
  same([drafts.puts.length, [...leave.items.keys()]], [0, ['ge.sheet-leave.v1.leave']], 'the last changes are written to the stash at once (a browser may stop an IndexedDB write as the page unloads)');
  await wait(1200);
  same(drafts.puts.length, 0, 'the write that was due is not made twice');
  const opened = await openStoredSheet('leave', drafts as never, undefined, undefined, leave);
  same([opened.from, opened.unsavedAtStart, opened.doc.title, opened.committedSha256], ['draft', true, 'Leave 1', undefined],
    'with no draft yet, the sheet opens from the stash as changes Memory may not have');
  session.dispose({ checkpoint: false });

  // Opened again from the stash: its first draft replaces the stash.
  const again = new SheetSession(opened.doc, { engine: new SheetEngine(fakeWorker), drafts: drafts as never, leave, unsavedAtStart: true });
  await wait(1200);
  same([drafts.puts.at(-1)?.title, leave.items.size], ['Leave 1', 0], 'the draft written after opening removes the stash');
  const reopened = await openStoredSheet('leave', drafts as never, undefined, undefined, leave);
  same([reopened.doc.title, reopened.unsavedAtStart], ['Leave 1', true], 'then the sheet opens from its draft');

  // A stash older than the draft is not used.
  again.apply(setTitle(again.doc, 'Leave 2'));
  again.keepDraftOnLeave();
  const stashed = JSON.parse(leave.items.get('ge.sheet-leave.v1.leave')!);
  leave.items.set('ge.sheet-leave.v1.leave', JSON.stringify({ ...stashed, savedAt: 1, doc: { ...stashed.doc, title: 'Old stash' } }));
  same((await openStoredSheet('leave', drafts as never, undefined, undefined, leave)).doc.title, 'Leave 1', 'a stash older than the draft is not used');
  leave.items.set('ge.sheet-leave.v1.leave', '{damaged');
  same((await openStoredSheet('leave', drafts as never, undefined, undefined, leave)).doc.title, 'Leave 1', 'a damaged stash is not used');
  again.dispose({ checkpoint: false });
}

// An older asynchronous draft must never replace a newer draft with the
// latest live document and an older checksum.
{
  const drafts=store(),doc=emptySheetDocument('ordering','Before');
  const session=new SheetSession(doc,{engine:new SheetEngine(fakeWorker),drafts:drafts as never});
  const entry=drafts.entry;
  let release!:()=>void,started!:()=>void;
  const pause=new Promise<void>(resolve=>{release=resolve;});
  const waiting=new Promise<void>(resolve=>{started=resolve;});
  let hold=true;
  drafts.entry=async id=>{
    if(hold){hold=false;started();await pause;}
    return entry(id);
  };
  session.apply(setTitle(doc,'First'));
  const older=session.keepDraftNow();
  await waiting;
  session.apply(setTitle(doc,'Second'));
  await session.keepDraftNow();
  release();await older;
  const {sheetBody}=await import('../src/platform/sheets/client/sheetStorage');
  assert.equal(drafts.puts.length,1);
  assert.equal(drafts.puts[0].sha256,(await sheetBody(doc)).sha256);
  assert.equal(session.hasDurableDraft,true);
  session.dispose({checkpoint:false});
}

// ---------- the stash's bounds ----------
{
  const leave = leaveStore();
  for (let index = 0; index < 5; index++) stashOnLeave(emptySheetDocument(`book-${index}`, `Book ${index}`), leave, 100 + index);
  same([...leave.items.keys()].sort(), ['ge.sheet-leave.v1.book-1', 'ge.sheet-leave.v1.book-2', 'ge.sheet-leave.v1.book-3', 'ge.sheet-leave.v1.book-4'], 'at most four sheets: the oldest stash goes');
  const big = emptySheetDocument('big', 'Big');
  big.sheets[0].cells.A1 = { v: 'x'.repeat(SHEET_LEAVE_LIMIT) };
  same([stashOnLeave(big, leave), leave.items.has('ge.sheet-leave.v1.big')], [false, false], 'a sheet larger than the bound is not stashed');
  const full = { ...leaveStore(), setItem: () => { throw new Error('quota'); } };
  same(stashOnLeave(emptySheetDocument('q', 'Q'), full), false, 'a full store says so and fails nothing');

  // Too large for the stash: the IndexedDB write is still tried, without a checksum.
  const drafts = store();
  const session = new SheetSession(big, { engine: new SheetEngine(fakeWorker), drafts: drafts as never, leave, committedSha256: 'c'.repeat(64), committedAt: 1234 });
  session.apply(setTitle(big, 'Big 1'));
  session.keepDraftOnLeave();
  same(drafts.puts.map(put => [put.title, put.sha256, put.entry.committedSha256, put.entry.committedAt]), [['Big 1', '', 'c'.repeat(64), 1234]], 'a large sheet gets an IndexedDB write at once, keeping the Memory checksum in its entry');
  // A write that started as the window hid (a checkpoint) but did not finish does not count as kept.
  session.apply(setTitle(big, 'Big 2'));
  void session.keepDraftNow();
  session.keepDraftOnLeave();
  same(drafts.puts.at(-1)?.title, 'Big 2', 'an unfinished write does not count as kept');
  session.dispose({ checkpoint: false });
}

// The arrival must never undo a newer edit or forget a durable outbox entry.
{
  const {graphWorksheetPatch}=await import('../src/platform/sheets/shared/sheetGraphReference');
  const fixture=(id:string)=>{
    const doc=emptySheetDocument(id,'Initial');
    const session=new SheetSession(doc,{engine:new SheetEngine(fakeWorker),drafts:null,leave:null});
    const patch=graphWorksheetPatch(doc,{version:1,kind:'sheet',elementId:'graph',documentId:id,sealed:'opaque'.repeat(10)});
    return {session,patch,doc};
  };
  for(const durable of [true,false]){
    const {session,patch,doc}=fixture('queued-'+durable);
    session.checkpoint=async()=>({status:'queued',at:1,sha256:'a'.repeat(64),...(durable?{queuedOnDevice:true as const}:{})});
    assert.equal(await session.acceptGraphWorksheet(patch),durable?'retained':'session-only');
    assert.equal(doc.sheets.length,2);
    session.dispose({checkpoint:false});
  }
  const {session,patch,doc}=fixture('newer');
  let finish!:()=>void;
  session.checkpoint=()=>new Promise(resolve=>{finish=()=>resolve(null);});
  const job=session.acceptGraphWorksheet(patch);
  session.apply(setTitle(doc,'New title'));finish();
  await assert.rejects(job,/workbook changed/);
  assert.equal(doc.title,'New title');
  assert.equal(doc.sheets.length,2);
  session.dispose({checkpoint:false});
  const clean=fixture('failed');
  clean.session.checkpoint=async()=>null;
  await assert.rejects(clean.session.acceptGraphWorksheet(clean.patch),/could not be saved/);
  assert.equal(clean.doc.sheets.length,1);
  assert.equal(clean.session.canRedo,false);
  clean.session.dispose({checkpoint:false});
}

if (failures.length) {
  console.error(`${failures.length} sheet draft check(s) failed:\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('sheet drafts: a steady run of changes is kept; leaving the page keeps the last changes');
