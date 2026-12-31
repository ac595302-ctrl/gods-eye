import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {COUNTRY_INDICATORS,countryIndicatorTable} from '../src/features/world-map/runtime/countryIndicators';
import {applyLayerRule,computedLayerCapture,detectLayerColumns,keptLayerFromRecord,type LayerColumns} from '../src/features/world-map/runtime/computedLayer';
import {datasetLayerRecordId} from '../src/features/world-map/runtime/layerSourceIdentity';
import {planAppMemoryWrite} from '../src/platform/memory/adapter/appDataAdapter';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {countryPlaces,countryValues} from './e2e/fixtures/world-bank';

const root=await mkdtemp(path.join(os.tmpdir(),'godseye-country-layer-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
try{
 const indicator=COUNTRY_INDICATORS.find(item=>item.code==='SP.DYN.LE00.IN')!;
 const original={bytes:10,sha256:'a'.repeat(64)};
 const build=(revision:string)=>countryIndicatorTable(indicator,countryValues(revision),countryPlaces,'2026-11-26T00:00:00.000Z',original);
 const {table,dataset,measureHeader}=build('2026-11-11');

 // Four countries; the aggregate row is not a place. One has no value, one has no capital coordinates.
 assert.deepEqual(table.rows.map(row=>row[1]),['ALP','BET','DEL','GAM']);
 assert.deepEqual(dataset.coverage,{places:4,withValue:3,withoutValue:1,withoutLocation:1});
 assert.deepEqual(dataset.observed,{from:'2022',to:'2024'});
 assert.equal(dataset.datasetId,'worldbank:SP.DYN.LE00.IN');assert.equal(dataset.revision,'2026-11-11');assert.equal(dataset.unit,'years');
 assert.equal(table.rows[1][0],'Beta, Republic of');

 // A header with "years" in it stays a number to measure, not a date column.
 const columns=detectLayerColumns(table) as LayerColumns,measure=table.headers.indexOf(measureHeader);
 assert.ok(columns.numeric.includes(measure));assert.ok(!columns.dates.includes(measure));
 const rule={measure,mode:'value' as const,filters:[],order:'desc' as const},result=applyLayerRule(table,columns,rule);
 assert.deepEqual(result.points.map(point=>[point.label,point.value]),[['Alpha',81.5],['Beta, Republic of',70]]);
 assert.equal(result.unplaced,1,'the country without coordinates is counted, not placed');
 assert.equal(result.unmeasured,1,'the country without a value is counted, not filled in');

 // A broken or partial answer is refused.
 assert.throws(()=>countryIndicatorTable(indicator,'<html>',countryPlaces,'t',original),/readable/);
 assert.throws(()=>countryIndicatorTable(indicator,countryValues('2026-11-11',2),countryPlaces,'t',original),/incomplete/);
 assert.throws(()=>countryIndicatorTable(indicator,countryValues(''),countryPlaces,'t',original),/revision/);

 // Into Unified Memory through the shared adapter: one record per dataset revision.
 const keep=(built:ReturnType<typeof build>,timestamp:number)=>{
  const id=datasetLayerRecordId(built.dataset);
  const content=computedLayerCapture(built.table,rule,applyLayerRule(built.table,columns,rule),'All rows');
  const plan=planAppMemoryWrite('world-computed-layers',{id,scope:id,type:'geo_layer_snapshot',timestamp,content},{memory:{record:'calculation_receipt',labels:['World Map','Computed layer'],titleFields:['content.title']}});
  if(plan.mode!=='retained')throw Error('No retained plan');
  return store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as any;
 };
 const first=keep(build('2026-11-11'),100),again=keep(build('2026-11-11'),101),newer=keep(build('2027-01-05'),102);
 assert.ok(first.objectId);assert.equal(again.objectId,first.objectId,'same revision updates one record');
 assert.notEqual(newer.objectId,first.objectId,'a new publisher revision is a new record');

 const source=first.result.source,stored=store.readStructuredMemoryPayload(source.id,'saved-file-'+source.contentHash) as any;
 assert.equal(stored.content.dataset.licence,'CC BY 4.0');assert.equal(stored.content.originalAnswers.places,countryPlaces,'publisher answer retained as received');
 const back=keptLayerFromRecord(stored);
 assert.equal(back?.dataset?.revision,'2026-11-11');assert.equal(back?.points.length,2);
 assert.equal(keptLayerFromRecord({...stored.content,dataset:{...stored.content.dataset,contract:'world-layer/v2'}})?.dataset,undefined,'an unknown contract is not guessed at');
 console.log('Country layer: parsing, coverage, refusal, one record per revision and read-back passed. No provider or model calls.');
}finally{store.close();await rm(root,{recursive:true,force:true});}
