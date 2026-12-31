import assert from 'node:assert/strict';

// Where a Sheet is kept (F-407 C1c): a checkpoint sends the body as a gzip original and a small record; the same content
// sends nothing; the record names its originals; read-back checks the checksum and refuses a changed body; drafts stay
// within their bound without ever dropping changes Memory does not have; the workbook record reads as text.
const storage = await import('../src/platform/sheets/client/sheetStorage');
const { emptySheetDocument } = await import('../src/platform/sheets/shared/sheetDocument');
const { appRecordText } = await import('../src/platform/memory/server/sources/appRecordText');
const { appMemoryRecordType, APP_MEMORY_RECORD_TYPES } = await import('../src/shared/memoryRecordContracts');

const failures: string[] = [];
const same = (actual: unknown, expected: unknown, message: string) => {
  try { assert.deepEqual(actual, expected); } catch { failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`); }
};

const doc = emptySheetDocument('wb-1', 'Port calls');
doc.sheets[0].cells = { A1: { v: 'Port' }, B1: { v: 'Calls' }, C1: { v: 'Share' }, A2: { v: 'DEHAM' }, B2: { v: 12 }, C2: { f: 'B2/B4' }, A4: { v: 'Total' }, B4: { f: 'SUM(B2:B3)' } };
doc.source = { format: 'xlsx', name: 'calls.xlsx', sha256: 'a'.repeat(64), originalId: 'orig-file' };

// ---------- the summary research reads ----------
same(storage.sheetSummary(doc), [{ name: 'Sheet1', rows: 4, columns: 3, headers: ['Port', 'Calls', 'Share'], formulas: 2 }], 'summary: size, first row, formulas');
{
  // Notes are counted (their text stays in the body), and research reads the count.
  const noted = structuredClone(doc);
  noted.sheets[0].cells.B2 = { v: 12, note: { text: 'From the port authority report.' } };
  noted.sheets[0].cells.D6 = { note: { text: 'Only a note' } };
  const summary = storage.sheetSummary(noted);
  same(summary, [{ name: 'Sheet1', rows: 6, columns: 4, headers: ['Port', 'Calls', 'Share'], formulas: 2, notes: 2 }], 'summary: notes counted');
  same(appRecordText('workbook', { content: { data: { title: 'Noted', sheets: summary } } }), 'Workbook: Noted. Sheets: Sheet1 — 6 rows by 4 columns, 2 formulas, 2 notes on cells — first row: Port, Calls, Share.', 'research reads how many notes a workbook has, not their text');
}

// ---------- checkpoints ----------
const originals = new Map<string, Uint8Array>();
const writes: Array<{ packet: { id: string; metadata: Record<string, unknown>; text: string; policy: {allowedApplications:string[]} } }> = [];
let confirmAnswer = true;
const deps = {
  write: async (plan: unknown) => { writes.push(plan as never); return { status: 'stored-pending' }; },
  retainOriginal: async (file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const id = `orig-${originals.size + 1}`;
    originals.set(id, bytes);
    return { id, name: file.name, mimeType: file.type, bytes: bytes.length, sha256: 'x'.repeat(64), createdAt: '2026-12-08T00:00:00.000Z' };
  },
  confirm: async () => confirmAnswer,
};
const first = await storage.commitSheet(doc, {}, deps, undefined, 1_000);
same([first.status, first.originalId, writes.length], ['confirmed', 'orig-1', 1], 'a first checkpoint sends the body and the record');
const packet = writes[0].packet;
same(packet.policy.allowedApplications,['files','report-studio'],'first save names both the workbook editor and library');
same([packet.id, packet.metadata.recordType, packet.metadata.originalId, packet.metadata.originalIds], [storage.sheetMemorySourceId('wb-1'), 'workbook', 'orig-1', ['orig-1', 'orig-file']], 'the record is a workbook that names its body and its file');
const reference = JSON.parse(packet.text).content.data;
same([reference.body.sha256, reference.body.encoding, reference.title, reference.source.name], [first.sha256, 'gzip+json', 'Port calls', 'calls.xlsx'], 'the reference');
same(packet.text.includes('DEHAM'), false, 'the cells are not in the record: they are in the body');
const again = await storage.commitSheet(doc, { sha256: first.sha256 }, deps, undefined, 2_000);
same([again.status, writes.length, originals.size], ['unchanged', 1, 1], 'the same content sends nothing');
doc.sheets[0].cells.B3 = { v: 30 };
confirmAnswer = false;
const second = await storage.commitSheet(doc, { sha256: first.sha256 }, deps, undefined, 3_000);
same([second.status, writes.length, second.sha256 !== first.sha256], ['queued', 2, true], 'changed content sends a new revision; unconfirmed says queued');

// ---------- read-back ----------
const ref = { recordId: 'r1', sourceId: storage.sheetMemorySourceId('wb-1'), namespace: 'ns', title: 'Port calls' };
let served = JSON.parse(writes[1].packet.text);
const readDeps = {
  list: async () => [ref],
  find: async (sourceId: string) => (sourceId === ref.sourceId ? ref : null),
  receive: async <T>(_ref: typeof ref, decode: (payload: unknown) => T | null) => {
    const value = decode(served);
    return value === null ? { status: 'unsupported' as const, contract: 'unified-memory-receive/v1' as const, ref, message: 'unsupported' } : { status: 'received' as const, contract: 'unified-memory-receive/v1' as const, ref, value };
  },
  original: async (id: string) => { const bytes = originals.get(id); if (!bytes) throw new Error('missing'); return bytes.slice().buffer; },
};
const read = await storage.readRetainedSheet({ docId: 'wb-1' }, readDeps);
same([read.doc.sheets[0].cells.B3?.v, read.doc.sheets[0].cells.B4?.f, read.sha256], [30, 'SUM(B2:B3)', second.sha256], 'read-back gives the latest checkpoint');
served = JSON.parse(JSON.stringify(served));
served.content.data.body.sha256 = 'b'.repeat(64);
await storage.readRetainedSheet({ docId: 'wb-1' }, readDeps).then(() => failures.push('a body that does not match its checksum opened'), (error: Error) => same(/does not match/.test(error.message), true, 'a changed body is refused'));
await storage.readRetainedSheet({ docId: 'other' }, readDeps).then(() => failures.push('a missing sheet opened'), (error: Error) => same(/not in Memory/.test(error.message), true, 'a sheet not in Memory says so'));
same(storage.decodeSheetReference({ content: { data: { schema: 'gods-eye.report-studio.v1', id: 'x' } } }), null, 'a report is not read as a sheet');
same(await storage.gunzipText(await (await storage.gzipText('å ✓ text')).arrayBuffer()), 'å ✓ text', 'gzip round trip keeps text');

// ---------- drafts ----------
const drafts = new Map<string, { draft: unknown; entry: { id: string; updatedAt: number; draftSha256: string; committedSha256?: string } }>();
const store = {
  put: async (draft: { id: string }, entry: never) => { drafts.set(draft.id, { draft, entry }); },
  get: async (id: string) => drafts.get(id)?.draft as never,
  entry: async (id: string) => drafts.get(id)?.entry as never,
  setEntry: async (entry: { id: string }) => { const item = drafts.get(entry.id); if (item) item.entry = entry as never; },
  list: async () => [...drafts.values()].map(item => item.entry) as never,
  remove: async (id: string) => { drafts.delete(id); },
};
for (let i = 0; i < storage.SHEET_DRAFT_LIMIT; i++) drafts.set(`old-${i}`, { draft: {}, entry: { id: `old-${i}`, updatedAt: i, draftSha256: 's', ...(i < 3 ? { committedSha256: 's' } : {}) } });
const body = await storage.sheetBody(doc);
let kept = await storage.keepDraft(store as never, doc, body, 10_000);
same([drafts.size, drafts.has('old-0'), drafts.has('old-1'), kept.overBound], [storage.SHEET_DRAFT_LIMIT, false, true, 0], 'over the bound, the oldest draft Memory has goes');
for (let i = 1; i < 3; i++) drafts.delete(`old-${i}`);
drafts.set('x1', { draft: {}, entry: { id: 'x1', updatedAt: 1, draftSha256: 'u' } });
drafts.set('x2', { draft: {}, entry: { id: 'x2', updatedAt: 2, draftSha256: 'u' } });
drafts.set('x3', { draft: {}, entry: { id: 'x3', updatedAt: 3, draftSha256: 'u' } });
kept = await storage.keepDraft(store as never, doc, body, 11_000);
same([drafts.has('x1'), kept.overBound], [true, 1], 'a draft with changes Memory does not have is never removed; the excess is reported');

// ---------- a returning file's origin ----------
drafts.set('wb-device', { draft: {}, entry: { id: 'wb-device', title: 'On this device', updatedAt: 1, draftSha256: 'u' } as never });
same(await storage.findSheetOrigin('wb-device', store as never, readDeps), { id: 'wb-device', title: 'On this device' }, 'a returning file names the sheet on this device');
same(await storage.findSheetOrigin('wb-1', null, readDeps), { id: 'wb-1', title: 'Port calls' }, 'or the sheet Memory has');
same(await storage.findSheetOrigin('gone', store as never, readDeps), null, 'no origin when neither has the sheet');
same(await storage.findSheetOrigin('wb-1', null, { find: async () => { throw new Error('Memory offline'); } }), null, 'Memory not answering is no origin, not a failure to open the file');

// ---------- the record type and its text ----------
same([appMemoryRecordType('workbook'), APP_MEMORY_RECORD_TYPES.workbook.kind], ['workbook', 'dataset'], 'workbook is a known record type of dataset kind');
same(appRecordText('workbook', { content: { data: reference } }), 'Workbook: Port calls. Sheets: Sheet1 — 4 rows by 3 columns, 2 formulas — first row: Port, Calls, Share. Opened from the file calls.xlsx.', 'research reads the workbook record');

// Checkpoint rows and policy follow the serialized body if a graph is
// removed or added while a checksum or upload is pending.
{
  const {graphWorksheetPatch}=await import('../src/platform/sheets/shared/sheetGraphReference');
  const {applyPatch}=await import('../src/platform/sheets/shared/sheetOps');
  const book=emptySheetDocument('wb-1','Before');
  const change=graphWorksheetPatch(book,{version:1,kind:'sheet',elementId:'protected',
    documentId:book.id,sealed:'opaque'.repeat(10)});
  applyPatch(book,change);
  const uploading=storage.commitSheet(book,{},deps);
  applyPatch(book,change,true);book.title='After';
  const committed=await uploading;
  assert.equal(committed.queuedOnDevice,true);
  const kept=writes.at(-1)!.packet;
  served=JSON.parse(kept.text);
  assert.equal(served.content.data.title,'Before');
  assert.equal(served.content.data.sheets.length,2);
  assert.equal(served.content.data.graphProtected,true);
  assert.equal((kept as unknown as {policy:{modelProcessing:string}}).policy.modelProcessing,'prohibited');
  assert.equal((await storage.readRetainedSheet({docId:book.id},readDeps)).doc.sheets.length,2);
  served.content.data.id='other';
  await assert.rejects(storage.readRetainedSheet({docId:book.id},readDeps),/protected worksheet/);
  served.content.data.id=book.id;
  delete served.content.data.graphProtected;
  await assert.rejects(storage.readRetainedSheet({docId:book.id},readDeps),/protected worksheet/);
  const ordinary=storage.commitSheet(book,{},deps);
  applyPatch(book,change);
  await ordinary;
  assert.equal(JSON.parse(writes.at(-1)!.packet.text).content.data.graphProtected,undefined);
  await assert.rejects(storage.commitSheet(book,{},{...deps,write:async()=>({status:'superseded'})}),/not queued/);
  assert.equal((await storage.commitSheet(book,{},{...deps,write:async()=>({status:'session-pending'})})).queuedOnDevice,undefined);
}
assert.deepEqual(failures, [], `${failures.length} sheet storage checks failed:\n${failures.join('\n')}`);
console.log('sheet storage: summary, checkpoints, unchanged skip, links, read-back checks, drafts bound and record text pass');
