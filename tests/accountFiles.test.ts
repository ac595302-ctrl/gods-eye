import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { FakeAccounts } from './fixtures/fakeAccounts.mjs';

// Files in Google Drive and OneDrive (22 Dec 2026), from the sign-in in the browser to the saved file, against invented
// accounts: same file and link, versions checked, conflicts chosen by the person, and every kind of trouble said in words.
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ge-accounts-')));
process.env.GODS_EYE_DATA_DIR = path.join(home, 'data');
const { registerAccountFileRoutes } = await import('../src/features/external-apps/server/account-files/accountFileRoutes');
const { registerStudioOriginalRoutes } = await import('../src/platform/studio/originals/server/originalRoutes');
const { OriginalService } = await import('../src/platform/studio/originals/server/originalService');
const { OriginalStore } = await import('../src/platform/studio/originals/server/originalStore');
const { OAuthTokenStore } = await import('../src/features/external-apps/server/oauth/oauthTokenStore');
const { openOriginal, patchOriginal } = await import('../src/platform/studio/originals/server/patchOriginal');
const { originalIds } = await import('../src/platform/studio/originals/shared/originalKinds');
const { lossKey } = await import('../src/platform/studio/originals/shared/originalContract');
const { saveDocxFile } = await import('../src/platform/documents/server/docFiles');
const { emptyStudioDocument } = await import('../src/platform/documents/shared/docModel');
type Doc = ReturnType<typeof emptyStudioDocument>;
type Answer = { status: number; body: any; bytes: Buffer; headers: Headers };

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex'), json = (value: unknown) => Buffer.from(JSON.stringify(value));
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const source = emptyStudioDocument('src', 'Harbour');
source.blocks = [{ id: 'a', kind: 'heading', level: 1, runs: [{ text: 'Harbour' }] }, { id: 'b', kind: 'paragraph', runs: [{ text: 'The north quay opened in May.' }] }, { id: 'c', kind: 'paragraph', runs: [{ text: 'Depth is nine metres.' }] }] as Doc['blocks'];
const original = Buffer.from((await saveDocxFile(source)).bytes);
const words = (bytes: Uint8Array) => (openOriginal(Buffer.from(bytes), 'x.docx', 'document', 'x') as Doc).blocks.map(block => ('runs' in block ? block.runs.map(part => part.text).join('') : block.kind)).join(' | ');
const say = (doc: Doc, at: number, value: string) => { (doc.blocks[at] as { runs: Array<{ text: string }> }).runs = [{ text: value }]; };
const edited = async (at: number, value: string) => { const other = structuredClone(source); say(other, at, value); return Buffer.from((await saveDocxFile(other)).bytes); };

const world = new FakeAccounts(), settings: Record<string, string> = {}, waits: number[] = [];
let clock = Date.UTC(2026, 11, 22), foreign = 0;
const store = new OAuthTokenStore(path.join(home, 'tokens.json')), places: Record<string, never> = {};
const run: ConstructorParameters<typeof OriginalService>[2] = async job => {
  const bytes = Buffer.from(job.bytes);
  if (job.operation === 'open-original') { const doc = openOriginal(bytes, job.name, job.kind, job.id, job.ids); return { body: new Uint8Array(json({ doc, ids: originalIds(job.kind, doc) })) }; }
  if (job.operation !== 'patch-original') throw new Error('not used');
  const { bytes: file, ...patched } = await patchOriginal(Buffer.from(job.original), job.name, job.kind, JSON.parse(bytes.toString()), { ids: job.ids });
  return { body: new Uint8Array(file), patched: { ...patched, sha256: sha(file) } };
};
const folder = path.join(home, 'originals'), service = new OriginalService(new OriginalStore(folder), places as never, run, () => ++clock);
const app = express(); let origin = '';
const read: express.RequestHandler = (_req, _res, next) => next(), mutate: express.RequestHandler = (req, res, next) => { if (req.headers['x-test-foreign']) { foreign++; res.status(403).end(); return; } next(); };
registerStudioOriginalRoutes(app, { read, mutate, service: () => service });
registerAccountFileRoutes(app, {
  read, mutate, getEnv: (...names) => names.map(name => settings[name]).find(Boolean), getAppBaseUrl: () => origin, getGoogleRedirectUri: () => `${origin}/auth/google/callback`,
  store, fetcher: world.fetch, now: () => clock, wait: async ms => { waits.push(ms); }, originals: () => service, connect: (provider, place) => { places[provider] = place as never; },
});
app.get('/auth/google/callback', (_req, res) => { res.status(299).send('the other owner of this address'); });
const server = http.createServer(app); await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> => {
  const raw = Buffer.isBuffer(body), response = await fetch(url.startsWith('http') ? url : origin + url, { method, headers: { ...(body === undefined ? {} : { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }), ...headers }, body: body === undefined ? undefined : raw ? new Uint8Array(body) : JSON.stringify(body) });
  const bytes = Buffer.from(await response.arrayBuffer()); let parsed: unknown = null; try { parsed = JSON.parse(bytes.toString()); } catch { /* a file or a page */ }
  return { status: response.status, body: parsed, bytes, headers: response.headers };
};
const AT = '/api/integrations/account-files';
const signIn = async (provider: string, how: { choose?: string; deny?: boolean } = {}) => {
  const start = (await call('POST', `${AT}/${provider}/sign-in`, {})).body as { id: string; url: string };
  assert.deepEqual((await call('GET', `${AT}/sign-in/${start.id}`)).body, { state: 'waiting' });
  const back = world.browse(start.url, how) as string, page = await call('GET', back.replace('localhost', '127.0.0.1'));
  return { start, back, page, told: (await call('GET', `${AT}/sign-in/${start.id}`)).body };
};
/** Opens a file as the window does: the content, a document made from it, and the link. */
const open = async (provider: string, fileId: string, docId: string) => {
  const got = await call('POST', `${AT}/${provider}/open`, { fileId }); assert.equal(got.status, 200, got.bytes.toString().slice(0, 200));
  const name = decodeURIComponent(got.headers.get('x-file-name')!), doc = openOriginal(got.bytes, name, 'document', docId) as Doc;
  const link = await call('PUT', `/api/studio-originals/${docId}`, { kind: 'document', name, ids: originalIds('document', doc), sha256: sha(got.bytes), provider }); assert.equal(link.status, 200, JSON.stringify(link.body));
  return { doc, view: link.body, name };
};
const save = (docId: string, doc: Doc, accept: string[] = [], step = 'save') => call('POST', `/api/studio-originals/${docId}/${step}?accept=${encodeURIComponent(accept.join('|'))}`, json(doc));

try {
  { // Off until the owner fills in the IDs; the words say what is missing and where the account sends the browser back.
    const views = (await call('GET', AT)).body;
    assert.deepEqual([views.google.ready, views.google.connected, views.google.missing], [false, false, ['Google Client ID', 'Google Client Secret']]);
    assert.deepEqual([views.microsoft.ready, views.microsoft.missing, views.microsoft.returnAddress], [false, ['Microsoft Client ID'], 'http://localhost/auth/microsoft/callback']);
    const refused = await call('POST', `${AT}/google/sign-in`, {}); assert.equal(refused.status, 409); assert.equal(refused.body.code, 'not_set_up');
    assert.equal(world.calls.length, 0, 'nothing is asked of an account that is not set up');
    Object.assign(settings, { VITE_GOOGLE_CLIENT_ID: 'google-id', GOOGLE_CLIENT_SECRET: 'google-secret', MICROSOFT_CLIENT_ID: 'ms-id' });
    // Not for an agent key, and not from another page.
    for (const [method, url] of [['GET', AT], ['GET', `${AT}/google/files`], ['POST', `${AT}/google/sign-in`], ['POST', `${AT}/google/open`], ['POST', `${AT}/google/sign-out`]] as const) assert.equal((await call(method, url, method === 'POST' ? {} : undefined, { Authorization: 'Bearer gek_v1.x' })).status, 403);
    for (const [method, url] of [['POST', `${AT}/google/sign-in`], ['POST', `${AT}/google/open`], ['POST', `${AT}/google/sign-out`], ['DELETE', `${AT}/sign-in/x`]] as const) assert.equal((await call(method, url, method === 'POST' ? {} : undefined, { 'x-test-foreign': '1' })).status, 403);
    assert.equal(foreign, 4); assert.equal((await call('POST', `${AT}/dropbox/sign-in`, {})).status, 404);
    assert.equal((await call('GET', `${AT}/google/files`)).body.code, 'sign_in');
  }

  const quay = world.addGoogle('google-file-quay', { name: 'Quay.docx', mimeType: DOCX, bytes: original, chosen: false });
  { // The sign-in: Google's own chooser, the narrow right, a proof key, one use, and no key in any answer.
    const { start, back, page, told } = await signIn('google', { choose: 'google-file-quay' }), q = new URL(start.url).searchParams;
    assert.deepEqual([q.get('scope'), q.get('trigger_onepick'), q.get('prompt'), q.get('include_granted_scopes'), q.get('code_challenge_method')], ['https://www.googleapis.com/auth/drive.file', 'true', 'consent', 'false', 'S256']);
    assert.equal(page.status, 200); assert.match(page.bytes.toString(), /go back to the app/); assert.doesNotMatch(page.bytes.toString(), /access|script|google-file/i);
    assert.deepEqual(told, { state: 'done', fileId: 'google-file-quay', account: 'ana@example.test' });
    assert.equal((await call('GET', back)).status, 299, 'an answer that was used, or is for the other connection, goes on to the other owner');
    assert.equal((await call('GET', `${AT}/sign-in/${start.id}`)).body.state, 'failed');
    const kept = fs.readFileSync(path.join(home, 'tokens.json'), 'utf8'); assert.doesNotMatch(kept, /google-access|google-refresh|ana@/, 'the keys are sealed on the disk');
    assert.ok(store.read()['google-files']); assert.equal(store.read()['google-drive'], undefined, 'the backup connection is not touched');
    const denied = await signIn('google', { deny: true }); assert.equal(denied.page.status, 400); assert.match(denied.told.reason, /not allowed to go on/);
    assert.doesNotMatch(JSON.stringify((await call('GET', AT)).body), /access|refresh/);
  }
  { // Open, save into the same file, undo; nothing is written when nothing changed.
    const listed = (await call('GET', `${AT}/google/files?find=quay`)).body.files; assert.deepEqual(listed.map((item: { name: string }) => item.name), ['Quay.docx']);
    const { doc, view } = await open('google', 'google-file-quay', 'doc-g'); assert.deepEqual([view.provider, view.name, view.webUrl], ['google', 'Quay.docx', 'https://drive.example.test/google-file-quay']);
    const before = quay.versions.length; assert.equal((await save('doc-g', doc)).body.unchanged, true); assert.equal(quay.versions.length, before);
    say(doc, 1, 'The north quay opened in June.');
    const first = (await save('doc-g', doc)).body; assert.deepEqual([first.state, first.view.canUndo, first.notice], ['saved', true, undefined]);
    assert.equal(words(quay.bytes), 'Harbour | The north quay opened in June. | Depth is nine metres.'); assert.equal(quay.versions.length, before + 1);
    assert.equal((await call('POST', '/api/studio-originals/doc-g/undo')).body.state, 'saved'); assert.equal(sha(quay.bytes), sha(original));
    assert.equal((await save('doc-g', doc)).body.state, 'saved');
    // Changed elsewhere: nothing is written; what the file holds can be read, joined and saved.
    world.change(quay, await edited(2, 'Depth is twelve metres.'));
    const changed = (await save('doc-g', doc)).body; assert.deepEqual([changed.state, changed.changedBy], ['changed', 'Cleo']); assert.match(words(quay.bytes), /twelve/);
    const theirs = (await call('POST', '/api/studio-originals/doc-g/theirs')).body; assert.match(JSON.stringify(theirs.theirs.doc), /twelve/); assert.match(JSON.stringify(theirs.base.doc), /June/);
    await call('POST', '/api/studio-originals/doc-g/settle', { version: theirs.version, ids: theirs.theirs.ids });
    const joined = theirs.theirs.doc as Doc; say(joined, 1, 'The north quay opened in June.');
    assert.equal((await save('doc-g', joined)).body.state, 'saved'); assert.match(words(quay.bytes), /June.*twelve/);
    // Somebody saves between the last look and the end of the save: it is said, and Google has their version.
    const mine = structuredClone(joined); say(mine, 2, 'Depth is thirteen metres.'); const other = await edited(1, 'The south quay opened.');
    world.trouble(/PUT .*upload_id/, async ({ go }: { go(): Response }) => { world.change(quay, other); return go(); });
    const raced = (await save('doc-g', mine)).body; assert.equal(raced.state, 'saved'); assert.match(raced.notice, /Cleo saved this file in the same moment/);
    // A change that comes just before the last part stops the save.
    const next = structuredClone(mine); say(next, 2, 'Depth is fourteen metres.');
    world.trouble(/PATCH .*\/upload\//, async ({ go }: { go(): Response }) => { const started = go(); world.change(quay, other); return started; });
    assert.equal((await save('doc-g', next)).body.state, 'changed'); assert.match(words(quay.bytes), /south quay/);
    // Keep mine as a copy: a new file beside it, linked from now on.
    quay.parents = ['folder-closed'];
    const copy = (await save('doc-g', next, [], 'copy')).body; assert.deepEqual([copy.state, copy.view.name], ['saved', 'Quay (my copy).docx']); assert.match(words(quay.bytes), /south quay/);
    const made = [...world.google.values()].find((file: { name: string }) => file.name === 'Quay (my copy).docx') as typeof quay; assert.match(words(made.bytes), /fourteen/); assert.deepEqual(made.parents, ['root']);
  }
  { // A Google Doc: read as Word, written back into the same file, after a clear question that is asked once.
    const online = world.addGoogle('google-doc-harbour', { name: 'Harbour', mimeType: 'application/vnd.google-apps.document', bytes: original, comments: 3 });
    const { doc, name, view } = await open('google', 'google-doc-harbour', 'doc-o'); assert.deepEqual([name, view.name], ['Harbour.docx', 'Harbour']);
    say(doc, 1, 'The north quay opened in July.');
    const asked = (await save('doc-o', doc)).body; assert.equal(asked.state, 'ask'); assert.match(JSON.stringify(asked.losses), /Google Doc: all of it is written again.*3 comments/); assert.equal(sha(online.bytes), sha(original));
    const yes = asked.losses.map(lossKey); assert.equal((await save('doc-o', doc, yes)).body.state, 'saved'); assert.match(words(online.bytes), /July/); assert.equal(online.mimeType, 'application/vnd.google-apps.document');
    say(doc, 2, 'Depth is ten metres.'); assert.equal((await save('doc-o', doc)).body.state, 'saved', 'the same loss is not asked about twice');
    online.comments = 4; say(doc, 2, 'Depth is eleven metres.'); assert.match(JSON.stringify((await save('doc-o', doc)).body.losses), /4 comments/, 'a new comment is asked about');
  }
  { // Read-only, locked, in the trash, gone, full.
    const { doc } = await open('google', 'google-file-quay', 'doc-r'); say(doc, 2, 'Depth is one metre.');
    quay.canEdit = false; let answer = (await save('doc-r', doc)).body; assert.equal(answer.state, 'blocked'); assert.match(answer.reason, /not change it/); quay.canEdit = true;
    quay.locked = true; answer = (await save('doc-r', doc)).body; assert.match(answer.reason, /locked/); quay.locked = false;
    quay.trashed = true; answer = (await save('doc-r', doc)).body; assert.deepEqual([answer.state, answer.missing], ['blocked', true]); assert.match(answer.reason, /trash/); quay.trashed = false;
    quay.chosen = false; answer = (await save('doc-r', doc)).body; assert.deepEqual([answer.state, answer.missing], ['blocked', true]); quay.chosen = true;
    world.trouble(/PATCH .*\/upload\//, { status: 403, body: { error: { code: 403, message: 'full', errors: [{ reason: 'storageQuotaExceeded' }] } } });
    const full = await save('doc-r', doc); assert.equal(full.status, 507); assert.match(full.body.error, /full/);
    // The sign-in ran out: renewed once without a word. Taken back by the person: the button to sign in again.
    world.tokens.google.access = 'ended'; assert.equal((await save('doc-r', doc)).body.state, 'saved');
    clock += 2 * 3600_000; say(doc, 2, 'Depth is two metres.'); assert.equal((await save('doc-r', doc)).body.state, 'saved');
    world.tokens.google.access = 'ended'; world.tokens.google.dead = true; say(doc, 2, 'Depth is three metres.');
    const ended = await save('doc-r', doc); assert.deepEqual([ended.status, ended.body.code], [409, 'sign_in']); assert.match(ended.body.error, /Your work is kept/); world.tokens.google.dead = false;
    await signIn('google'); assert.equal((await save('doc-r', doc)).body.state, 'saved', 'after the sign-in the same save goes through');
    // Another account than the one the file was opened with.
    world.who.google = 'dora@example.test'; await signIn('google'); say(doc, 2, 'Depth is four metres.');
    const wrong = await save('doc-r', doc); assert.equal(wrong.body.code, 'sign_in'); assert.match(wrong.body.error, /ana@example\.test.*dora@example\.test/); world.who.google = 'ana@example.test'; await signIn('google');
    // Offline, busy for a moment, busy for long.
    world.trouble(/GET .*google-file-quay\?/, 'offline', 'offline', 'offline', 'offline'); const offline = await save('doc-r', doc); assert.deepEqual([offline.status, offline.body.code], [503, 'offline']);
    waits.length = 0; world.trouble(/GET .*google-file-quay\?/, { status: 429, headers: { 'Retry-After': '3' } }); assert.equal((await save('doc-r', doc)).body.state, 'saved'); assert.ok(waits.includes(3_000), 'it waits as long as it was asked to');
    say(doc, 2, 'Depth is five metres.'); world.trouble(/GET .*google-file-quay\?/, { status: 429, headers: { 'Retry-After': '600' } });
    const busy = await save('doc-r', doc); assert.deepEqual([busy.status, busy.body.code], [429, 'slow_down']); assert.match(busy.body.error, /10 minutes/);
    // The connection goes away with the last part, but it arrived: the save is a save.
    world.trouble(/PUT .*upload_id/, 'arrives, then offline'); assert.equal((await save('doc-r', doc)).body.state, 'saved'); assert.match(words(quay.bytes), /five/);
    // It goes away for good: the next save knows its own work again.
    say(doc, 2, 'Depth is six metres.'); world.trouble(/PUT .*upload_id/, 'arrives, then offline', 'offline', 'offline', 'offline', 'offline', 'offline'); world.trouble(/GET .*google-file-quay\?/, async () => null, async () => null, async () => null, 'offline', 'offline', 'offline', 'offline');
    const unsure = await save('doc-r', doc); assert.equal(unsure.body.code, 'offline', JSON.stringify(unsure.body)); assert.match(words(quay.bytes), /six/); world.troubles.length = 0;
    const after = (await save('doc-r', doc)).body; assert.deepEqual([after.state, after.unchanged], ['saved', true], 'it is not taken for another person’s change');
  }

  const plan = world.addOneDrive('msplan', { name: 'Plan.docx', bytes: original }); world.addOneDrive('msfolder', { name: 'Reports', folder: true }); world.addOneDrive('msinner', { name: 'Inner.docx', bytes: original, parent: 'msfolder' }); world.addOneDrive('msphoto', { name: 'Photo.jpg', bytes: original });
  { // OneDrive: a public client without a secret, localhost at any port, the list, and a folder.
    const { start, told, back } = await signIn('microsoft'), q = new URL(start.url).searchParams;
    assert.match(back, /^http:\/\/localhost:\d+\/auth\/microsoft\/callback/); assert.deepEqual([q.get('scope'), q.get('code_challenge_method'), q.get('client_secret')], ['Files.ReadWrite offline_access', 'S256', null]);
    assert.deepEqual(told, { state: 'done', account: 'ben@example.test' }); assert.equal((await call('GET', '/auth/microsoft/callback?state=unknown&code=x')).status, 400);
    const top = (await call('GET', `${AT}/microsoft/files`)).body.files; assert.deepEqual(top.map((item: { name: string; kind: string }) => [item.name, item.kind]), [['Reports', 'folder'], ['Plan.docx', 'document']]);
    assert.deepEqual((await call('GET', `${AT}/microsoft/files?folder=${encodeURIComponent(top[0].id)}`)).body.files.map((item: { name: string }) => item.name), ['Inner.docx']);
    assert.deepEqual((await call('GET', `${AT}/microsoft/files?find=plan`)).body.files.map((item: { name: string }) => item.name), ['Plan.docx']);
    const before = world.calls.length; assert.equal((await call('GET', `${AT}/microsoft/files?next=${encodeURIComponent('https://elsewhere.example.test/v1.0/me/drive/x')}`)).status, 502); assert.equal(world.calls.length, before, 'the sign-in goes to Microsoft only');
  }
  { // Save with the version tag, conflict, copy, locked, read-only, renewal, a cut connection, a stopped save.
    const { doc } = await open('microsoft', 'driveA/msplan', 'doc-m'); say(doc, 1, 'The north quay opened in June.');
    const tag = (world.item(plan) as { cTag?: string }).cTag; assert.equal((await save('doc-m', doc)).body.state, 'saved'); assert.match(words(plan.bytes), /June/);
    assert.ok(world.calls.some((item: { ifMatch: string | null }) => item.ifMatch === tag)); assert.ok(world.calls.filter((item: { url: string }) => item.url.includes('upload.example.test')).every((item: { authorization: string | null }) => !item.authorization));
    world.change(plan, await edited(2, 'Depth is twelve metres.')); say(doc, 1, 'The north quay opened in July.');
    const changed = (await save('doc-m', doc)).body; assert.deepEqual([changed.state, changed.changedBy], ['changed', 'Cleo']); assert.match(words(plan.bytes), /twelve/);
    const copy = (await save('doc-m', doc, [], 'copy')).body; assert.deepEqual([copy.state, copy.view.name], ['saved', 'Plan (my copy).docx']);
    const { doc: again } = await open('microsoft', 'driveA/msplan', 'doc-m2'); say(again, 1, 'The north quay opened in August.');
    // Another person saves between the look and the upload: Microsoft itself refuses.
    const other = await edited(1, 'The south quay.'); world.trouble(/POST .*msplan\/createUploadSession/, async ({ go }: { go(): Response }) => { world.change(plan, other); return go(); });
    assert.equal((await save('doc-m2', again)).body.state, 'changed'); assert.match(words(plan.bytes), /south/);
    const { doc: third } = await open('microsoft', 'driveA/msplan', 'doc-m3'); say(third, 1, 'The north quay opened in May again.');
    plan.locked = true; let answer = (await save('doc-m3', third)).body; assert.equal(answer.state, 'blocked'); assert.match(answer.reason, /open or locked/); plan.locked = false;
    plan.readOnly = true; answer = (await save('doc-m3', third)).body; assert.equal(answer.state, 'blocked'); assert.match(answer.reason, /does not let you change/); plan.readOnly = false;
    clock += 2 * 3600_000; const key = store.read()['microsoft-files']!.refreshToken; world.trouble(/PUT .*upload\.example/, 'arrives, then offline');
    assert.equal((await save('doc-m3', third)).body.state, 'saved', 'renewed, and a last part that arrived is a save'); assert.match(words(plan.bytes), /May again/); assert.notEqual(store.read()['microsoft-files']!.refreshToken, key, 'the new renewal key is kept');
    // Stopped by the person in the middle: the file stays, and the half-sent upload is thrown away.
    say(third, 1, 'Never written.'); const held = sha(plan.bytes); world.trouble(/PUT .*upload\.example/, ({ go }: { go(): Response }) => new Promise(done => setTimeout(() => done(go()), 5_000)) as never);
    const stop = new AbortController(), pending = fetch(`${origin}/api/studio-originals/doc-m3/save`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(json(third)), signal: stop.signal }).catch(() => 'stopped');
    const sending = () => world.calls.some((item: { url: string; method: string }, at: number) => at > world.calls.length - 3 && item.method === 'PUT' && item.url.includes('upload.example')); for (let n = 0; n < 200 && !sending(); n++) await new Promise(done => setTimeout(done, 10));
    stop.abort(); assert.equal(await pending, 'stopped'); assert.equal(sha(plan.bytes), held);
    world.onedrive.delete('msplan'); answer = (await save('doc-m3', third)).body; assert.deepEqual([answer.state, answer.missing], ['blocked', true]);
  }
  { // Signing out takes the keys away; the documents stay, and nothing waits on the disk.
    assert.equal((await call('POST', `${AT}/microsoft/sign-out`)).body.connected, false); assert.equal(store.read()['microsoft-files'], undefined); assert.ok(store.read()['google-files']);
    assert.equal((await call('POST', `${AT}/microsoft/open`, { fileId: 'driveA/msinner' })).body.code, 'sign_in');
    assert.deepEqual(fs.readdirSync(path.join(folder, 'opened')), [], 'content waits only until its document is linked');
    // The page cannot link a document to a file that nobody opened.
    assert.equal((await call('PUT', '/api/studio-originals/doc-x', { kind: 'document', name: 'Quay.docx', ids: [], sha256: sha(original), provider: 'google' })).status, 409);
  }
} finally { server.close(); server.closeAllConnections(); fs.rmSync(home, { recursive: true, force: true }); }
console.log('Files in both accounts are opened, saved with their version, and every trouble is said in words.');
