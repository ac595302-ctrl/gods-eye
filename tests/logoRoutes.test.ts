import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { registerLogoRoutes } from '../src/features/release/server/logoRoutes';
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'logo-route-fixture-'));
const profile = path.join(root, 'profile');
await fs.mkdir(profile);
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3]);
const app = express();
registerLogoRoutes(app, path.resolve('public'), profile);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
try {
  const address = server.address(); assert(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  for (const route of ['/favicon.ico', '/logo-64.png']) {
    const response = await fetch(origin + route);
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-cache');
    assert.match(response.headers.get('content-type') || '', /image\/png/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), await fs.readFile('public/logo-64.png'));
  }
  await fs.writeFile(path.join(profile, 'logo.png'), jpeg);
  const custom = await fetch(origin + '/logo-64.png');
  assert.match(custom.headers.get('content-type') || '', /image\/jpeg/);
  assert.deepEqual(Buffer.from(await custom.arrayBuffer()), jpeg);
  assert.equal((await fetch(origin + '/logo.png', { method: 'POST' })).status, 404);
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  await fs.rm(root, { recursive: true });
}
console.log('Extracted logo routes preserve variants, profile override, MIME/cache headers and methods.');
