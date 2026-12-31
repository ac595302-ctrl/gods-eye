import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readBootstrapComposition } from './bootstrapComposition';
// F-028 (7 Dec 2026): the data packet routes are retired. They had no caller in the app or its scripts, and the Memory
// adapter contracts are the configurable adapter. The packet store module stays (inert, tested on its own) so its data
// file remains readable for recovery; the server no longer mounts it or opens its file at start-up.
const mounts = fs.readFileSync('src/server/bootstrap/mountFeatureRoutes.ts', 'utf8');
assert.equal(/registerDataPacketRoutes|dataPacketRoutes|getDataPacketStore/.test(mounts), false, 'the server does not mount the packet routes');
assert.equal(readBootstrapComposition().includes('registerDataPacketRoutes'), false);
const callers: string[] = [];
const walk = (dir: string) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (file !== path.join('src', 'platform', 'data-plane', 'server')) walk(file); continue; }
    if (/\.(ts|tsx|mjs|cjs)$/.test(entry.name) && /\/api\/data-packets|registerDataPacketRoutes|getDataPacketStore\(/.test(fs.readFileSync(file, 'utf8'))) callers.push(file);
  }
};
walk('src');
assert.deepEqual(callers, [], 'nothing in the app calls the retired routes or opens the packet store');
const { DataPacketStore } = await import('../src/platform/data-plane/server/dataPacketStore');
assert.equal(typeof DataPacketStore, 'function', 'the store module stays for recovery');
console.log('dataPacketRoutesRetired: not mounted, no caller, store module kept');
