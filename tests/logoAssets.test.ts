import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLogoAssetResolver } from '../src/features/release/server/logoAssets';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'ge-logo-fixture-'));
try {
  fs.copyFileSync('public/logo.png',path.join(root,'logo.png'));
  fs.copyFileSync('public/logo-64.png',path.join(root,'logo-64.png'));
  const resolve=createLogoAssetResolver(root);
  assert.equal(resolve(64).filename,path.join(root,'logo-64.png'));
  assert.equal(resolve(1024).filename,path.join(root,'logo.png'));
  fs.writeFileSync(path.join(root,'logo.png'),Buffer.from([0xff,0xd8,0xff,0xe0,0,1,2,3]));
  assert.equal(resolve(64).filename,path.join(root,'logo.png'),'custom upload must not receive stale default variants');
  assert.equal(resolve(64).type,'image/jpeg');
  const overrides = path.join(root, 'profile');
  fs.mkdirSync(overrides);
  const desktopResolve = createLogoAssetResolver(root, overrides);
  assert.equal(desktopResolve(64).filename, path.join(root, 'logo.png'));
  fs.writeFileSync(path.join(overrides, 'logo.png'), Buffer.from('RIFF0000WEBPfixture'));
  assert.equal(desktopResolve(64).filename, path.join(overrides, 'logo.png'));
  assert.equal(desktopResolve(64).type, 'image/webp');
  assert.equal(resolve(64).type, 'image/jpeg', 'Desktop upload leaves installed assets untouched.');
} finally { fs.rmSync(root,{recursive:true}); }
console.log('Default variants and custom logo invalidation/MIME contracts passed.');
