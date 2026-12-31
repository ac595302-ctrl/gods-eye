import assert from 'node:assert/strict';
import express from 'express';
import { registerReleaseStatusRoutes } from '../src/features/release/server/statusRoutes';
import { desktopRequestGuard } from '../src/server/desktopRequestGuard';

const app = express();
app.use((req, _res, next) => {
  Object.assign(req, { requestId: 'fixture-request' });
  next();
});
app.use((req, res, next) => req.path === '/api/health' ? next() : desktopRequestGuard('fixture')(req, res, next));
let ready = true, configured = false, configReads = 0;
registerReleaseStatusRoutes(app, {
  version: 'fixture', isDevelopment: false, uptime: () => 1.6,
  configStatus: () => { configReads++; return { models: { fixture: configured }, search: { fixture: true } }; },
  workspaceReady: () => ready,
  jsonBodyLimitBytes: () => 123456,
});
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
try {
  const address = server.address();
  assert(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const health = await fetch(`${origin}/api/health`).then(r => r.json());
  assert.deepEqual(health, {
    status: 'ok', version: 'fixture', environment: 'production', uptimeSeconds: 2,
    requestId: 'fixture-request', checks: [
      { name: 'config', ok: true, required: true },
      { name: 'workspace-sqlite', ok: true, required: true },
      { name: 'ai', ok: false, required: false },
    ],
  });
  assert.equal(configReads, 1, 'One internally consistent config snapshot per health read.');
  ready = false; configured = true;
  const degraded = await fetch(`${origin}/api/health`).then(r => r.json());
  assert.equal(degraded.status, 'degraded');
  assert.equal(degraded.checks[2].ok, true);
  assert.equal((await fetch(`${origin}/api/config/status`)).status, 401);
  const headers = { 'x-gods-eye-desktop': 'fixture' };
  assert.deepEqual(await fetch(`${origin}/api/config/status`, { headers }).then(r => r.json()), {
    models: { fixture: true }, search: { fixture: true },
  });
  assert.deepEqual(await fetch(`${origin}/api/config/upload-limits`, { headers }).then(r => r.json()), {
    jsonBodyLimitBytes: 123456, parseDocumentMaxBytes: 8_000_000,
  });
  assert.equal((await fetch(`${origin}/api/config/status`, { method: 'POST', headers })).status, 404);
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
console.log('Extracted status routes retain health, config, auth and method contracts.');
