import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express, { type Request, type RequestHandler, type Response } from 'express';
import { createDeploymentAccessGuards } from '../src/server/deploymentAccessGuards';
import { createDeploymentSession, DEPLOYMENT_SESSION_COOKIE, resolveDeploymentAuthPolicy } from '../src/server/deploymentAuth';

const local = createDeploymentAccessGuards(resolveDeploymentAuthPolicy({ nodeEnv: 'production', host: '127.0.0.1' }));
const token = 'b4d9e630d1f84a57a3c2f0e8761bd459f8a024ec8b2d4c72';
const remotePolicy = resolveDeploymentAuthPolicy({
  nodeEnv: 'production', host: '0.0.0.0', adminToken: token,
  vaultKey: 'e2d6496cf46b4199ae4b85dbe4e6213fa76e7364ca814933', publicOrigin: 'https://eye.example',
});
const remote = createDeploymentAccessGuards(remotePolicy);

function outcome(guard: RequestHandler, headers: Record<string, string> = {}, address = '127.0.0.1') {
  let status = 0;
  const normalized = { host: '127.0.0.1:3000', ...headers };
  const req = { socket: { remoteAddress: address }, protocol: 'http',
    get: (key: string) => normalized[key.toLowerCase()], header: (key: string) => normalized[key.toLowerCase()] } as unknown as Request;
  const res = { status: (value: number) => { status = value; return res; }, json: () => res } as unknown as Response;
  guard(req, res, () => { status = 200; });
  return status;
}

for (const guard of [local.requireSensitiveRead, local.requireLocalMutation]) {
  assert.equal(outcome(guard, { origin: 'http://127.0.0.1:3000', 'sec-fetch-site': 'same-origin' }), 200);
  assert.equal(outcome(guard, {}, '::ffff:127.0.0.1'), 200);
  assert.equal(outcome(guard, {}, '203.0.113.4'), 403, 'remote transport cannot impersonate localhost');
  assert.equal(outcome(guard, { host: 'attacker.example:3000' }), 403, 'DNS rebinding host is denied');
  assert.equal(outcome(guard, { origin: 'https://attacker.example' }), 403);
  assert.equal(outcome(guard, { origin: 'http://127.0.0.1:4000' }), 403, 'other loopback origin is not same-origin');
  assert.equal(outcome(guard, { 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(outcome(guard, { 'x-forwarded-for': '127.0.0.1' }, '203.0.113.4'), 403);
}
const invalidLocal = createDeploymentAccessGuards({ ...remotePolicy, mode: 'local' });
assert.equal(outcome(invalidLocal.requireSensitiveRead), 403, 'invalid non-loopback local policy fails closed');

for (const guard of [remote.requireSensitiveRead, remote.requireLocalMutation]) {
  assert.equal(outcome(guard), 401, 'even loopback transport does not bypass token deployment');
  assert.equal(outcome(guard, { authorization: `Bearer ${token}` }), 200);
  assert.equal(outcome(guard, { authorization: 'Bearer wrong' }), 401);
}
const cookie = `${DEPLOYMENT_SESSION_COOKIE}=${createDeploymentSession(token, Date.now() + 60_000)}`;
assert.equal(outcome(remote.requireSensitiveRead, { cookie }), 200);
assert.equal(outcome(remote.requireLocalMutation, { cookie }), 401, 'cookie writes retain CSRF requirements');
assert.equal(outcome(remote.requireLocalMutation, { cookie, origin: 'https://eye.example', 'sec-fetch-site': 'same-origin' }), 200);
assert.equal(outcome(remote.requireLocalMutation, { cookie, origin: 'https://attacker.example' }), 401);

// Exercise the exact production guards at HTTP route boundaries, with no real key store or DB.
const app = express();
let writes = 0;
app.get('/api/config/keys', local.requireSensitiveRead, (_req, res) => res.json({ keys: [{ key: 'FIXTURE', configured: true }] }));
app.post('/api/config/keys', local.requireLocalMutation, (_req, res) => { writes++; res.json({ saved: true }); });
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
try {
  const read = await fetch(`${base}/api/config/keys`, { headers: { 'sec-fetch-site': 'same-origin' } });
  assert.equal(read.status, 200);
  assert.deepEqual(await read.json(), { keys: [{ key: 'FIXTURE', configured: true }] });
  assert.equal((await fetch(`${base}/api/config/keys`, { method: 'POST', headers: { origin: base, 'sec-fetch-site': 'same-origin' } })).status, 200);
  assert.equal((await fetch(`${base}/api/config/keys`, { method: 'POST', headers: { origin: 'https://attacker.example' } })).status, 403);
  assert.equal(writes, 1, 'cross-origin rejection occurs before the writer');
} finally {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}
console.log('Deployment access guards passed: production-local HTTP reads/writes, rebinding, transport, token, and session CSRF boundaries.');
