import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {publishGraphFile} from '../src/platform/export/graph/publishGraphFile';

const folder=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'graph-writer-')));
try{
  const {dev,ino}=fs.statSync(folder,{bigint:true});
  const dest={location:path.join(folder,'graph.json'),dev:String(dev),ino:String(ino)};
  const bytes=Buffer.from('{"approved":true}');
  const allow=()=>{};
  await assert.rejects(publishGraphFile(dest,'json',bytes,()=>{throw Error('Withdrawn');}),/Withdrawn/);
  assert.deepEqual(fs.readdirSync(folder),[]);
  await assert.rejects(publishGraphFile({...dest,ino:'other'},'json',bytes,allow));
  await assert.rejects(publishGraphFile(dest,'csv',bytes,allow));
  await assert.rejects(publishGraphFile(dest,'json',bytes,()=>fs.writeFileSync(dest.location,'racing file')));
  assert.equal(fs.readFileSync(dest.location,'utf8'),'racing file');
  assert.deepEqual(fs.readdirSync(folder),['graph.json']);
  fs.unlinkSync(dest.location);
  const owner=new AbortController();
  await assert.rejects(publishGraphFile(dest,'json',bytes,allow,owner.signal,async()=>owner.abort()));
  assert.deepEqual(fs.readdirSync(folder),[]);
  const stopped=new AbortController();
  await assert.rejects(publishGraphFile(dest,'json',bytes,()=>stopped.abort(),stopped.signal));
  assert.deepEqual(fs.readdirSync(folder),[],'aborted final proof cannot publish or leave staged data');
  assert.ok(await publishGraphFile(dest,'json',bytes,allow));
  assert.deepEqual(fs.readFileSync(dest.location),bytes);
  await assert.rejects(publishGraphFile(dest,'json',bytes,allow));
  assert.deepEqual(fs.readdirSync(folder),['graph.json']);
}finally{fs.rmSync(folder,{recursive:true,force:true});}
