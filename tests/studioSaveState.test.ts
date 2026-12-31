import assert from 'node:assert/strict';

/**
 * Save state of Report Studio documents and decks (F-407 C2/C3): a document reopened from its local draft is "saved"
 * only when that draft is exactly the last checkpoint Memory confirmed. Before this check, reopening an edited draft
 * showed "Saved" and Save then skipped the Memory write. A Map stands in for the browser's localStorage.
 */

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value); },
  removeItem: (key: string) => { store.delete(key); },
};

const { openStoredStudioDocument, saveLocalDocDraft } = await import('../src/platform/documents/client/docStorage');
const { openStoredDeckDocument, saveLocalDeckDraft } = await import('../src/platform/decks/client/deckStorage');
const { emptyStudioDocument } = await import('../src/platform/documents/shared/docModel');
const { emptyDeckDocument } = await import('../src/platform/decks/shared/deckModel');

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

await check('a document draft edited after its last checkpoint reopens as not saved, with the checkpoint kept', async () => {
  const doc = emptyStudioDocument('doc-save-1', 'Memo');
  saveLocalDocDraft(doc, 'a'.repeat(64), { sha256: 'a'.repeat(64), at: 1 });
  let opened = await openStoredStudioDocument('doc-save-1');
  assert.deepEqual([opened.saved, opened.sha256], [true, 'a'.repeat(64)]);

  saveLocalDocDraft({ ...doc, title: 'Memo, edited' }, 'b'.repeat(64)); // a later draft write keeps the checkpoint
  opened = await openStoredStudioDocument('doc-save-1');
  assert.deepEqual([opened.saved, opened.sha256, opened.doc.title], [false, 'a'.repeat(64), 'Memo, edited']);
});

await check('a document that was never sent to Memory reopens with no checkpoint', async () => {
  saveLocalDocDraft(emptyStudioDocument('doc-save-2', 'Draft only'), 'c'.repeat(64));
  const opened = await openStoredStudioDocument('doc-save-2');
  assert.deepEqual([opened.saved, opened.sha256], [false, undefined]);
});

await check('a deck follows the same rule', async () => {
  const deck = emptyDeckDocument('deck-save-1', 'Ports');
  saveLocalDeckDraft(deck, 'd'.repeat(64), { sha256: 'd'.repeat(64), at: 1 });
  saveLocalDeckDraft(deck, 'e'.repeat(64));
  const opened = await openStoredDeckDocument('deck-save-1');
  assert.deepEqual([opened.saved, opened.sha256], [false, 'd'.repeat(64)]);
});

await check('past 60 drafts, only drafts already confirmed in Memory leave local storage', async () => {
  const { boundDraftIndex } = await import('../src/platform/studio/shared/draftIndex');
  const entries = Array.from({ length: 64 }, (_, i) => ({ id: `d${i}`, draftSha256: `h${i}`, ...(i % 2 ? { committedSha256: `h${i}` } : {}) }));
  const removed: string[] = [];
  const kept = boundDraftIndex(entries, id => removed.push(id));
  assert.deepEqual(removed, ['d61', 'd63'], 'old drafts identical to their checkpoint go');
  assert.deepEqual(kept.slice(60).map(e => e.id), ['d60', 'd62'], 'old drafts with unsaved work stay');
  assert.equal(kept.length, 62);
});

await check('a run of typing is one Undo step; a pause, another block or another edit starts a new one', async () => {
  const { DocSession } = await import('../src/platform/documents/client/docSession');
  const { updateBlockRuns, toggleBlockMark } = await import('../src/platform/documents/shared/docOps');
  const session = new DocSession(emptyStudioDocument('doc-undo'));
  const [head, para] = session.doc.blocks.map(block => block.id);
  const type = (id: string, text: string, at: number) => {
    const patch = updateBlockRuns(session.doc, id, [{ text }])!;
    patch.after.updatedAt = at;
    session.apply(patch);
  };
  const text = (i: number) => { const block = session.doc.blocks[i]; return 'runs' in block ? block.runs.map(run => run.text).join('') : ''; };
  type(para, 'a', 1000); type(para, 'ab', 1300); type(para, 'abc', 1600);
  type(para, 'abcd', 9000);
  type(head, 'T', 9100);
  session.apply(toggleBlockMark(session.doc, head, 'bold'));
  session.undo(); assert.equal(text(0), 'T');
  session.undo(); assert.equal(text(0), '');
  session.undo(); assert.equal(text(1), 'abc');
  session.undo(); assert.equal(text(1), '');
  assert.equal(session.canUndo, false);
  session.redo();
  type(para, 'abce', 1700); // typing after Redo does not fold into the redone step
  session.undo(); assert.equal(text(1), 'abc');
  session.dispose();
});

await check('a blank nobody typed in is stored for its tab but not listed; an edited one stays listed', async () => {
  const { DocSession } = await import('../src/platform/documents/client/docSession');
  const { listLocalDocIndex } = await import('../src/platform/documents/client/docStorage');
  const written = () => new Promise(resolve => setTimeout(resolve, 50));
  const entry = () => listLocalDocIndex().find(item => item.id === 'doc-blank');
  new DocSession(emptyStudioDocument('doc-blank')).dispose();
  await written();
  assert.equal(entry()?.blank, true);
  assert.equal((await openStoredStudioDocument('doc-blank')).doc.id, 'doc-blank');
  saveLocalDocDraft(emptyStudioDocument('doc-blank', 'Typed'), 'f'.repeat(64));
  new DocSession(emptyStudioDocument('doc-blank')).dispose();
  await written();
  assert.equal(entry()?.blank, undefined);
});

console.log(`\nstudioSaveState.test.ts: ${passed} passed`);
process.exit(0);
