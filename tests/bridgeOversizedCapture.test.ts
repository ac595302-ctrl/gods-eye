import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {referenceOversizedCapture} from '../src/features/unified-memory/runtime/worldMemoryIngestBridge';
import {MEMORY_JOURNAL_LIMITS} from '../src/features/unified-memory/runtime/worldMemoryDeliveryJournal';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';

// F-075: bridge captures over the 2 MiB journal packet bound were rejected
// ("not silently truncated", but not retained either). They now keep their
// complete text as a referenced original; restricted and session-only
// captures keep the explicit rejection.
const retained:{name:string;type:string;text:string}[]=[];
const retain=async(file:File)=>{const text=await file.text();retained.push({name:file.name,type:file.type,text});return {id:'orig-'+retained.length,sha256:'a'.repeat(64),bytes:Buffer.byteLength(text)};};
const body=Array.from({length:30_000},(_,index)=>`Layer record ${index}: `+'detail '.repeat(14)).join('\n')+'\nFINAL-RECORD-MARKER';
const large={id:'wm_world_map_firms_big',title:'NASA FIRMS · Active fire detection layer',sourceApp:'world-map',sourceKind:'geo_location' as const,scopeKey:'world-map-live-layers',sensitivity:'public' as const,
  text:body,chunks:[{text:body.slice(0,10)}],tags:['firms'],labels:[],entities:[],metadata:{layer:'firms'}};
assert.ok(Buffer.byteLength(JSON.stringify(large))>MEMORY_JOURNAL_LIMITS.packetBytes);

const referenced=await referenceOversizedCapture(large as any,retain);
assert.equal(retained.length,1);
assert.deepEqual(JSON.parse(retained[0].text),large,'the original is the complete packet, including independently supplied chunks');
assert.equal(retained[0].type,'application/json');
assert.ok(Buffer.byteLength(JSON.stringify(referenced))<MEMORY_JOURNAL_LIMITS.packetBytes,'the staged reference fits the journal');
assert.equal(referenced.text,body.slice(0,4_000)+'…','the preview contains source text; original receipts stay in metadata');
assert.equal(retained[0].name,'NASA FIRMS · Active fire detection layer.json','attached source uses its readable title');
assert.equal((referenced as any).chunks,undefined);
assert.equal(referenced.metadata?.originalId,'orig-1');
assert.equal((referenced.metadata as any).referencedCapture.producerChunkCount,1);
assert.equal(referenced.metadata?.layer,'firms','producer metadata is kept');
assert.equal(referenced.id,large.id,'source identity is unchanged');

for(const variant of [{...large,sensitivity:'restricted' as const},...(['session','30_days','1_year'] as const).map(retention=>({...large,policy:{retention}})),{...large,policy:{exportPolicy:'prohibited' as const}}]){
  assert.equal(await referenceOversizedCapture(variant as any,retain),variant,'restricted/session captures keep the explicit rejection path');
}
const small={...large,text:'Small capture',chunks:undefined};
assert.equal(await referenceOversizedCapture(small as any,retain),small);
assert.equal(retained.length,1);

// The displayed summary is not necessarily the independently supplied source text.
const chunkOnly={...large,text:'Short summary only',chunks:[{text:body,title:'Independent full passage',metadata:{tail:'CHUNK-METADATA-TAIL'}}]};
await referenceOversizedCapture(chunkOnly as any,retain);
assert.deepEqual(JSON.parse(retained[1].text),chunkOnly,'chunk-only originals survive a short packet.text');
await assert.rejects(referenceOversizedCapture({...large,metadata:{...large.metadata,originalId:'keep-existing-video'}} as any,retain),/has an attached file/);
await assert.rejects(referenceOversizedCapture({...large,metadata:{detail:'x'.repeat(MEMORY_JOURNAL_LIMITS.packetBytes)}} as any,retain),/metadata is too large/);
assert.equal(retained.length,2,'unsupported references and metadata fail before uploading another original');

const replayBodies:string[]=[];
for(const capturedAt of ['2026-10-28T20:00:00.000Z','2026-10-28T20:01:00.000Z']){
  const result=await referenceOversizedCapture({...large,metadata:{...large.metadata,bridge:'client_world_memory_queue_v1',capturedAt,nested:{capturedAt:'source observation'}}} as any,async file=>{
    const text=await file.text();replayBodies.push(text);return {id:'same-content-original',sha256:'b'.repeat(64),bytes:Buffer.byteLength(text)};
  });
  assert.equal(result.metadata?.capturedAt,capturedAt,'delivery receipt remains on the canonical reference');
}
assert.equal(replayBodies[0],replayBodies[1],'unchanged source bytes reuse one content-addressed original despite new receipt times');
assert.equal(JSON.parse(replayBodies[0]).metadata.nested.capturedAt,'source observation','source metadata is retained literally');

// The server keeps the original link on the retained source.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-oversized-capture-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite')) as any;
try{
  const result=store.retainSourceCapture(createWorldMemoryIngressEnvelope(referenced));
  assert.equal(result.result.source.metadata.originalId,'orig-1');
  assert.ok(result.objectId,'the capture also has its canonical record (F-083)');
  console.log('Oversized bridge captures: complete packet/chunks retained; bounded journal reference; policy and existing media preserved.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
