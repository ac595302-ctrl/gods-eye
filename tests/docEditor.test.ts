import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DOC_PARITY, docParityScore } from '../src/platform/documents/parity/docParity';
import {
  blockPlainText, checkStudioDocument, documentOutline, documentStats, emptyStudioDocument,
} from '../src/platform/documents/shared/docModel';
import {
  addDocCitation, addDocComment, addListItem, addTableColumn, addTableRow, applyStudioDocDiff, deleteDocBlock,
  diffStudioDocuments, findAndReplaceInDoc, insertDocBlock, moveDocBlock, replaceStudioDocument, setBlockAlign,
  setBlockKind, setDocTitle, spliceRuns, toggleBlockMark, toggleCommentResolved, updateBlockRuns, updateListItemText,
  updateTableCell,
} from '../src/platform/documents/shared/docOps';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

console.log('Report Studio Document editor model, ops, diff & parity checks');

check('empty document validates cleanly and has title + outline + stats', () => {
  const doc = emptyStudioDocument('doc-equity-1', 'Synthetic Holdings Q4 Memo');
  const validated = checkStudioDocument(doc);
  assert.equal(validated.id, 'doc-equity-1');
  assert.equal(documentOutline(validated).length, 1);
  assert.equal(documentOutline(validated)[0].text, 'Synthetic Holdings Q4 Memo');
  assert.ok(documentStats(validated).words >= 4);
});

check('block insert, style, mark, align, move, list, table, citation, comment and find/replace', () => {
  let doc = emptyStudioDocument('doc-ops', 'Alpha Brief');
  const headingId = doc.blocks[0].id;
  const paraId = doc.blocks[1].id;

  doc = updateBlockRuns(doc, paraId, [{ text: 'Synthetic Corp grew revenue 18% YoY in Q4.' }])!.after;
  doc = toggleBlockMark(doc, paraId, 'bold')!.after;
  assert.equal(doc.blocks[1].kind === 'paragraph' && doc.blocks[1].runs[0].bold, true);
  doc = setBlockAlign(doc, paraId, 'center')!.after;
  assert.equal(doc.blocks[1].kind === 'paragraph' && doc.blocks[1].align, 'center');

  doc = insertDocBlock(doc, 2, { id: 'blk-list', kind: 'list', ordered: false, items: [{ id: 'li-1', runs: [{ text: 'Margin expanded 220 bps' }] }] })!.after;
  doc = addListItem(doc, 'blk-list')!.after;
  const listBlk = doc.blocks.find(b => b.id === 'blk-list');
  assert.ok(listBlk && listBlk.kind === 'list' && listBlk.items.length === 2);
  doc = updateListItemText(doc, 'blk-list', listBlk.items[1].id, 'Free cash flow conversion 94%')!.after;

  doc = insertDocBlock(doc, 3, {
    id: 'blk-tbl',
    kind: 'table',
    headers: [[{ text: 'Quarter' }], [{ text: 'Revenue ($M)' }]],
    rows: [[[{ text: 'Q3' }], [{ text: '410' }]]],
  })!.after;
  doc = addTableRow(doc, 'blk-tbl')!.after;
  doc = updateTableCell(doc, 'blk-tbl', 1, 0, 'Q4', false)!.after;
  doc = updateTableCell(doc, 'blk-tbl', 1, 1, '484', false)!.after;
  doc = addTableColumn(doc, 'blk-tbl')!.after;
  const tblBlk = doc.blocks.find(b => b.id === 'blk-tbl');
  assert.equal(tblBlk?.kind === 'table' && tblBlk.rows.length === 2 && tblBlk.headers.length === 3, true);

  doc = setBlockKind(doc, paraId, { kind: 'callout', tone: 'evidence' })!.after;
  assert.equal(doc.blocks.find(b => b.id === paraId)?.kind, 'callout');

  const moved = moveDocBlock(doc, 'blk-list', -1)!;
  assert.equal(moved.after.blocks[1].id, 'blk-list');
  doc = moved.after;

  doc = addDocCitation(doc, { label: 'Synthetic Corp 10-Q', url: 'https://example.test/10q' }, headingId)!.after;
  doc = addDocComment(doc, paraId, 'Verify Q4 margin figure', 'Operator')!.after;
  doc = toggleCommentResolved(doc, doc.comments[0].id)!.after;
  assert.equal(doc.citations.length, 1);
  assert.equal(doc.comments[0].resolved, true);

  const replaced = findAndReplaceInDoc(doc, 'Synthetic Corp', 'Synthetic Holdings');
  assert.equal(replaced.replaced, 1);
  assert.ok(blockPlainText(replaced.patch!.after.blocks.find(b => b.id === paraId)!).includes('Synthetic Holdings'));

  doc = setDocTitle(replaced.patch!.after, 'Synthetic Holdings Memo')!.after;
  assert.equal(doc.title, 'Synthetic Holdings Memo');

  const deleted = deleteDocBlock(doc, 'blk-list')!;
  assert.ok(!deleted.after.blocks.some(b => b.id === 'blk-list'));
});

check('typing over styled runs rewrites only the changed span', () => {
  const runs = [{ text: 'Buy ' }, { text: 'big', bold: true }, { text: ' at ' }, { text: 'the port', href: 'https://example.test/p' }, { text: ' [1]', citationId: 'c1' }];
  assert.equal(spliceRuns(runs, 'Buy big at the port [1]'), runs, 'unchanged text returns the same runs');
  // Inside the bold word, and typed just after it.
  assert.deepEqual(spliceRuns(runs, 'Buy bxig at the port [1]')[1], { text: 'bxig', bold: true });
  assert.deepEqual(spliceRuns(runs, 'Buy bigger at the port [1]')[1], { text: 'bigger', bold: true });
  // Inside the link it stays linked; after it, before the citation marker, it is plain.
  assert.deepEqual(spliceRuns(runs, 'Buy big at the new port [1]')[3], { text: 'the new port', href: 'https://example.test/p' });
  assert.deepEqual(spliceRuns(runs, 'Buy big at the port now [1]').slice(3), [{ text: 'the port', href: 'https://example.test/p' }, { text: ' now' }, { text: ' [1]', citationId: 'c1' }]);
  // Both edges.
  assert.deepEqual(spliceRuns(runs, 'So Buy big at the port [1]')[0], { text: 'So Buy ' });
  assert.deepEqual(spliceRuns(runs, 'Buy big at the port [1].').slice(4), [{ text: ' [1]', citationId: 'c1' }, { text: '.' }]);
  // A deletion across runs keeps what stands on each side.
  assert.deepEqual(spliceRuns(runs, 'Buy bport [1]'), [{ text: 'Buy ' }, { text: 'b', bold: true }, { text: 'port', href: 'https://example.test/p' }, { text: ' [1]', citationId: 'c1' }]);
  assert.deepEqual(spliceRuns([{ text: 'ab', bold: true }], ''), [{ text: '', bold: true }]);

  let doc = emptyStudioDocument('doc-runs');
  assert.equal(blockPlainText(doc.blocks[0]), '', 'the placeholder title is not written into the page');
  doc = insertDocBlock(doc, 2, { id: 'li', kind: 'list', ordered: false, items: [{ id: 'a', runs }] })!.after;
  doc = updateListItemText(doc, 'li', 'a', 'Buy big at the port [1]!')!.after;
  const list = doc.blocks[2];
  assert.equal(list.kind === 'list' && list.items[0].runs[1].bold, true);
  assert.equal(setDocTitle(doc, 'Solar ')!.after.title, 'Solar ', 'a space typed before the next word stays');
});

check('returning-file diff & selective accept never silently overwrite rejected blocks', () => {
  let mine = emptyStudioDocument('doc-ret', 'Credit Review');
  const h1 = mine.blocks[0].id;
  const p1 = mine.blocks[1].id;
  mine = updateBlockRuns(mine, p1, [{ text: 'Original analyst paragraph.' }])!.after;
  mine = insertDocBlock(mine, 2, { id: 'blk-keep', kind: 'paragraph', runs: [{ text: 'Section kept from my draft.' }] })!.after;

  const incoming = structuredClone(mine);
  incoming.blocks[1] = { id: p1, kind: 'paragraph', runs: [{ text: 'Externally edited paragraph from Word.' }] };
  incoming.blocks[2] = { id: 'blk-keep', kind: 'paragraph', runs: [{ text: 'Unwanted external rewrite.' }] };
  incoming.blocks.push({ id: 'blk-ext-new', kind: 'paragraph', runs: [{ text: 'External reviewer addendum.' }] });

  const diff = diffStudioDocuments(mine, incoming);
  assert.equal(diff.items.length, 3);

  // Accept only block index 1 and block index 3; reject index 2!
  const chosen = new Set(diff.items.filter(item => item.blockIndex === 1 || item.blockIndex === 3).map(item => item.id));
  const merged = applyStudioDocDiff(mine, incoming, chosen)!;
  assert.equal(blockPlainText(merged.after.blocks[1]), 'Externally edited paragraph from Word.');
  assert.equal(blockPlainText(merged.after.blocks[2]), 'Section kept from my draft.');
  assert.equal(blockPlainText(merged.after.blocks[3]), 'External reviewer addendum.');
  assert.equal(merged.after.blocks[0].id, h1);

  // Restore via replaceStudioDocument keeps doc id and creates 1-step undoable patch
  const restored = replaceStudioDocument(merged.after, mine, 'Restore earlier version');
  assert.equal(restored.after.id, 'doc-ret');
  assert.equal(blockPlainText(restored.after.blocks[1]), 'Original analyst paragraph.');
  assert.equal(blockPlainText(restored.before.blocks[1]), 'Externally edited paragraph from Word.');
});

check('Document parity checklist tracks real files for every working feature', () => {
  const score = docParityScore(DOC_PARITY);
  assert.ok(score.works >= 15, `expected >= 15 working doc parity items, got ${score.works}`);
  for (const item of DOC_PARITY) {
    if (item.status === 'works') {
      assert.ok(item.tests && item.tests.length > 0, `working feature missing tests: ${item.feature}`);
      for (const rel of item.tests) {
        const full = path.join(process.cwd(), rel);
        assert.ok(fs.existsSync(full), `parity test file does not exist: ${rel}`);
      }
    }
  }
});

console.log(`All ${passed} Document editor checks passed.`);
