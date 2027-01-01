import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createUpdateCheck } = require('../desktop/updateCheck.cjs');
const { download, replace, platformKind, repo } = require('../desktop/desktopInstaller.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-update-'));
try {
  const version = '0.1.0-preview.10';
  let calls = 0;
  const updates = createUpdateCheck({
    currentVersion: '0.1.0-preview.4', repository: repo, preferencesFile: path.join(dir,'prefs'),
    fetchImpl: async (url:string, init:RequestInit) => {
      assert.ok(url.endsWith('/releases?per_page=10'));
      if (calls++) {
        assert.equal(new Headers(init.headers).get('If-None-Match'), 'test');
        return new Response(null,{status:304});
      }
      return Response.json([{tag_name:'v1.0.0',draft:true},{tag_name:'v0.1.0-preview.9'},
        {tag_name:'v'+version,prerelease:true},{tag_name:'v1.0.0-alpha'}],{headers:{etag:'test'}});
    },
  });
  const check = updates.check();
  assert.equal(updates.check(),check);
  assert.equal((await check).version,version);
  assert.equal((await updates.check()).version,version);
  assert.equal(calls,1);
  updates.setAutomatic(false);
  assert.equal((await updates.check()).state,'disabled');
  assert.equal((await updates.check({manual:true})).version,version);
  assert.equal(calls,2);
  assert.equal(platformKind('darwin','x64'),null);
  assert.equal(platformKind('linux','x64','/app.AppImage'),'portable');
  const {privateKey,publicKey} = generateKeyPairSync('ed25519');
  const data = Buffer.from('synthetic payload');
  const hash = createHash('sha256').update(data).digest('hex');
  const manifest = Buffer.from(['mac-arm64.dmg','win-x64.exe','linux-x86_64.AppImage','linux-amd64.deb']
    .map(s=>hash+'  GodsEye-Preview-'+version+'-'+s+'\n').join(''));
  const signature = sign(null,manifest,privateKey);
  let payload = data;
  const request = async (url:string) => {
    if(url.endsWith('.sig')) return new Response(new Uint8Array(signature));
    if(url.endsWith('.txt')) return new Response(new Uint8Array(manifest));
    return new Response(new Uint8Array(payload), {headers:{'content-length':String(payload.length)}});
  };
  const options = {dir,version,key:publicKey,progress:()=>{},request,kind:'mac'};
  await assert.rejects(download({...options,key:undefined}),/signature/);
  await assert.rejects(download({...options,version:'1.0.0'}),/Wrong release/);
  await assert.rejects(download({...options,request:()=>Response.redirect('https://example.org/')}),/host/);
  payload = Buffer.from('corrupted');
  await assert.rejects(download(options),/Checksum/);
  payload=data;
  for(const kind of ['mac','windows','debian','portable']){
    const file=await download({...options,kind});
    assert.deepEqual(fs.readFileSync(file),data);
  }
  const target=path.join(dir,'original'), scratch=fs.mkdtempSync(path.join(dir,'stage-')), next=path.join(scratch,'next');
  fs.writeFileSync(target,'old');
  fs.writeFileSync(next,'new');
  assert.throws(()=>replace({target,next,scratch},()=>{throw Error('relaunch failed');}));
  assert.equal(fs.readFileSync(target,'utf8'),'old');
  replace({target,next,scratch},()=>{});
  assert.equal(fs.readFileSync(target,'utf8'),'new');
} finally {
  fs.rmSync(dir,{recursive:true,force:true});
}
console.log('Launcher preview channel, opt out, caching, signature, transfer and rollback passed.');
