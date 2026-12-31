import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),child=require('node:child_process');
const original=child.execFileSync,calls:Array<[string,string[]]>=[];
const temp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-sign-metadata-')));
const out=path.join(temp,'desktop','out','mac-arm64'),app=path.join(out,"God's Eye Preview.app");fs.mkdirSync(app,{recursive:true});
child.execFileSync=(command:string,args:string[])=>{calls.push([command,args]);return args[0]==='-r'?'com.apple.FinderInfo\ncom.apple.ResourceFork\ncom.apple.quarantine\n':'';};
try{
  const hook=require('../desktop/prepareSigningMetadata.cjs');
  const context={electronPlatformName:'darwin',appOutDir:out,packager:{appInfo:{productFilename:"God's Eye Preview"}}};
  await hook(context);assert.deepEqual(calls,[['xattr',['-r',app]],['xattr',['-dr','com.apple.FinderInfo',app]],['xattr',['-dr','com.apple.ResourceFork',app]]]);
  calls.length=0;await hook({...context,electronPlatformName:'win32'});assert.equal(calls.length,0);
  await assert.rejects(()=>hook({...context,appOutDir:temp}));assert.equal(calls.length,0);
  const alias=path.join(temp,'alias','desktop','out','mac-arm64');fs.mkdirSync(path.dirname(alias),{recursive:true});fs.symlinkSync(out,alias,'dir');await assert.rejects(()=>hook({...context,appOutDir:alias}));assert.equal(calls.length,0);
}finally{child.execFileSync=original;fs.rmSync(temp,{recursive:true,force:true});}
console.log('Signing preparation touches only the owned generated bundle and preserves quarantine/security attributes.');
