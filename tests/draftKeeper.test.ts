import assert from 'node:assert/strict';

// Drafts of documents and decks on this device (22 Dec 2026): a long one is written less often, somebody who never pauses
// still has one, a window that closes keeps the last letters, and "saved" is said only for what was saved.
const store = new Map<string, string>(); let writes = 0;
Object.assign(globalThis, { window: globalThis, localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { writes++; store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } } });
const { DraftKeeper } = await import('../src/platform/studio/shared/draftKeeper');
const { DocSession } = await import('../src/platform/documents/client/docSession'), { DeckSession } = await import('../src/platform/decks/client/deckSession');
const { docBody, readLocalDocDraft } = await import('../src/platform/documents/client/docStorage'), { deckBody, readLocalDeckDraft } = await import('../src/platform/decks/client/deckStorage') as any;
const { emptyStudioDocument } = await import('../src/platform/documents/shared/docModel'), { emptyDeckDocument } = await import('../src/platform/decks/shared/deckModel');
const { setDocTitle } = await import('../src/platform/documents/shared/docOps'), { setDeckTitle } = await import('../src/platform/decks/shared/deckOps');

{ // The clock is a list of waits: what is asked for, not how fast this computer is.
  const real = globalThis.setTimeout, asked: Array<{ ms: number; run: () => void }> = []; let size = 1_000, wrote = 0, left = 0;
  globalThis.setTimeout = ((run: () => void, ms: number) => { asked.push({ ms, run }); return asked.length; }) as never;
  try {
    const keeper = new DraftKeeper(async () => { wrote++; return size; }, () => { left++; });
    keeper.left(); assert.equal(left, 0, 'nothing waits, nothing is written'); assert.equal(asked.length, 0, 'no timer at rest');
    keeper.changed(0); assert.equal(asked.at(-1)!.ms, 350); size = 1_000_000; asked.at(-1)!.run(); await Promise.resolve(); await Promise.resolve(); assert.equal(wrote, 1); assert.equal(keeper.waits, false);
    keeper.changed(1_000); assert.equal(asked.at(-1)!.ms, 2_850, 'a long draft waits longer');
    // Typing without a pause: the wait gets shorter, and ends.
    for (let at = 1_200; at < 10_900; at += 200) keeper.changed(at); assert.ok(asked.at(-1)!.ms <= 200, `${asked.at(-1)!.ms}`); keeper.changed(11_200); assert.equal(asked.at(-1)!.ms, 0);
    keeper.left(); assert.equal(left, 1); keeper.left(); assert.equal(left, 1, 'once');
  } finally { globalThis.setTimeout = real; }
}
for (const kind of ['document', 'deck'] as const) {
  const doc: any = kind === 'document' ? emptyStudioDocument(`${kind}-1`, 'Harbour') : emptyDeckDocument(`${kind}-1`, 'Harbour'), sha = (await (kind === 'document' ? docBody(doc) : deckBody(doc))).sha256;
  const session: any = kind === 'document' ? new DocSession(doc, { committedSha256: sha }) : new DeckSession(doc, { committedSha256: sha }), now = () => session.doc ?? session.deck, read = () => { const kept = kind === 'document' ? readLocalDocDraft(doc.id) : readLocalDeckDraft(doc.id); return kept && { title: (kept.doc ?? kept.deck).title, sha256: kept.sha256 }; };
  const type = (title: string) => session.apply(kind === 'document' ? setDocTitle(now(), title) : setDeckTitle(now(), title));
  // The window closes a moment after a letter: the letter is there, and is not taken for saved.
  type('Harbour review'); assert.equal(read(), null); session.keepDraftOnLeave(); assert.deepEqual(read(), { title: 'Harbour review', sha256: '' });
  writes = 0; session.keepDraftOnLeave(); assert.equal(writes, 0, 'nothing waits');
  // Saved without a change, and saved while the person goes on writing.
  type('Harbour'); const same = { ...now(), updatedAt: doc.updatedAt }; session.show(same); await session.saveToMemory(); assert.equal(session.save.phase, 'saved');
  const saving = session.saveToMemory(); type('Harbour, more'); await saving; assert.equal(session.save.phase, 'draft', 'what was written meanwhile is not saved'); session.keepDraftOnLeave(); assert.equal(read()!.title, 'Harbour, more');
  // Closing the tab keeps what is there, with the checksum of exactly that.
  type('Harbour, the end'); session.dispose(); await new Promise(done => setTimeout(done, 60)); const last = read()!; assert.equal(last.title, 'Harbour, the end'); assert.equal(last.sha256, (await (kind === 'document' ? docBody(now()) : deckBody(now()))).sha256);
}
console.log('Drafts are written when it is worth it, and the last letters are never lost.');
process.exit(0);
