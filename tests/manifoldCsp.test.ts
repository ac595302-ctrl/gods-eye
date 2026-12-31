import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {manifoldCspSource} from '../scripts/manifoldCsp.mjs';
const require=createRequire(import.meta.url),loader=require.resolve('manifold-3d'),original=await fs.readFile(loader,'utf8');
assert.throws(()=>manifoldCspSource(original+'\n'),'a package update must trigger explicit adapter review');
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'ge-manifold-csp-'));
try{
 await fs.writeFile(path.join(temp,'manifold.mjs'),manifoldCspSource(original));
 const test=`import assert from 'node:assert/strict';import fs from 'node:fs';import Module from './manifold.mjs';
 assert.throws(()=>new Function('return 1'),'JS string execution really is denied');
 const wasm=await Module({wasmBinary:fs.readFileSync(${JSON.stringify(path.join(path.dirname(loader),'manifold.wasm'))})});wasm.setup();
 const a=wasm.Manifold.cube([1,1,1],true),b=a.translate([3.2,0,0]),together=wasm.Manifold.union([a,b]);
 assert.ok(Math.abs(together.volume()-2)<1e-8);assert.equal(together.status(),'NoError');
 const warped=a.warp(p=>{p[0]+=2;});assert.ok(Math.abs(warped.volume()-1)<1e-8);
 const properties=a.setProperties(3,(out,p)=>{out[0]=p[0];out[1]=.25;out[2]=.5;});assert.equal(properties.getMesh().numProp,6);
 const section=wasm.CrossSection.circle(1,64),extruded=section.extrude(2);assert.ok(extruded.volume()>6);
 assert.throws(()=>new wasm.Manifold(),'constructor argument checks still apply');
 for(const obj of [a,b,together,warped,properties,section,extruded])obj.delete();console.log('Static Embind conversions, callbacks, exports and destructors pass with JS code generation denied.');`;
 await fs.writeFile(path.join(temp,'check.mjs'),test);
 const output=execFileSync(process.execPath,['--disallow-code-generation-from-strings',path.join(temp,'check.mjs')],{encoding:'utf8',timeout:30000});console.log(output.trim());
}finally{await fs.rm(temp,{recursive:true,force:true});}
