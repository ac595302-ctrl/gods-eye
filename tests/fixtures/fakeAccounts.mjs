import { createHash } from 'node:crypto';

/** Google Drive and OneDrive as they answer an app, in memory (22 Dec 2026): invented files, no network, no account. Only
 * what the app uses of the two public interfaces, with their own rules: versions, ranges, chosen files, locked files. */
const json = (body, status = 200, headers = {}) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const md5 = bytes => createHash('md5').update(bytes).digest('hex');
const ONLINE = /^application\/vnd\.google-apps\./;

export class FakeAccounts {
  constructor({ now = () => 1_800_000_000_000 } = {}) {
    this.now = now; this.google = new Map(); this.onedrive = new Map(); this.sessions = new Map(); this.calls = []; this.troubles = [];
    this.tokens = { google: { access: 'google-access-1', refresh: 'google-refresh-1', dead: false }, microsoft: { access: 'ms-access-1', refresh: 'ms-refresh-1', dead: false } };
    this.codes = new Map(); this.n = 1; this.who = { google: 'ana@example.test', microsoft: { id: 'driveA', name: 'ben@example.test' } };
    this.fetch = this.fetch.bind(this);
  }
  /** The next calls to such an address go wrong: a status with headers, 'offline', or a function that may do anything. */
  trouble(match, ...answers) { this.troubles.push({ match, answers }); }
  addGoogle(id, file) { this.google.set(id, { id, chosen: true, trashed: false, canEdit: true, comments: 0, parents: ['folder-1'], versions: [{ id: `rev-${this.n++}`, by: 'Ana', bytes: file.bytes }], ...file }); return this.google.get(id); }
  addOneDrive(id, file) { this.onedrive.set(id, { id, drive: 'driveA', tag: this.n++, by: 'Ben', parent: 'root', ...file }); return this.onedrive.get(id); }
  /** Another person saves. */
  change(file, bytes, by = 'Cleo') { file.bytes = bytes; if (file.versions) { file.versions.push({ id: `rev-${this.n++}`, by, bytes }); file.at = this.n++; } else { file.tag = this.n++; } file.by = by; }

  async fetch(input, init = {}) {
    const url = new URL(String(input)), method = init.method ?? 'GET', headers = new Headers(init.headers), body = init.body === undefined ? null : init.body instanceof Uint8Array ? Buffer.from(init.body) : String(init.body);
    if (init.signal?.aborted) throw init.signal.reason;
    this.calls.push({ url: url.href, method, authorization: headers.get('authorization'), range: headers.get('content-range'), ifMatch: headers.get('if-match') });
    const bad = this.troubles.find(item => item.match.test(`${method} ${url.href}`));
    if (bad) {
      const answer = bad.answers.shift(); if (!bad.answers.length) this.troubles.splice(this.troubles.indexOf(bad), 1);
      if (answer === 'offline') throw new TypeError('fetch failed');
      if (answer === 'arrives, then offline') { await this.answer(url, method, headers, body); throw new TypeError('fetch failed'); }
      if (typeof answer === 'function') { const made = await answer({ url, method, headers, body, go: () => this.answer(url, method, headers, body) }); if (made) return made; }
      else return json(answer.body ?? { error: { message: 'busy' } }, answer.status, answer.headers);
    }
    return this.answer(url, method, headers, body);
  }
  answer(url, method, headers, body) {
    if (url.hostname === 'oauth2.googleapis.com') return this.sign('google', new URLSearchParams(body));
    if (url.hostname === 'login.microsoftonline.com') return this.sign('microsoft', new URLSearchParams(body));
    if (url.hostname === 'www.googleapis.com') return this.drive(url, method, headers, body);
    if (url.hostname === 'graph.microsoft.com') return this.graph(url, method, headers, body);
    if (url.hostname === 'upload.example.test') return this.msUpload(url, method, headers, body);
    return json({ error: { message: `not in this test: ${url.hostname}` } }, 599);
  }
  sign(which, form) {
    const token = this.tokens[which];
    if (token.dead) return json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400);
    if (which === 'google' && form.get('client_secret') !== 'google-secret' || which === 'microsoft' && form.has('client_secret')) return json({ error: 'invalid_client' }, 401);
    if (form.get('grant_type') === 'refresh_token') { if (form.get('refresh_token') !== token.refresh) return json({ error: 'invalid_grant' }, 400); }
    else {
      const asked = this.codes.get(form.get('code')); this.codes.delete(form.get('code'));
      if (!asked || asked.challenge !== createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') || asked.redirect !== form.get('redirect_uri')) return json({ error: 'invalid_grant' }, 400);
    }
    const renewed = form.get('grant_type') === 'refresh_token';
    token.access = `${which}-access-${this.n++}`; if (which === 'microsoft') token.refresh = `ms-refresh-${this.n++}`;
    return json({ access_token: token.access, ...(which === 'microsoft' || !renewed ? { refresh_token: token.refresh } : {}), expires_in: 3600, scope: which === 'google' ? 'https://www.googleapis.com/auth/drive.file' : 'Files.ReadWrite offline_access', token_type: 'Bearer' });
  }
  /** What the person's browser does with the address: signs in, chooses, and comes back. */
  browse(address, { choose, deny } = {}) {
    const url = new URL(address), q = url.searchParams, code = `code-${this.n++}`, back = new URL(q.get('redirect_uri'));
    this.codes.set(code, { challenge: q.get('code_challenge'), redirect: q.get('redirect_uri') });
    back.searchParams.set('state', q.get('state'));
    if (deny) { back.searchParams.set('error', 'access_denied'); return back.href; }
    back.searchParams.set('code', code);
    if (choose) { this.google.get(choose).chosen = true; back.searchParams.set('picked_file_ids', choose); }
    return back.href;
  }

  about(file) {
    const last = file.versions[file.versions.length - 1], online = ONLINE.test(file.mimeType);
    return { id: file.id, name: file.name, mimeType: file.mimeType, trashed: file.trashed, modifiedTime: new Date(1_700_000_000_000 + (file.at ?? 0) * 1000).toISOString(), webViewLink: `https://drive.example.test/${file.id}`, parents: file.parents, capabilities: { canEdit: file.canEdit, canDownload: true },
      lastModifyingUser: { displayName: last.by, me: last.by === 'Ana' }, ...(file.locked ? { contentRestrictions: [{ readOnly: true }] } : {}), ...(online ? {} : { headRevisionId: last.id, md5Checksum: md5(file.bytes), size: String(file.bytes.length) }) };
  }
  drive(url, method, headers, body) {
    const upload = url.searchParams.get('upload_id');
    if (upload) return this.googleUpload(upload, headers, body);
    if (headers.get('authorization') !== `Bearer ${this.tokens.google.access}`) return json({ error: { code: 401, message: 'Invalid Credentials' } }, 401);
    if (url.pathname.endsWith('/about')) return json({ user: { emailAddress: this.who.google } });
    const [, id, step] = /\/files\/([^/]+)(?:\/(\w+))?$/.exec(url.pathname) ?? [], file = id && this.google.get(decodeURIComponent(id));
    if (id && (!file || !file.chosen)) return json({ error: { code: 404, message: 'File not found', errors: [{ reason: 'notFound' }] } }, 404);
    if (url.pathname.startsWith('/upload/')) {
      const about = JSON.parse(body || '{}');
      if (method === 'PATCH' && !file.canEdit) return json({ error: { code: 403, message: 'no edit', errors: [{ reason: 'insufficientFilePermissions' }] } }, 403);
      if (method === 'POST' && about.parents?.some(parent => parent === 'folder-closed')) return json({ error: { code: 404, message: 'File not found: folder-closed', errors: [{ reason: 'notFound' }] } }, 404);
      const key = `up-${this.n++}`; this.sessions.set(key, { file: file ?? null, about, total: Number(headers.get('x-upload-content-length')), form: headers.get('x-upload-content-type'), parts: Buffer.alloc(0) });
      return new Response(null, { status: 200, headers: { location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${key}` } });
    }
    if (!id) { const words = /name contains '([^']*)'/.exec(url.searchParams.get('q') ?? '')?.[1]?.toLowerCase() ?? ''; return json({ files: [...this.google.values()].filter(item => item.chosen && !item.trashed && item.name.toLowerCase().includes(words)).map(item => this.about(item)) }); }
    if (step === 'comments') return json({ comments: Array.from({ length: file.comments }, (_, n) => ({ id: String(n) })) });
    if (step === 'revisions') return json({ revisions: file.versions.map(item => ({ id: item.id, lastModifyingUser: { displayName: item.by } })) });
    if (step === 'export') return new Response(file.bytes);
    return url.searchParams.get('alt') === 'media' ? new Response(file.bytes) : json(this.about(file));
  }
  googleUpload(key, headers, body) {
    const session = this.sessions.get(key), range = headers.get('content-range') ?? '';
    if (!session) return json({ error: { message: 'gone' } }, 404);
    if (session.done) return json(session.done);
    const [, from, to] = /bytes (\d+)-(\d+)\//.exec(range) ?? [];
    if (from !== undefined && Number(from) === session.parts.length) session.parts = Buffer.concat([session.parts, body.subarray(0, Number(to) - Number(from) + 1)]);
    if (session.parts.length < session.total) return new Response(null, { status: 308, headers: session.parts.length ? { range: `bytes=0-${session.parts.length - 1}` } : {} });
    let { file } = session;
    if (!file) { file = this.addGoogle(`made-${this.n++}-by-this-app`, { name: session.about.name, mimeType: session.about.mimeType, bytes: session.parts, parents: session.about.parents ?? ['root'] }); }
    else { file.bytes = session.parts; file.versions.push({ id: `rev-${this.n++}`, by: 'Ana', bytes: session.parts }); file.at = this.n++; }
    session.done = this.about(file);
    return json(session.done);
  }

  item(file) { return { id: file.id, name: file.name, webUrl: `https://onedrive.example.test/${file.id}`, parentReference: { driveId: file.drive, id: file.parent }, lastModifiedDateTime: '2026-12-20T10:00:00Z', lastModifiedBy: { user: { displayName: file.by } }, ...(file.folder ? { folder: { childCount: 1 } } : { file: { mimeType: 'x' }, size: file.bytes.length, cTag: `"c:{${file.id}},${file.tag}"` }) }; }
  graph(url, method, headers, body) {
    if (headers.get('authorization') !== `Bearer ${this.tokens.microsoft.access}`) return json({ error: { code: 'InvalidAuthenticationToken', message: 'expired' } }, 401);
    const at = decodeURIComponent(url.pathname.replace(/^\/v1\.0/, ''));
    if (at === '/me/drive') return json({ id: this.who.microsoft.id, owner: { user: { email: this.who.microsoft.name } } });
    const listed = parent => json({ value: [...this.onedrive.values()].filter(file => file.parent === parent).map(file => this.item(file)) });
    if (at === '/me/drive/root/children') return listed('root');
    const search = /\/root\/search\(q='(.*)'\)$/.exec(at); if (search) return json({ value: [...this.onedrive.values()].filter(file => file.name.toLowerCase().includes(search[1].toLowerCase())).map(file => this.item(file)) });
    const made = /^\/drives\/[^/]+\/items\/([^/:]+):\/(.+):\/createUploadSession$/.exec(at);
    const [, id, step] = /^\/drives\/[^/]+\/items\/([^/:]+)(?:\/(\w+))?$/.exec(at) ?? [], file = this.onedrive.get(id);
    if (made || step === 'createUploadSession') {
      if (file?.readOnly) return json({ error: { code: 'accessDenied', message: 'no' } }, 403);
      if (file?.locked) return json({ error: { code: 'resourceLocked', message: 'locked' } }, 423);
      if (file && headers.get('if-match') !== this.item(file).cTag) return json({ error: { code: 'resourceModified', message: 'etag' } }, 412);
      const key = `ms-${this.n++}`; this.sessions.set(key, { file: file ?? null, name: made?.[2], parent: made?.[1], parts: Buffer.alloc(0) });
      return json({ uploadUrl: `https://upload.example.test/${key}`, expirationDateTime: '2030-01-01T00:00:00Z' });
    }
    if (!file) return json({ error: { code: 'itemNotFound', message: 'gone' } }, 404);
    if (step === 'children') return listed(id);
    return step === 'content' ? new Response(file.bytes) : json(this.item(file));
  }
  msUpload(url, method, headers, body) {
    const key = url.pathname.slice(1), session = this.sessions.get(key);
    if (headers.get('authorization')) return json({ error: { message: 'the sign-in does not belong here' } }, 401);
    if (!session) return json({ error: { code: 'itemNotFound', message: 'gone' } }, 404);
    if (method === 'DELETE') { this.sessions.delete(key); return new Response(null, { status: 204 }); }
    if (method === 'GET') return json({ nextExpectedRanges: [`${session.parts.length}-`] });
    const [, from, to, total] = /bytes (\d+)-(\d+)\/(\d+)/.exec(headers.get('content-range') ?? '').map(Number);
    if (from !== session.parts.length) return json({ error: { code: 'invalidRange' } }, 416);
    session.parts = Buffer.concat([session.parts, body.subarray(0, to - from + 1)]);
    if (session.parts.length < total) return json({ nextExpectedRanges: [`${session.parts.length}-`] }, 202);
    this.sessions.delete(key);
    let { file } = session;
    if (file) { file.bytes = session.parts; file.tag = this.n++; file.by = 'Ben'; }
    else { const names = [...this.onedrive.values()].map(item => item.name), name = names.includes(session.name) ? session.name.replace(/(\.\w+)$/, ' 1$1') : session.name; file = this.addOneDrive(`made${this.n++}`, { name, bytes: session.parts, parent: session.parent }); }
    return json(this.item(file), 201);
  }
}
