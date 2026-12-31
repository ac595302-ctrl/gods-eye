import assert from 'node:assert/strict';
import { cancelEngineLogin, readEngineStatus, readKeyStatus, saveKeys, startEngineLogin } from '../src/pages/launcherBackend';

// Setup reads and writes through one small module. A saved value must never come back,
// opening Setup must not force engine discovery, and a bad request must not reach the service.
const SECRET = 'sk-synthetic-must-never-return';
const calls: Array<{ url: string; method: string; body?: string }> = [];
let failOpenCode = false;
Object.assign(globalThis, { fetch: async (path: string, init: any = {}) => {
  calls.push({ url: path, method: init.method || 'GET', body: init.body });
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
  if (path === '/api/config/keys' && (init.method || 'GET') === 'GET') return json({ keys: [{ key: 'OPENAI_API_KEY', aliases: ['ALIAS'], group: 'models', label: 'OpenAI', configured: true, value: SECRET }, { key: 'EXA_API_KEY', group: 'search', label: 'Exa', configured: false }], status: { secret: SECRET } });
  if (path === '/api/config/keys') return json({ ok: true, updated: ['OPENAI_API_KEY'], status: { secret: SECRET } });
  if (path === '/api/connectors/research/engines?engine=codex') return json({ engines: [{ id: 'codex', installed: true, authenticated: true, accountLabel: 'operator', models: [{ id: 'a' }, { id: 'b' }], capabilities: { note: SECRET } }, { id: 'other', installed: true }] });
  if (path === '/api/connectors/research/engines?engine=opencode') return failOpenCode ? json({ error: 'OpenCode discovery failed.' }, 500) : json({ engines: [{ id: 'opencode', installed: false, authenticated: false, models: [] }] });
  if (path.endsWith('/login')) return json({ status: 'pending', url: 'https://example.test/sign-in', code: 'ABCD' });
  return json({ error: 'Refused for a synthetic reason.' }, 403);
} });
const backend = { keys: readKeyStatus, saveKeys, engines: readEngineStatus, login: startEngineLogin, cancelLogin: cancelEngineLogin };

const keys = await backend.keys();
assert.deepEqual(keys, [{ key: 'OPENAI_API_KEY', group: 'models', label: 'OpenAI', configured: true }, { key: 'EXA_API_KEY', group: 'search', label: 'Exa', configured: false }], 'reads carry saved or not saved, nothing else');

const saved = await backend.saveKeys({ OPENAI_API_KEY: SECRET });
assert.equal(saved.saved, 1);
assert.equal(JSON.stringify(saved).includes(SECRET), false, 'a save never returns the value it wrote');
assert.equal(JSON.parse(calls.find(call => call.method === 'POST')!.body!).updates.OPENAI_API_KEY, SECRET, 'the value reaches the credential owner');

const before = calls.length;
for (const bad of [{}, { 'bad key': 'x' }, { lower_case: 'x' }, { OPENAI_API_KEY: 7 }, { OPENAI_API_KEY: '   ' }, { OPENAI_API_KEY: 'x'.repeat(8193) }])
  await assert.rejects(backend.saveKeys(bad as any));
assert.equal(calls.length, before, 'invalid input does not reach the service');

const engines = await backend.engines();
assert.deepEqual(engines.map((engine: any) => engine.id), ['codex', 'opencode'], 'only known engines are listed');
assert.equal(engines[0].models, 2);
assert.equal(JSON.stringify(engines).includes(SECRET), false, 'engine detail is an explicit allowlist');
assert.equal(calls.some(call => call.url.includes('refresh=1')), false, 'Setup never forces engine discovery');

failOpenCode = true;
const partial = await backend.engines();
assert.equal(partial[0].authenticated, true, 'one engine failing does not hide the other');
assert.equal(partial[1].error, 'OpenCode discovery failed.', 'the failure stays on its own row');
assert.equal(partial[1].installed, false, 'and offers no sign-in');

await assert.rejects(backend.login('../config/keys'), /Choose Codex or OpenCode/);
const login = await backend.login('codex');
assert.equal(login.status, 'pending');
assert.equal(login.url, 'https://example.test/sign-in');
await assert.rejects(backend.cancelLogin('codex'), /Refused for a synthetic reason/, 'a refusal is reported, not swallowed');
console.log('Launcher Setup is write-only for credentials, allowlists what it reads and never forces engine discovery.');
