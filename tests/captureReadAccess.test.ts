import assert from 'node:assert/strict';
import {verifyCaptureReadAccess} from '../src/features/neural-map/ui/captureReadAccess';
const capture={originalId:'0b6f2a36-6c3c-4a51-9d1b-2f6f4c1e8a10',sha256:'a'.repeat(64),bytes:900_000_000,name:'Room.ply',format:'ply' as const,splatCount:3_600_000,orient:'y-up' as const};
async function main(){
 const routes:string[]=[];const send=(original:any)=>async(url:any)=>{routes.push(String(url));return Response.json({original:{...original,id:original.originalId}});};
 await verifyCaptureReadAccess([capture],new AbortController().signal,send(capture) as typeof fetch);assert.equal(routes.length,1);assert(!routes[0].includes('/content'),'availability never reads a 900 MB body');
 for(const original of [{...capture,trashedAt:'2026-11-16'},{...capture,sha256:'b'.repeat(64)},{...capture,bytes:1}])await assert.rejects(verifyCaptureReadAccess([capture],new AbortController().signal,send(original) as typeof fetch),/exact original/);
 console.log('Capture read access: metadata-only check, immutable hash/size binding and Trash denial pass.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
