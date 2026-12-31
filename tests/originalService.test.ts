import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Saving a document into the file it came from (21 Dec 2026): the file is only written when nobody else changed it, the
// swap leaves the old file whole when it fails, the last version comes back with Undo, and what is kept is bounded.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ge-originals-'));
process.env.GODS_EYE_DATA_DIR = path.join(home, 'data');
const { OriginalService } = await import('../src/platform/studio/originals/server/originalService');
const { OriginalStore } = await import('../src/platform/studio/originals/server/originalStore');
const { filePlace } = await import('../src/platform/studio/originals/server/filePlace');
const { openOriginal, patchOriginal } = await import('../src/platform/studio/originals/server/patchOriginal');
const { originalIds } = await import('../src/platform/studio/originals/shared/originalKinds');
const { runSheetFileWorker } = await import('../src/platform/sheets/server/sheetFileWorker');
const { saveDocxFile } = await import('../src/platform/documents/server/docFiles');
const { emptyStudioDocument } = await import('../src/platform/documents/shared/docModel');
const { emptyDeckDocument } = await import('../src/platform/decks/shared/deckModel');
const { savePptxFile } = await import('../src/platform/decks/server/deckFiles');
const { withPartChanges } = await import('../src/platform/studio/originals/server/originalPackage');
const { lossKey } = await import('../src/platform/studio/originals/shared/originalContract');
type Doc = ReturnType<typeof emptyStudioDocument>;
type Run = ConstructorParameters<typeof OriginalService>[2];

const files = path.join(home, 'My files'); fs.mkdirSync(files, { recursive: true });
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex'), json = (doc: unknown) => Buffer.from(JSON.stringify(doc));
/** The worker's jobs in this thread, so each case is quick; the real worker is used once below. */
const run: Run = async job => {
  const bytes = Buffer.from(job.bytes);
  if (job.operation === 'open-original') { const doc = openOriginal(bytes, job.name, job.kind, job.id, job.ids); return { body: new Uint8Array(json({ doc, ids: originalIds(job.kind, doc) })) }; }
  if (job.operation !== 'patch-original') throw new Error('not used');
  const { bytes: file, ...patched } = await patchOriginal(Buffer.from(job.original), job.name, job.kind, JSON.parse(bytes.toString()), { ids: job.ids });
  return { body: new Uint8Array(file), patched: { ...patched, sha256: sha(file) } };
};
const place = filePlace as never;
let clock = 1_000;
const make = (folder: string, limits?: ConstructorParameters<typeof OriginalStore>[1], runner = run) => new OriginalService(new OriginalStore(path.join(home, folder), limits), { file: place }, runner, () => ++clock);
const source = emptyStudioDocument('src', 'Harbour');
source.blocks = [{ id: 'a', kind: 'heading', level: 1, runs: [{ text: 'Harbour' }] }, { id: 'b', kind: 'paragraph', runs: [{ text: 'The north quay opened in May.' }] }, { id: 'c', kind: 'paragraph', runs: [{ text: 'Depth is nine metres.' }] }];
const original = (await saveDocxFile(source)).bytes;
async function open(service: InstanceType<typeof OriginalService>, name: string, id = 'doc-1') {
  const file = path.join(files, name); fs.writeFileSync(file, original);
  const doc = openOriginal(original, name, 'document', id) as Doc;
  const view = await service.link(id, { kind: 'document', name, ids: originalIds('document', doc), sha256: sha(original), path: file });
  return { file, doc, view };
}
const text = (file: string) => (openOriginal(fs.readFileSync(file), 'x.docx', 'document', 'x') as Doc).blocks.map(block => ('runs' in block ? block.runs.map(part => part.text).join('') : block.kind)).join(' | ');
const say = (doc: Doc, at: number, value: string) => { (doc.blocks[at] as { runs: Array<{ text: string }> }).runs = [{ text: value }]; };

{ // Save, again, undo; the file keeps its rights; nothing is left beside it.
  const service = make('one'), { file, doc, view } = await open(service, 'Harbour report.docx');
  assert.deepEqual([view.name, view.folder, view.canUndo], ['Harbour report.docx', 'My files', false]);
  fs.chmodSync(file, 0o640);
  assert.deepEqual((await service.save('doc-1', json(doc))), { state: 'saved', view: { provider: 'file', name: 'Harbour report.docx', version: sha(original), folder: 'My files', savedAt: clock, canUndo: false }, unchanged: true });
  assert.equal(sha(fs.readFileSync(file)), sha(original), 'an unchanged document does not touch the file');
  say(doc, 1, 'The north quay opened in June.');
  const first = await service.save('doc-1', json(doc)); assert.ok(first.state === 'saved' && !first.unchanged && first.view.canUndo);
  assert.equal(text(file), 'Harbour | The north quay opened in June. | Depth is nine metres.'); assert.equal(fs.statSync(file).mode & 0o777, 0o640);
  say(doc, 2, 'Depth is ten metres.'); await service.save('doc-1', json(doc));
  assert.equal((await service.undo('doc-1')).state, 'saved'); assert.equal(text(file), 'Harbour | The north quay opened in June. | Depth is nine metres.');
  await service.undo('doc-1'); assert.equal(sha(fs.readFileSync(file)), sha(original), 'the first version is back byte for byte');
  await assert.rejects(service.undo('doc-1'), /no earlier version/);
  await service.save('doc-1', json(doc)); assert.match(text(file), /June.*ten/, 'the document still holds the changes');
  assert.deepEqual(fs.readdirSync(files), ['Harbour report.docx']);
  // The link outlives a restart.
  assert.equal((await make('one').status('doc-1'))?.canUndo, true);
}
{ // Changed elsewhere: nothing is written; theirs, a copy, or a join.
  const service = make('two'), { file, doc } = await open(service, 'Shared.docx');
  const other = openOriginal(original, 'Shared.docx', 'document', 'other') as Doc; say(other, 2, 'Depth is twelve metres.');
  const foreign = (await patchOriginal(original, 'Shared.docx', 'document', other)).bytes; fs.writeFileSync(file, foreign);
  assert.equal((await service.status('doc-1'))?.changed, true);
  say(doc, 1, 'The north quay opened in June.');
  const answer = await service.save('doc-1', json(doc)); assert.equal(answer.state, 'changed'); assert.equal(sha(fs.readFileSync(file)), sha(foreign));
  assert.equal((await service.undo('doc-1').catch(error => error.message)), 'There is no earlier version of the file to go back to.');
  const { theirs, base, version } = JSON.parse((await service.theirs('doc-1')).toString()) as { theirs: { doc: Doc; ids: string[] }; base: { doc: Doc; ids: string[] }; version: string };
  assert.deepEqual(theirs.ids, base.ids); assert.deepEqual(base.ids, originalIds('document', doc)); assert.equal((theirs.doc.blocks[2] as { runs: Array<{ text: string }> }).runs[0].text, 'Depth is twelve metres.');
  assert.equal((await service.save('doc-1', json(doc))).state, 'changed', 'reading theirs settles nothing');
  say(doc, 2, 'Depth is twelve metres.'); await service.settle('doc-1', version, originalIds('document', doc));
  assert.equal((await service.save('doc-1', json(doc))).state, 'saved'); assert.equal(text(file), 'Harbour | The north quay opened in June. | Depth is twelve metres.');
  // Mine as a copy: a new file beside it, and the document is linked to the copy.
  fs.writeFileSync(file, foreign); say(doc, 0, 'Harbour, my words');
  assert.equal((await service.save('doc-1', json(doc))).state, 'changed');
  const copy = await service.copy('doc-1', json(doc)); assert.ok(copy.state === 'saved' && copy.view.name === 'Shared (my copy).docx');
  assert.match(copy.notice || '', /“Shared\.docx” was changed outside this app/, 'the copy does not hold what somebody wrote in the file since, and says so');
  assert.equal(sha(fs.readFileSync(file)), sha(foreign)); assert.equal(text(path.join(files, 'Shared (my copy).docx')), 'Harbour, my words | The north quay opened in June. | Depth is twelve metres.');
  say(doc, 0, 'Harbour again'); assert.equal((await service.save('doc-1', json(doc))).state, 'saved'); assert.match(text(path.join(files, 'Shared (my copy).docx')), /^Harbour again/); assert.equal(sha(fs.readFileSync(file)), sha(foreign));
  const second = await service.copy('doc-1', json(doc)); assert.ok(second.state === 'saved' && second.view.name === 'Shared (my copy 2).docx'); assert.equal(second.notice, undefined, 'nothing changed, nothing to say');
}
{ // What the file cannot hold is said once, before it is written; a file open elsewhere too, each time.
  const service = make('three'), { file, doc } = await open(service, 'Asks.docx');
  doc.blocks.push({ id: 'live', kind: 'live-dataset', datasetId: 'd', title: 'Port calls', mode: 'latest' });
  const lock = path.join(files, '~$Asks.docx'); fs.writeFileSync(lock, '');
  const asked = await service.save('doc-1', json(doc)); assert.ok(asked.state === 'ask'); assert.deepEqual(asked.losses.map(loss => loss.what), ['Open in another app', 'Live data']); assert.equal(sha(fs.readFileSync(file)), sha(original));
  assert.equal((await service.save('doc-1', json(doc), { accept: [lossKey(asked.losses[1])] })).state, 'ask');
  assert.equal((await service.save('doc-1', json(doc), { accept: asked.losses.map(lossKey) })).state, 'saved');
  say(doc, 1, 'Later.'); const again = await service.save('doc-1', json(doc)); assert.ok(again.state === 'ask' && again.losses.length === 1); fs.unlinkSync(lock);
  assert.equal((await service.save('doc-1', json(doc))).state, 'saved');
}
{ // Gone, read-only, and a write that fails: the file stays whole and the reason is said.
  const service = make('four'), { file, doc } = await open(service, 'Gone.docx'); say(doc, 1, 'x');
  const folder = path.join(files, 'Locked'); fs.mkdirSync(folder); const locked = path.join(folder, 'Locked.docx'); fs.writeFileSync(locked, original);
  const second = openOriginal(original, 'Locked.docx', 'document', 'doc-2') as Doc; await service.link('doc-2', { kind: 'document', name: 'Locked.docx', ids: originalIds('document', second), sha256: sha(original), path: locked }); say(second, 1, 'x');
  fs.chmodSync(folder, 0o500);
  const blocked = await service.save('doc-2', json(second)); fs.chmodSync(folder, 0o700);
  assert.ok(blocked.state === 'blocked' && /may not be changed/.test(blocked.reason)); assert.equal(sha(fs.readFileSync(locked)), sha(original)); assert.deepEqual(fs.readdirSync(folder), ['Locked.docx']);
  assert.equal((await service.status('doc-2'))?.canUndo, false); assert.equal((await service.save('doc-2', json(second))).state, 'saved');
  fs.unlinkSync(file); const gone = await service.save('doc-1', json(doc)); assert.ok(gone.state === 'blocked' && gone.missing && /not found/.test(gone.reason)); assert.match((await service.status('doc-1'))!.problem!, /not found/);
  const copy = await service.copy('doc-1', json(doc)); assert.ok(copy.state === 'saved'); assert.match(text(path.join(files, 'Gone (my copy).docx')), /^Harbour \| x/);
}
{ // A crash between the write and its note: our own content is known again, not shown as another person's.
  const service = make('five'), { file, doc } = await open(service, 'Crash.docx'); say(doc, 1, 'Written before the crash.');
  const store = new OriginalStore(path.join(home, 'five')), link = (await store.get('doc-1'))!, made = await patchOriginal(original, 'Crash.docx', 'document', doc, { ids: originalIds('document', doc) });
  await store.write('doc-1', 'writing', made.bytes, made.ids); await store.write('doc-1', 'was-1', original, originalIds('document', doc));
  link.writing = { sha256: sha(made.bytes), was: { file: 'was-1', sha256: sha(original), size: original.length, at: 1, version: sha(original), of: `file:${fs.realpathSync(file)}` } }; await store.put(link); fs.writeFileSync(file, made.bytes);
  const after = make('five'); say(doc, 2, 'After.'); assert.equal((await after.save('doc-1', json(doc))).state, 'saved'); assert.equal(text(file), 'Harbour | Written before the crash. | After.');
  await after.undo('doc-1'); assert.equal((await after.undo('doc-1')).state, 'saved', 'the version that the save before the crash replaced is still there for Undo'); assert.equal(sha(fs.readFileSync(file)), sha(original));
}
{ // Which files may be linked.
  const service = make('six'), ask = (file: string, sum = sha(original), name = path.basename(file)) => service.link('doc-9', { kind: 'document', name, ids: [], sha256: sum, path: file }).then(() => 'linked', error => (error as Error).message);
  const hidden = path.join(home, '.secret'); fs.mkdirSync(hidden); fs.writeFileSync(path.join(hidden, 'a.docx'), original); fs.mkdirSync(path.join(home, 'data'), { recursive: true }); fs.writeFileSync(path.join(home, 'data', 'b.docx'), original); fs.writeFileSync(path.join(files, 'c.docx'), original); fs.writeFileSync(path.join(files, 'd.pages'), original);
  fs.symlinkSync(path.join(hidden, 'a.docx'), path.join(files, 'link.docx'));
  assert.match(await ask(path.join(hidden, 'a.docx')), /hidden folders cannot be changed/); assert.match(await ask(path.join(files, 'link.docx')), /hidden folders/); assert.match(await ask(path.join(home, 'data', 'b.docx')), /own data folder/);
  assert.match(await ask(path.join(files, 'c.docx'), 'f'.repeat(64)), /changed since it was opened/); assert.match(await ask(path.join(files, 'd.pages')), /does not write this kind/); assert.match(await ask('c.docx'), /Open the file/); assert.equal(await service.status('doc-9'), null);
}
{ // Bounds: links, earlier versions, and the room they take; two saves at once run one after the other.
  const service = make('seven', { links: 3, previous: 2, bytes: original.length * 5 });
  for (let n = 0; n < 5; n++) { const { doc } = await open(service, `Many ${n}.docx`, `doc-${n}`); say(doc, 1, `first ${n}`); const one = service.save(`doc-${n}`, json(doc)); say(doc, 1, `second ${n}`); const two = service.save(`doc-${n}`, json(doc)); assert.deepEqual([(await one).state, (await two).state], ['saved', 'saved']); say(doc, 2, 'third'); await service.save(`doc-${n}`, json(doc)); }
  const store = new OriginalStore(path.join(home, 'seven')); assert.equal(await store.get('doc-0'), undefined); assert.equal((await store.get('doc-4'))!.previous.length, 2);
  const folders = fs.readdirSync(path.join(home, 'seven')).filter(name => name !== 'links.json'); assert.equal(folders.length, 3);
  const room = folders.flatMap(name => fs.readdirSync(path.join(home, 'seven', name)).filter(file => !file.endsWith('.json')).map(file => fs.statSync(path.join(home, 'seven', name, file)).size)).reduce((sum, size) => sum + size, 0); assert.ok(room <= original.length * 5 + 2_000, `${room} of ${original.length * 5}`);
  await service.unlink('doc-4'); assert.equal(fs.readdirSync(path.join(home, 'seven')).length, 3); assert.equal(text(path.join(files, 'Many 4.docx')), 'Harbour | second 4 | third');
}
{ // The same through the real file worker.
  const service = make('eight', undefined, runSheetFileWorker), { file, doc } = await open(service, 'Worker.docx'); say(doc, 1, 'Through the worker.');
  assert.equal((await service.save('doc-1', json(doc))).state, 'saved'); assert.match(text(file), /Through the worker/);
  assert.equal(JSON.parse((await service.theirs('doc-1')).toString()).base.doc.blocks.length, 3);
}
{ // A returned file is reviewed into the document it belongs to: the two are not alike yet, so the first save asks.
  const service = make('review'), { file, doc } = await open(service, 'Returned.docx'); say(doc, 1, 'My own words.'); await service.save('doc-1', json(doc));
  const mine = fs.readFileSync(file), other = openOriginal(mine, 'Returned.docx', 'document', 'other') as Doc; say(other, 2, 'A colleague wrote this.');
  const foreign = (await patchOriginal(mine, 'Returned.docx', 'document', other)).bytes; fs.writeFileSync(file, foreign);
  const ids = originalIds('document', openOriginal(foreign, 'Returned.docx', 'document', 'read') as Doc);
  const view = await service.link('doc-1', { kind: 'document', name: 'Returned.docx', ids, sha256: sha(foreign), path: file, review: true } as never);
  assert.equal(view.changed, true); assert.equal(view.canUndo, true, 'the earlier version is still kept');
  assert.equal((await service.save('doc-1', json(doc))).state, 'changed'); assert.match(text(file), /A colleague wrote this/);
  const { base } = JSON.parse((await service.theirs('doc-1')).toString()) as { base: { doc: Doc } }; assert.match(JSON.stringify(base.doc.blocks), /My own words/, 'what both sides last shared is still known');
  // A document that had no link yet: nothing is known of what both sides share, so it asks too.
  await service.link('doc-7', { kind: 'document', name: 'Returned.docx', ids, sha256: sha(foreign), path: file, review: true } as never);
  assert.equal((await service.save('doc-7', json(doc))).state, 'changed'); assert.match(text(file), /A colleague wrote this/);
  assert.equal(JSON.parse((await service.theirs('doc-7')).toString()).base, null);
  // The app starts again in between: it still knows that the two are not alike, and does not write over the file.
  const later = make('review'); assert.equal((await later.status('doc-7'))?.changed, true); assert.equal((await later.save('doc-7', json(doc))).state, 'changed'); assert.match(text(file), /A colleague wrote this/);
  // Opening the same file again keeps the versions that Undo needs.
  fs.writeFileSync(file, mine); const again = await service.link('doc-1', { kind: 'document', name: 'Returned.docx', ids: originalIds('document', doc), sha256: sha(mine), path: file }); assert.equal(again.canUndo, true);
  assert.equal((await service.undo('doc-1')).state, 'saved'); assert.equal(sha(fs.readFileSync(file)), sha(original));
}
{ // A change that the file cannot hold at all: the bytes stay alike, and it is still said.
  const service = make('nothing'), deck = emptyDeckDocument('deck-1', 'Harbour'), bytes = (await savePptxFile(deck)).bytes, file = path.join(files, 'Size.pptx'); fs.writeFileSync(file, bytes);
  const doc = openOriginal(bytes, 'Size.pptx', 'deck', 'deck-1') as typeof deck; await service.link('deck-1', { kind: 'deck', name: 'Size.pptx', ids: originalIds('deck', doc), sha256: sha(bytes), path: file });
  doc.aspect = '4:3'; const asked = await service.save('deck-1', json(doc)); assert.ok(asked.state === 'ask', 'the slide size is not in the file'); assert.deepEqual(asked.losses.map(loss => loss.what), ['Slide size']);
  assert.equal((await service.save('deck-1', json(doc), { accept: asked.losses.map(lossKey) })).state, 'saved'); assert.equal((await service.save('deck-1', json(doc))).state, 'saved', 'said once'); assert.equal(sha(fs.readFileSync(file)), sha(bytes));
}
{ // Two windows with one document: the older one does not write over what the newer one saved.
  const service = make('windows'), { file, doc, view } = await open(service, 'Two windows.docx'), older = JSON.parse(JSON.stringify(doc)) as Doc;
  say(doc, 1, 'From the first window.'); const first = await service.save('doc-1', json(doc), { seen: view.version }); assert.equal(first.state, 'saved');
  say(older, 2, 'From the second window.'); const second = await service.save('doc-1', json(older), { seen: view.version });
  assert.equal(second.state, 'changed'); assert.match(text(file), /From the first window/);
  // The join starts from the version the second window started from, not from the first window's.
  const { base, theirs } = JSON.parse((await service.theirs('doc-1', { seen: view.version })).toString()) as { base: { doc: Doc }; theirs: { doc: Doc } };
  assert.doesNotMatch(JSON.stringify(base.doc.blocks), /first window/); assert.match(JSON.stringify(theirs.doc.blocks), /first window/);
  assert.equal((await service.save('doc-1', json(doc), { seen: first.view.version })).state, 'saved');
}
{ // A signed file: the signature does not survive a change, and the person is told.
  const service = make('signed'), bytes = await withPartChanges(original, new Map([['_xmlsignatures/origin.sigs', ''], ['_xmlsignatures/sig1.xml', '<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"/>']])), file = path.join(files, 'Signed.docx'); fs.writeFileSync(file, bytes);
  const doc = openOriginal(bytes, 'Signed.docx', 'document', 'doc-1') as Doc; await service.link('doc-1', { kind: 'document', name: 'Signed.docx', ids: originalIds('document', doc), sha256: sha(bytes), path: file });
  assert.equal((await service.save('doc-1', json(doc))).state, 'saved', 'nothing changed, nothing to say');
  say(doc, 1, 'Changed.'); const asked = await service.save('doc-1', json(doc)); assert.ok(asked.state === 'ask'); assert.deepEqual(asked.losses.map(loss => loss.what), ['Signature']); assert.equal(sha(fs.readFileSync(file)), sha(bytes));
}
{ // One yes is for what was shown, not for the next loss of that kind.
  const service = make('yes'), { doc } = await open(service, 'One yes.docx');
  doc.blocks.push({ id: 'live', kind: 'live-dataset', datasetId: 'd', title: 'Port calls', mode: 'latest' });
  const asked = await service.save('doc-1', json(doc)); assert.ok(asked.state === 'ask'); assert.equal((await service.save('doc-1', json(doc), { accept: asked.losses.map(lossKey) })).state, 'saved');
  say(doc, 1, 'More.'); assert.equal((await service.save('doc-1', json(doc))).state, 'saved', 'the same loss is not asked about again');
  doc.blocks.push({ id: 'live-2', kind: 'live-dataset', datasetId: 'e', title: 'Tide table', mode: 'latest' });
  const more = await service.save('doc-1', json(doc)); assert.ok(more.state === 'ask' && more.losses.length === 1 && /Tide table/.test(more.losses[0].detail));
}
{ // The file is written, and only the note about it fails: that is a saved file, now and after a restart.
  let full = false;
  class FullStore extends OriginalStore { override async put(link: Parameters<InstanceType<typeof OriginalStore>['put']>[0]) { if (full) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return super.put(link); } }
  const after = { ...filePlace, async write(...args: Parameters<typeof filePlace.write>) { const written = await filePlace.write(...args); full = true; return written; } };
  const said = console.warn; console.warn = () => undefined;
  const service = new OriginalService(new FullStore(path.join(home, 'note')), { file: after as never }, run, () => ++clock), { file, doc } = await open(service, 'Note.docx'); say(doc, 1, 'Written in the file.');
  const result = await service.save('doc-1', json(doc)).catch(error => ({ state: String((error as Error).message) })); assert.equal(result.state, 'saved'); assert.match(text(file), /Written in the file/); console.warn = said;
  const later = make('note'); assert.equal((await later.save('doc-1', json(doc))).state, 'saved'); say(doc, 2, 'Later.'); assert.equal((await later.save('doc-1', json(doc))).state, 'saved');
  await later.undo('doc-1'); assert.match(text(file), /Written in the file. \| Depth is nine/); assert.equal((await later.undo('doc-1')).state, 'saved', 'the version before the crash is kept too'); assert.equal(sha(fs.readFileSync(file)), sha(original));
}
{ // The original was moved, and a link to it is left in its place: the file is written, and the link stays a link.
  const service = make('linkfile'), { file, doc } = await open(service, 'Moved.docx'), cloud = path.join(files, 'Cloud'), moved = path.join(cloud, 'Moved.docx');
  fs.mkdirSync(cloud); fs.renameSync(file, moved); fs.symlinkSync(moved, file); say(doc, 1, 'Into the moved file.');
  assert.equal((await service.save('doc-1', json(doc))).state, 'saved'); assert.ok(fs.lstatSync(file).isSymbolicLink(), 'the link is still a link'); assert.match(text(moved), /Into the moved file/);
}
fs.rmSync(home, { recursive: true, force: true });
console.log('Documents are saved into the files they came from: version check, safe swap, undo, copies, reasons, bounds.');
