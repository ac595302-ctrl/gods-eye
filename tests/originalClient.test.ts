import assert from 'node:assert/strict';

// The window's side of saving into the original file (22 Dec 2026): a document that is not saved into its file says why,
// a question without an answer is asked again, and a file from an account is linked by the account, never by a path.
const paths = new Map<File, string>(), answers: Array<() => Response> = [], asked: Array<{ url: string; method: string; body: any }> = [];
Object.assign(globalThis, { window: globalThis, desktopFiles: { pathForFile: (file: File) => paths.get(file) ?? '' } });
globalThis.fetch = (async (url: string, init: RequestInit = {}) => { asked.push({ url: String(url), method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : null }); const answer = answers.shift(); if (!answer) throw new TypeError('no answer'); return answer(); }) as typeof fetch;
const { cameFromAccount, linkOpenedFile, onlyHere, originalView, readOriginalView, saveToOriginal, OriginalProblem } = await import('../src/platform/studio/originals/client/originalClient');
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const file = (name: string, path = '') => { const made = new File(['x'], name); if (path) paths.set(made, path); return made; };
const doc = (id: string) => ({ id, source: { sha256: 'a'.repeat(64) } });

// Linked: the line has nothing to say. Refused: it says why, and at every Save.
answers.push(json({ provider: 'file', name: 'a.docx', version: '1', canUndo: false }));
await linkOpenedFile('document', file('a.docx', '/files/a.docx'), doc('one'), []);
assert.equal(originalView('one')?.name, 'a.docx'); assert.equal(asked[0].body.path, '/files/a.docx'); assert.equal(asked[0].body.provider, undefined);
answers.push(json({ error: 'The file was changed since it was opened. Open it again.' }, 409));
await linkOpenedFile('document', file('b.docx', '/files/b.docx'), doc('two'), []);
assert.deepEqual(onlyHere('two', { name: 'b.docx' }), { text: 'Save keeps this in the app only. The file was changed since it was opened. Open it again.', again: true });
// Opened again, and it can be linked: the old reason is gone.
answers.push(json({ provider: 'file', name: 'b.docx', version: '1', canUndo: false }));
await linkOpenedFile('document', file('b.docx', '/files/b.docx'), doc('two'), []); assert.equal(onlyHere('two', { name: 'b.docx' })?.again, false);
// A kind that is opened but not written back, a document from before the link, one that never was a file, and the browser.
assert.match(onlyHere('three', { name: 'slides.odp' })!.text, /does not write \.odp files back/); assert.match(onlyHere('three', { name: 'old.docx' })!.text, /Open old\.docx again/);
assert.equal(onlyHere('three', undefined), null); const was = (globalThis as any).desktopFiles; (globalThis as any).desktopFiles = undefined; assert.equal(onlyHere('three', { name: 'old.docx' }), null); (globalThis as any).desktopFiles = was;
const count = asked.length; await linkOpenedFile('document', file('slides.odp', '/files/slides.odp'), doc('four'), []); await linkOpenedFile('sheet', file('a.docx', '/files/a.docx'), doc('four'), []); await linkOpenedFile('document', file('nowhere.docx'), doc('four'), []);
assert.equal(asked.length, count, 'nothing is asked for a file that cannot be linked');

// What a document is linked to: two askers share one question, no answer is asked again, and an answer is kept.
await assert.rejects(Promise.all([readOriginalView('five'), readOriginalView('five')])); assert.equal(asked.length, count + 1);
answers.push(json({ error: 'busy' }, 503)); await assert.rejects(readOriginalView('five'), /busy/);
answers.push(json(null)); await readOriginalView('five'); await readOriginalView('five'); assert.equal(originalView('five'), null); assert.equal(asked.length, count + 3);

// A file from an account: the account is named, no path leaves the window, and its code reaches the screen.
const chosen = file('Quay.docx', '/private/place'); cameFromAccount(chosen, 'google'); answers.push(json({ provider: 'google', name: 'Quay', version: 'r:1', canUndo: false }));
await linkOpenedFile('document', chosen, doc('six'), []); assert.deepEqual([asked.at(-1)!.body.provider, asked.at(-1)!.body.path], ['google', undefined]);
answers.push(json({ error: 'Google Drive asks you to sign in again. Your work is kept.', code: 'sign_in' }, 409));
await assert.rejects(saveToOriginal(doc('six') as never, [], undefined), problem => problem instanceof OriginalProblem && problem.code === 'sign_in');
console.log('A document that is not saved into its file says why, and a question without an answer is asked again.');
