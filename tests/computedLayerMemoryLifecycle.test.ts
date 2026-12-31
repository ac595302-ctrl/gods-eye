import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {applyLayerRule,computedLayerCapture,detectLayerColumns,keptLayerFromRecord,MAX_LAYER_ROWS,parseLayerTable,type LayerColumns} from '../src/features/world-map/runtime/computedLayer';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {computedLayerRecordId,newLayerSource} from '../src/features/world-map/runtime/layerSourceIdentity';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
const root=await mkdtemp(path.join(os.tmpdir(),'godseye-layer-lifecycle-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const {WorldMemoryReadService}=await import('../src/platform/memory/server/worldMemoryReadService');
const db=path.join(root,'memory.sqlite');let store=new IntelRuntimeStore(db);
try{
 const text='name,latitude,longitude,value\r\n'+Array.from({length:900},(_,i)=>`Site ${i},27,-82,${i+1}`).join('\r\n')+'\r\n"Unplaced café",bad,-82,900\r\nUnmeasured,27,-82,\r\n';
 const table=parseLayerTable(text,'full-sites.csv'),columns=detectLayerColumns(table) as LayerColumns;
 const rule={measure:3,mode:'value',filters:[],order:'desc'} as const;
 const result=applyLayerRule(table,columns,{...rule,filters:[]});
 assert.equal(result.points.length,900);assert.equal(result.unplaced,1);assert.equal(result.unmeasured,1);
 const capture=computedLayerCapture(table,{...rule,filters:[]},result,'Computed site values');
 assert.equal(capture.input.text,text,'retain exact accepted CSV text including CRLF and unmatched/unplaced rows');
 assert.equal(capture.pointsKept,900,'800 drawn is not a retention limit');assert.equal(capture.points[899].label,'Site 0');
 assert.equal(keptLayerFromRecord(capture)?.points[0].row,899,'restore original row locator, not sorted display index');
 const limitedRule={...rule,filters:[],min:500},limited=applyLayerRule(table,columns,limitedRule);
 const narrowed=computedLayerCapture(table,limitedRule,limited,'Narrowed site values');
 assert.equal(keptLayerFromRecord(narrowed)?.points[0].tone,limited.points[0].tone,'a kept subset does not recolour against a narrower range');
 assert.throws(()=>computedLayerCapture({...table,sample:true},{...rule,filters:[]},result,''),/Example/);
 assert.throws(()=>computedLayerCapture({...table,inputText:undefined},{...rule,filters:[]},result,''),/Original table/);
 // Parsing may be bounded without losing the unread original rows in Memory.
 const oversized='name,latitude,longitude,value\n'+Array.from({length:MAX_LAYER_ROWS+2},(_,i)=>`Unabridged ${i},27,-82,${i+1}`).join('\n')+'\n';
 const bounded=parseLayerTable(oversized,'beyond-parser.csv'),boundedColumns=detectLayerColumns(bounded) as LayerColumns;
 const boundedResult=applyLayerRule(bounded,boundedColumns,{...rule,filters:[]});
 const boundedCapture=computedLayerCapture(bounded,{...rule,filters:[]},boundedResult,'Only parsed rows calculated');
 assert.equal(bounded.rows.length,MAX_LAYER_ROWS);assert.equal(boundedCapture.input.parsingLimited,true);
 assert.equal(boundedCapture.pointsKept,MAX_LAYER_ROWS);assert.equal(boundedCapture.input.text,oversized);
 assert.ok(!boundedCapture.points.some(point=>point.label===`Unabridged ${MAX_LAYER_ROWS+1}`),'unread input is preserved, never claimed as calculated');
 // Identity is the loaded source instance, not the filename (two files can share a name).
 const recordId=computedLayerRecordId(newLayerSource(table));
 const item={id:recordId,scope:recordId,type:'geo_layer_snapshot',timestamp:100,content:capture};
 const plan=planAppMemoryWrite('world-computed-layers',item,{memory:{record:'calculation_receipt',labels:['World Map','Computed layer'],titleFields:['content.title']}});
 if(plan.mode!=='retained')throw Error('No retained plan');
 const first=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as any;
 assert.ok(first.objectId);const id=first.objectId,source=first.result.source;
 const original=store.readStructuredMemoryPayload(source.id,'saved-file-'+source.contentHash) as any;
 assert.equal(original.content.input.text,text);assert.equal(original.content.points.length,900);
 assert.equal(store.listWorldMemoryObjects({query:'full-sites.csv',policyProfile:'operator-catalog'}).objects.filter(row=>row.id===id).length,1);
 const read=new WorldMemoryReadService(store);try{assert.equal((await read.record({id}))?.object.id,id,'separate read worker used by Library opens the same ID');}finally{read.close();}
 const replay=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as any;assert.equal(replay.objectId,id);
 const revised=planAppMemoryWrite('world-computed-layers',{...item,timestamp:101,content:narrowed},{memory:{record:'calculation_receipt',titleFields:['content.title']}});if(revised.mode!=='retained')throw Error('No update');
 assert.equal((store.retainLibraryCapture(createWorldMemoryIngressEnvelope(revised.packet)) as any).objectId,id,'new rule updates existing retained record');
 assert.equal((store.readStructuredMemoryPayload(source.id,'saved-file-'+source.contentHash) as any).content.points.length,900,'prior original stays complete');
 store.close();store=new IntelRuntimeStore(db);assert.equal(store.readMemoryRecord({id})?.object.id,id,'reopen retains exact identity');
 store.deleteWorldMemorySource(source.id,{reason:'lifecycle fixture withdrawal'});assert.equal(store.readMemoryRecord({id}),null);
 assert.ok('skipped' in store.retainLibraryCapture(createWorldMemoryIngressEnvelope(revised.packet)),'late browser copy cannot resurrect withdrawal');
 store.restoreWorldMemorySource(source.id);assert.equal(store.readMemoryRecord({id})?.object.id,id);
 assert.equal((store.readStructuredMemoryPayload(source.id,'saved-file-'+source.contentHash) as any).content.input.text,text);
 console.log('Computed layer: complete input and900 matches, row/colour fidelity, canonical/worker read, same-ID replay/update, restart, withdrawal and restore passed. No provider/model calls.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
