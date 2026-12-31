import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {f22Spec,rubberDuckSpec,softCanopyTreeSpec} from '../src/components/nodeEngine/translators/goldenObjects';
import {nodeSceneSpecSchema,type NodeSceneSpec} from '../src/shared/nodeSceneSpec';

/** Scenes that use none of the clay, sculpt, fit or paint additions (27 Nov 2026) build byte-identical geometry.
 * The hashes in fixtures/nodeGeometry/hashes.json were recorded from a5ac5a3b, before those additions: the golden
 * objects, the lamp the Build eval refines, and the specs real model runs wrote for the eval cases (gas mask included,
 * with its sdf parts). Record again only for a reviewed, intended geometry change: GE_RECORD_GEOMETRY=1. */
// Hashes are per CPU architecture: x64 rounds some trigonometry differently from arm64 in the last bit, so the same
// code builds different bytes there (proved 2 Dec 2026 with one universal Node binary run both ways). hashes.json is
// arm64 (recorded from a5ac5a3b); hashes.x64.json was recorded under x64 from code whose arm64 bytes still equal it.
const here=path.dirname(new URL(import.meta.url).pathname),folder=path.join(here,'fixtures/nodeGeometry'),hashFile=path.join(folder,process.arch==='arm64'?'hashes.json':`hashes.${process.arch}.json`);
const specs:Array<[string,NodeSceneSpec]>=[['golden:rubber-duck',rubberDuckSpec()],['golden:f22',f22Spec()],['golden:soft-canopy-tree',softCanopyTreeSpec()],
 ['eval:lamp-base',nodeSceneSpecSchema.parse(JSON.parse(readFileSync(path.join(here,'buildEval/fixtures/lamp-base.json'),'utf8')))],
 ...readdirSync(folder).filter(name=>name.endsWith('.json')&&!name.startsWith('hashes')).sort().map(name=>[`eval:${name.slice(0,-5)}`,nodeSceneSpecSchema.parse(JSON.parse(readFileSync(path.join(folder,name),'utf8')))] as [string,NodeSceneSpec])];

const digest=(...arrays:Array<ArrayBufferView|undefined>)=>{const hash=createHash('sha256');for(const array of arrays){hash.update(array?'+':'-');if(array)hash.update(new Uint8Array(array.buffer,array.byteOffset,array.byteLength));}return hash.digest('hex').slice(0,24);};
const actual:Record<string,{nodes:number;cloud:string;views:string[]}>={};
for(const [name,spec] of specs){
 const scene=buildSceneFromSpec(spec);
 actual[name]={nodes:scene.cloud!.part.length,cloud:digest(scene.cloud!.part,scene.cloud!.tints,scene.links),
  views:scene.formations.map(view=>digest(view.positions,view.normals,view.hidden,view.shape,view.links))};
}
if(process.env.GE_RECORD_GEOMETRY==='1'){writeFileSync(hashFile,JSON.stringify(actual,null,1)+'\n');console.log(`recorded ${specs.length} scenes`);}
else if(!existsSync(hashFile)){console.log(`Skipped: no geometry hashes recorded for ${process.arch} (${path.basename(hashFile)}). Record them with GE_RECORD_GEOMETRY=1 on code that passes on arm64.`);}
else{
 const expected=JSON.parse(readFileSync(hashFile,'utf8'));
 assert.deepEqual(Object.keys(actual).sort(),Object.keys(expected).sort(),'the same scenes are checked');
 for(const name of Object.keys(expected))assert.deepEqual(actual[name],expected[name],`${name} builds the same geometry as before the clay, sculpt, fit and paint additions`);
 console.log(`node geometry unchanged: ${specs.length} scenes byte-identical`);
}
