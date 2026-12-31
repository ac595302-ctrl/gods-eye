import assert from 'node:assert/strict';

import { emptySheetDocument, type SheetDocument } from '../src/platform/sheets/shared/sheetDocument';
import { applySheetDiff, diffSheetDocuments, matchSheetByStructure } from '../src/platform/sheets/shared/sheetDiff';
import { applyPatch, replaceDocument } from '../src/platform/sheets/shared/sheetOps';
import { SheetSession } from '../src/platform/sheets/client/sheetSession';
import {
  findSheetOriginOrMatch,
  listSheetVersions,
  readSheetVersion,
  sheetBody,
  sheetMemorySourceId,
  type SheetDraftStore,
  type SheetReadDeps,
  type SheetReference,
  SHEET_SCHEMA,
  gzipText,
} from '../src/platform/sheets/client/sheetStorage';

const failures: string[] = [];
const check = (condition: unknown, message: string) => {
  if (!condition) failures.push(message);
};
const same = (actual: unknown, expected: unknown, message: string) => {
  try {
    assert.deepEqual(actual, expected);
  } catch {
    failures.push(`${message}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
  }
};

function makeBaseDoc(): SheetDocument {
  const doc = emptySheetDocument('model-orig', 'Q4 Equity Model');
  doc.sheets[0].name = 'Summary';
  doc.sheets[0].cells = {
    A1: { v: 'Metric' },
    B1: { v: 'FY26' },
    C1: { v: 'FY27' },
    A2: { v: 'Revenue' },
    B2: { v: 1200 },
    C2: { f: '=B2*1.1', v: 1320 },
    A3: { v: 'EBITDA' },
    B3: { v: 360 },
    C3: { v: 410, note: { text: 'Initial consensus' } },
  };
  return doc;
}

// 1. Diff detects added, changed, and removed cells + added sheets
{
  const base = makeBaseDoc();
  const incoming = structuredClone(base);
  incoming.id = 'returning-copy';
  incoming.sheets[0].cells.B2 = { v: 1250 }; // changed value
  incoming.sheets[0].cells.C2 = { f: '=B2*1.15', v: 1437.5 }; // changed formula
  incoming.sheets[0].cells.B4 = { v: 99 }; // added cell
  delete incoming.sheets[0].cells.B3; // removed cell
  incoming.sheets.push({ id: 'sheet-notes', name: 'Notes', cells: { A1: { v: 'Updated in Excel' } } });

  const diff = diffSheetDocuments(base, incoming);
  same(diff.summary.addedCells, 1, 'diff counts 1 added cell');
  same(diff.summary.addedSheets, 1, 'diff counts 1 added sheet');
  same(diff.summary.changedCells, 2, 'diff counts 2 changed cells (B2, C2)');
  same(diff.summary.removedCells, 1, 'diff counts 1 removed cell (B3)');
  same(diff.summary.total, 5, 'diff total counts all 5 changes');

  // Selective acceptance: accept B2 and the new Notes sheet ONLY; reject C2, B4, and B3 removal
  const b2Item = diff.items.find(item => item.scope === 'cell' && item.address === 'B2');
  const notesSheetItem = diff.items.find(item => item.scope === 'sheet' && item.sheetName === 'Notes');
  check(b2Item && notesSheetItem, 'diff exposes stable item IDs for cells and sheets');

  const patch = applySheetDiff(base, incoming, new Set([b2Item!.id, notesSheetItem!.id]), 'Accept selected');
  check(patch !== null, 'applySheetDiff produces one undoable patch');

  const session = new SheetSession(base);
  try {
    check(session.apply(patch!), 'session applies selective revision patch');
    same(session.doc.id, 'model-orig', 'document ID stays unchanged for Memory lineage');
    same(session.doc.sheets[0].cells.B2?.v, 1250, 'accepted B2 updated');
    same(session.doc.sheets[0].cells.C2?.f, '=B2*1.1', 'unaccepted C2 preserved');
    same(session.doc.sheets[0].cells.B3?.v, 360, 'unaccepted B3 deletion preserved');
    same(session.doc.sheets[0].cells.B4, undefined, 'unaccepted B4 addition omitted');
    same(session.doc.sheets.length, 2, 'accepted Notes sheet added');
    same(session.doc.sheets[1].name, 'Notes', 'added Notes sheet keeps name');

    // Undo restores exact prior state in one step
    check(session.undo(), 'selective revision patch undoes cleanly in one step');
    same(session.doc.sheets[0].cells.B2?.v, 1200, 'undo restores B2');
    same(session.doc.sheets.length, 1, 'undo removes added Notes sheet');

    // Redo re-applies cleanly
    check(session.redo(), 'selective revision patch redoes cleanly');
    same(session.doc.sheets[0].cells.B2?.v, 1250, 'redo reapplies B2');
    same(session.doc.sheets.length, 2, 'redo restores Notes sheet');
  } finally {
    session.dispose({ checkpoint: false });
  }
}

// 2. Structural matching matches a returning file even when metadata ID was stripped
{
  const base = makeBaseDoc();
  const stripped = structuredClone(base);
  stripped.id = 'upload-new-id';
  stripped.source = { format: 'xlsx', name: 'Q4 Equity Model edited.xlsx' }; // no documentId!
  stripped.sheets[0].cells.B2 = { v: 1300 };

  const match = matchSheetByStructure(stripped, [
    { id: 'unrelated', title: 'Weather Log', sheetNames: ['Daily'], headers: ['Date', 'Temp', 'Wind'] },
    { id: 'model-orig', title: 'Q4 Equity Model', sheetNames: ['Summary'], headers: ['Metric', 'FY26', 'FY27'] },
  ]);
  same(match?.id, 'model-orig', 'structural fallback matches Q4 Equity Model');
  check((match?.score ?? 0) >= 0.7, 'structural match has high confidence');

  const noMatch = matchSheetByStructure(stripped, [
    { id: 'unrelated', title: 'Weather Log', sheetNames: ['Daily'], headers: ['Date', 'Temp', 'Wind'] },
  ]);
  same(noMatch, null, 'structural fallback returns null when nothing matches');

  // Same title and sheet name, different columns: two unrelated workbooks, not one returning file.
  const look = structuredClone(stripped);
  look.title = 'Book1';
  look.sheets[0].name = 'Sheet1';
  same(matchSheetByStructure(look, [{ id: 'other-book', title: 'Book1', sheetNames: ['Sheet1'], headers: ['Date', 'Temp', 'Wind'] }]), null, 'a shared default title and sheet name alone is not a match');
}

// 3. findSheetOriginOrMatch prefers document ID, falls back to local drafts structure
async function runAsyncTests() {
  const base = makeBaseDoc();
  const body = await sheetBody(base);
  const fakeDrafts: SheetDraftStore = {
    get: async id => (id === base.id ? { id: base.id, doc: base, savedAt: 1000, sha256: body.sha256 } : undefined),
    entry: async id => (id === base.id ? { id: base.id, title: base.title, updatedAt: 1000, draftSha256: body.sha256, sheets: 1 } : undefined),
    put: async () => undefined,
    setEntry: async () => undefined,
    list: async () => [{ id: base.id, title: base.title, updatedAt: 1000, draftSha256: body.sha256, sheets: 1 }],
    remove: async () => undefined,
  };
  const emptyRead: SheetReadDeps = {
    list: async () => [],
    find: async () => null,
    receive: async ref => ({ status: 'unavailable', contract: 'unified-memory-receive/v1', ref, message: 'none' }),
    original: async () => new ArrayBuffer(0),
    versions: async () => ({ payloads: [], payloadHasMore: false }),
  };

  // Document-ID match
  const withId = structuredClone(base);
  withId.id = 'copy-1';
  withId.source = { format: 'xlsx', name: 'returned.xlsx', documentId: base.id };
  const idMatch = await findSheetOriginOrMatch(withId, fakeDrafts, emptyRead);
  same(idMatch, { id: base.id, title: base.title, by: 'id' }, 'findSheetOriginOrMatch prefers God’s Eye document ID');

  // Structural fallback when external app stripped documentId
  const withoutId = structuredClone(base);
  withoutId.id = 'copy-2';
  withoutId.source = { format: 'xlsx', name: 'returned-no-id.xlsx' };
  const structMatch = await findSheetOriginOrMatch(withoutId, fakeDrafts, emptyRead);
  same(structMatch, { id: base.id, title: base.title, by: 'structure' }, 'findSheetOriginOrMatch falls back to structural match');

  // 4. Version history listing, reading (with SHA-256 verification), and undoable restore
  const v1 = makeBaseDoc();
  const v2 = structuredClone(v1);
  v2.sheets[0].cells.B2 = { v: 1500 };

  const b1 = await sheetBody(v1);
  const b2 = await sheetBody(v2);
  const gz1 = await (await gzipText(b1.text)).arrayBuffer();
  const gz2 = await (await gzipText(b2.text)).arrayBuffer();

  const refFor = (doc: SheetDocument, origId: string, sha256: string, bytes: number, at: number): SheetReference => ({
    schema: SHEET_SCHEMA,
    id: doc.id,
    title: doc.title,
    sheets: [{ name: 'Summary', rows: 3, columns: 3, headers: ['Metric', 'FY26', 'FY27'], formulas: 1 }],
    body: { originalId: origId, sha256, bytes, encoding: 'gzip+json' },
    originalId: origId,
    updatedAt: at,
  });

  const originals = new Map<string, ArrayBuffer>([['orig-v1', gz1], ['orig-v2', gz2]]);
  const payloads = new Map<string, SheetReference>([
    ['saved-file-1000', refFor(v1, 'orig-v1', b1.sha256, b1.text.length, 1000)],
    ['saved-file-2000', refFor(v2, 'orig-v2', b2.sha256, b2.text.length, 2000)],
  ]);

  const versionRead: SheetReadDeps = {
    list: async () => [],
    find: async sourceId => (sourceId === sheetMemorySourceId(v1.id)
      ? { recordId: 'rec-1', sourceId, namespace: 'saved-file-2000', title: v2.title }
      : null),
    receive: async (ref, decode) => {
      const data = payloads.get(ref.namespace);
      const decoded = data ? decode({ content: { data } }) : null;
      return decoded
        ? { status: 'received', contract: 'unified-memory-receive/v1', ref, value: decoded }
        : { status: 'unavailable', contract: 'unified-memory-receive/v1', ref, message: 'missing' };
    },
    original: async id => {
      const buf = originals.get(id);
      if (!buf) throw new Error('missing original');
      return buf;
    },
    versions: async () => ({
      payloads: [
        { namespace: 'saved-file-2000', sha256: b2.sha256, byteSize: gz2.byteLength, createdAt: '2026-12-09T12:00:00.000Z' },
        { namespace: 'saved-file-1000', sha256: b1.sha256, byteSize: gz1.byteLength, createdAt: '2026-12-09T11:00:00.000Z' },
        { namespace: 'internal-index-meta', sha256: '0'.repeat(64), byteSize: 42, createdAt: '2026-12-09T10:00:00.000Z' },
      ],
      payloadHasMore: false,
    }),
  };

  const page = await listSheetVersions(v1.id, { offset: 0 }, versionRead);
  same(page.versions.length, 2, 'listSheetVersions filters to saved-file-* checkpoints only');
  check(page.versions[0].current, 'newest version matching ref namespace marked current');
  same(page.versions[1].namespace, 'saved-file-1000', 'earlier checkpoint listed in order');

  const restored = await readSheetVersion(
    { recordId: page.recordId, sourceId: page.sourceId, namespace: 'saved-file-1000', title: v1.title },
    versionRead,
  );
  same(restored.doc.sheets[0].cells.B2?.v, 1200, 'readSheetVersion loads and verifies historical v1 body');

  // Restore via replaceDocument is fully undoable in one step
  const liveDoc = structuredClone(v2);
  const restorePatch = replaceDocument(liveDoc, restored.doc, 'Restore earlier version');
  applyPatch(liveDoc, restorePatch, false);
  same(liveDoc.sheets[0].cells.B2?.v, 1200, 'replaceDocument restores earlier cell value');
  applyPatch(liveDoc, restorePatch, true);
  same(liveDoc.sheets[0].cells.B2?.v, 1500, 'undoing replaceDocument returns to v2');
}

runAsyncTests()
  .then(() => {
    if (failures.length) {
      console.error(`sheetDiffVersions FAILED (${failures.length}):\n- ${failures.join('\n- ')}`);
      process.exit(1);
    }
    console.log('sheetDiffVersions passed (4 suites).');
    process.exit(0);
  })
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
