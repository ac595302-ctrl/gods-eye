import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
/** Save → find → backup → verified restore, the way a person does it, for the packaged-app platform check (Windows and
 * Linux in CI). An empty test profile and a test passphrase made for this check only; no account, no model, no network
 * beyond the app's own loopback server. Each step reports its time or the error it met. */
const PASSPHRASE = 'platform-check-only-passphrase';
const NOTE_BODY = 'Harbour crane count rose from 14 to 17 in March (synthetic platform-check note).';

async function step(result, name, run) {
  const started = performance.now();
  try { const value = await run(); result[name] = { ms: Math.round(performance.now() - started), ...(value && typeof value === 'object' ? value : {}) }; return value; }
  catch (error) { result[name] = { failed: String(error?.message || error).split('\n')[0].slice(0, 300) }; return undefined; }
}

/** Poll Memory for the note by its exact title (the server indexes in the background). */
export async function findNote(page, base, title, timeoutMs = 30_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const found = await page.evaluate(async ({ base, title }) => {
      const response = await fetch(base + '/api/world-memory/objects?' + new URLSearchParams({ query: title, limit: '10' }), { credentials: 'same-origin', cache: 'no-store' });
      const body = response.ok ? await response.json() : {};
      return (body.objects || []).find(object => object.displayLabel === title)?.id || null;
    }, { base, title });
    if (found) return found;
    if (Date.now() > until) throw Error('The saved note was not found in Memory within ' + timeoutMs / 1000 + ' s.');
    await new Promise(resolve => setTimeout(resolve, 700));
  }
}

export async function readRetainedNote(page, base, ref) {
  const note = await page.evaluate(async ({base, ref}) => {
    const response = await fetch(base + '/api/world-memory/notepad/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({recordId: ref.id, sourceId: ref.sourceId, namespace: ref.namespace, pin: ref.pin}) });
    const value = await response.json();
    if (!response.ok) throw Error('Open retained note: ' + response.status);
    const payload = value.payload.feature ? value.payload : value.payload.data;
    return { id: value.header.recordId, noteId: value.header.noteId, pin: value.header.pin, title: payload.content.title, body: payload.content.body };
  }, {base, ref});
  assert.equal(note.id, ref.id); assert.equal(note.noteId, ref.noteId); assert.equal(note.pin, ref.pin);
  assert.equal(note.title, ref.title); assert.equal(note.body, NOTE_BODY);
  return note;
}

// Activate ONLY the archive's verified files into another disposable profile.
export async function prepareRestoredProfile(sourceProfile, targetProfile, receipt) {
  const root = path.join(sourceProfile, 'data', 'memory-recoveries');
  const recovery = path.dirname(receipt.databasePath);
  assert.equal(path.dirname(recovery), root);
  assert.notEqual(sourceProfile, targetProfile);
  assert.equal(receipt.worldMemoryRoot, path.join(recovery, 'world-memory'));
  const target = path.join(targetProfile, 'data');
  await fs.mkdir(target, { recursive: true });
  await fs.copyFile(receipt.databasePath, path.join(target, 'workspace.sqlite'));
  await fs.cp(receipt.worldMemoryRoot, path.join(target, 'world-memory'), { recursive: true });
  if (receipt.includesWorkspaceKey) await fs.copyFile(path.join(recovery, 'workspace-vault.key'), path.join(target, 'workspace-vault.key'));
  if (receipt.largeOriginalsRoot) {
    assert.equal(path.dirname(receipt.largeOriginalsRoot), recovery);
    await fs.cp(receipt.largeOriginalsRoot, path.join(target, path.basename(receipt.largeOriginalsRoot)), { recursive: true });
  }
}

export async function saveFindBackup(page, base) {
  const result = {}, title = 'Platform round trip ' + Math.random().toString(36).slice(2, 10);
  result.title = title; result.body = NOTE_BODY;
  await step(result, 'saveNote', async () => {
    await page.goto(base + '/dashboard/notepad');
    await page.locator('.notepad-new').getByRole('button', { name: 'Note', exact: true }).click({ timeout: 20_000 });
    await page.getByPlaceholder('Note title').fill(title);
    await page.getByPlaceholder(/Write here, or paste/).fill(NOTE_BODY);
    await page.getByRole('button', { name: 'Save to Memory', exact: true }).click();
    await page.getByText('Saved to Unified Memory as a note.').waitFor({ timeout: 30_000 });
  });
  await step(result, 'findInMemory', async () => {
    const id = await findNote(page, base, title);
    const ref = await page.evaluate(async ({base,title}) => {
      const note = JSON.parse(localStorage.getItem('gods-eye-notepad-store')).state.notes.find(note => note.title === title);
      const response = await fetch(base + '/api/world-memory/notepad/scope?noteId=' + encodeURIComponent(note.id));
      const value = await response.json();
      if (!response.ok || value.state !== 'available') throw Error('Retained note scope unavailable');
      return { id: value.header.recordId, noteId: note.id, sourceId: value.header.sourceId, namespace: value.header.namespace, pin: value.header.pin, title };
    }, {base,title});
    assert.equal(id, ref.id);
    await readRetainedNote(page, base, ref);
    return ref;
  });
  await step(result, 'findInUnifiedFiles', async () => {
    await page.goto(base + '/dashboard/files');
    const search = page.getByRole('searchbox').or(page.getByPlaceholder(/search/i)).first();
    await search.fill(title); await search.press('Enter');
    await page.getByText(title, { exact: true }).first().waitFor({ timeout: 20_000 });
  });
  await step(result, 'backupAndVerifiedRestore', () => page.evaluate(async ({ base, passphrase }) => {
    const prepared = await fetch(base + '/api/world-memory/recovery/export', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passphrase }) });
    const receipt = await prepared.json(); if (!prepared.ok) throw Error('export: ' + (receipt.error || prepared.status));
    const download = await fetch(base + receipt.downloadUrl, { credentials: 'same-origin', cache: 'no-store' });
    if (!download.ok) throw Error('download: ' + download.status);
    const archive = await download.blob();
    if (archive.size !== receipt.bytes) throw Error('Archive byte length differs from export receipt');
    const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await archive.arrayBuffer()))].map(value => value.toString(16).padStart(2, '0')).join('');
    if (digest !== receipt.sha256) throw Error('Downloaded archive digest differs from export receipt');
    const verified = await fetch(base + '/api/world-memory/recovery/verify', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/octet-stream', 'X-Memory-Passphrase': encodeURIComponent(passphrase) }, body: archive });
    const restored = await verified.json(); if (!verified.ok) throw Error('verify: ' + (restored.error || verified.status));
    const recovery = restored.receipt;
    for (const key of ['schema', 'databaseBytes', 'coverage', 'originals', 'includesWorkspaceKey']) {
      if (JSON.stringify(receipt[key]) !== JSON.stringify(recovery[key])) throw Error('Recovery differs from export: ' + key);
    }
    for (const key of ['largeOriginals', 'largeOriginalsNotIncluded', 'omittedTables']) {
      if (JSON.stringify(receipt[key]) !== JSON.stringify(recovery[key])) throw Error('Recovery differs from export: ' + key);
    }
    if (!recovery.coverage || !recovery.counts?.intel_world_memory_objects || !recovery.counts?.intel_world_memory_payloads) throw Error('Recovery is missing expected object/payload coverage');
    return { archiveBytes: archive.size, restoredCounts: recovery.counts, coverage: recovery.coverage, recovery };
  }, { base, passphrase: PASSPHRASE }));
  return result;
}
