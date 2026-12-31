import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {appDataSourceId,planAppMemoryWrite,type AdapterItem} from '../src/platform/memory/adapter/appDataAdapter';
import {listRetainedAppRecords,receiveAppRecord} from '../src/platform/memory/adapter/appDataReceiver';

// Gate B, app-wide: every stream that writes through the shared adapter is
// classified, and every retained stream passes the whole lifecycle on the real
// store: save → find in the catalog → read back exactly → update in place →
// restart → withdraw (gone from the catalog and unreadable) → a late copy cannot
// resurrect it → restore → the latest revision is back. The stream list follows
// the caller audit (node scripts/auditAppDataAdapterCallers.mjs <out.json>)
// plus the four direct adapter writers. A new caller must be added here.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-adapter-streams-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'world')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const dbPath=path.join(root,'workspace.sqlite');
let store=new IntelRuntimeStore(dbPath);
type Stream={feature:string;type:string;caller:string;expect:'retained'|'working-state'|'canonical-owner';content?:Record<string,unknown>;memory?:AdapterItem['memoryContract']};
const RETAINED:Stream[]=[
 {feature:'files',type:'file',caller:'hooks/useFileSystem.ts',expect:'retained'},
 {feature:'files',type:'evidence_bundle',caller:'layout/SidebarAutomationMenu.tsx (write retired 22 Dec 2026; records saved before stay receivable)',expect:'retained'},
 {feature:'files',type:'sidebar-search-packet',caller:'layout/SidebarAutomationMenu.tsx',expect:'retained'},
 {feature:'files',type:'file',caller:'report-studio/runtime/reportMemory.ts',expect:'retained',memory:{record:'report',labels:['Report Studio']}},
 {feature:'automation-artifacts',type:'global-feed-search',caller:'layout/SidebarAutomationMenu.tsx (write retired 22 Dec 2026; records saved before stay receivable)',expect:'retained'},
 {feature:'notepad-notes',type:'notepad-note',caller:'notepad/ui/index.tsx',expect:'retained'},
 // A goal is a task-kind record and a Reader answer a claim: both must be receivable, not only the sources collection.
 {feature:'notepad-notes',type:'notepad-goal',caller:'notepad/ui/index.tsx',expect:'retained',memory:{record:'goal'}},
 {feature:'world-computed-layers',type:'geo_layer_snapshot',caller:'world-map/ComputedLayerPanel.tsx',expect:'retained'},
 {feature:'stock-valuations',type:'stock_valuation',caller:'stock-desk/CompanyValuation.tsx',expect:'retained'},
 {feature:'strategy-experiments',type:'strategy_experiment',caller:'stock-desk/StrategyLabView.tsx',expect:'retained'},
 {feature:'reader-intel',type:'reader_intel_result',caller:'article-reader/readerIntelService.ts (write retired 18 Dec 2026; records saved before stay receivable)',expect:'retained'},
 {feature:'node-scenes',type:'node_scene',caller:'neural-map/NodeStudio.tsx',expect:'retained'},
 {feature:'neural-map-timelapses',type:'node_timelapse',caller:'neural-map/timelapseMemory.ts',expect:'retained',memory:{record:'node_timelapse',labels:['Neural Map','Timelapse']}},
 {feature:'neural-map-tabs',type:'neural-map-tab',caller:'neural-map/ui/neuralTabsMemory.ts',expect:'retained',memory:{record:'app_snapshot',labels:['Neural Map','Map tab']}},
 {feature:'investigation-notes',type:'investigation-note',caller:'ask-ai/server/research/investigationNoteMemory.ts',expect:'retained',memory:{record:'note',labels:['Investigation note']}},
 {feature:'stock-desk-lists',type:'stock-watchlist',caller:'stock-desk/lib/stockListsMemory.ts',expect:'retained',memory:{record:'app_snapshot',labels:['Stock Desk']}},
 {feature:'evidence-packs',type:'evidence_pack',caller:'memory/server/evidence/asOfEvidencePack.ts',expect:'retained',memory:{record:'evidence_bundle',labels:['Evidence pack']}},
 // Predictions writes four typed records through the adapter (engine 1a4e383a; added after the Grok audit of 7041f7d7).
 {feature:'predictions',type:'prediction',caller:'predictions/server/predictionEngine.ts',expect:'retained',memory:{record:'prediction',labels:['Prediction']}},
 {feature:'predictions',type:'recommendation',caller:'predictions/server/predictionEngine.ts',expect:'retained',memory:{record:'recommendation',labels:['Recommendation']}},
 {feature:'predictions',type:'decision',caller:'predictions/server/predictionEngine.ts',expect:'retained',memory:{record:'decision',labels:['Decision']}},
 {feature:'predictions',type:'outcome',caller:'predictions/server/predictionEngine.ts',expect:'retained',memory:{record:'outcome',labels:['Outcome']}},
];
// Operational state, or a delivery copy of a record retained once by another owner.
const NOT_RETAINED:Stream[]=[
 ...['automation-definitions:automation-definition','automation-runs:manual-one-shot-run','automation-workflow-manifests:automation-workflow-compatibility','tactical-scenes:automation-scene','tactical-scene-runs:automation-run','tactical-scene-runs:durable-automation-run','trash:file','global-feed-automation:global-feed-search','neural-map-inbox:tactical-scene-packet','dossier-inbox:alco_asset_packet','dossier-inbox:alco_terminal_packet','echo:session'].map(item=>{const [feature,type]=item.split(':');return {feature,type,caller:'operational',expect:'working-state' as const};}),
 ...['alco:market_catalyst_packet','alco:institutional_flow_sentinel_packet','analytics:market_catalyst_dataset','analytics:institutional_flow_dataset','flash-wire:event_sieve_packet','world-map:flash_wire_map_candidates','timeline:timeline_event_batch','database:entity_sync_review','neural-map:graph_import_candidates','neural-map:alco_memory_graph_context','analytics:alco_memory_graph_context','alco-asset-packets:alco_asset_packet','alco-asset-packets:alco_asset_packet_download','alco-terminal-packets:alco_terminal_packet'].map(item=>{const [feature,type]=item.split(':');return {feature,type,caller:'delivery copy',expect:'working-state' as const};}),
 {feature:'articles',type:'parsed_article',caller:'article-reader (News/Reader owner)',expect:'canonical-owner'},
];
const deps={list:async(query:any)=>store.listWorldMemoryObjects(query),fetch:(async(url:string)=>{
 const params=new URL(url,'http://local').searchParams,source=store.getWorldMemorySourceById(params.get('sourceId')!);
 // As the source-data route answers: a withdrawn or unknown source is unavailable.
 if(!source||source.deletedAt)return new Response('{}',{status:404});
 return new Response(JSON.stringify(store.readStructuredMemoryPayload(source.id,params.get('namespace')!)),{status:200});
}) as unknown as typeof fetch};
const content=(stream:Stream,revision:number)=>({title:`${stream.feature} ${stream.type} r${revision}`,data:{revision,detail:`Synthetic ${stream.type} body, revision ${revision}.`}});
const item=(stream:Stream,id:string,revision:number):AdapterItem=>({id,type:stream.type,scope:`${stream.feature}:${id}`,timestamp:1000+revision,content:content(stream,revision),...(stream.memory?{memoryContract:stream.memory}:{})});
const save=(stream:Stream,id:string,revision:number)=>{const plan=planAppMemoryWrite(stream.feature,item(stream,id,revision));if(plan.mode!=='retained')throw Error(`${stream.feature}/${stream.type} was not retained`);return store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as any;};
const read=async(stream:Stream,sourceId:string)=>{
 const refs=await listRetainedAppRecords(stream.feature,{limit:200},deps);
 const ref=refs.find(entry=>entry.sourceId===sourceId);if(!ref)return null;
 const received=await receiveAppRecord(ref,payload=>(payload as any)?.content??null,undefined,deps);
 return received.status==='received'?received.value:received.status;
};
try{
 for(const stream of NOT_RETAINED){
  const plan=planAppMemoryWrite(stream.feature,item(stream,'x',1));
  assert.equal(plan.mode,stream.expect,`${stream.feature}/${stream.type} (${stream.caller}) is ${stream.expect}`);
 }
 for(const [index,stream] of RETAINED.entries()){
  const id=`stream-${index}`,sourceId=appDataSourceId(stream.feature,id),label=`${stream.feature}/${stream.type} (${stream.caller})`;
  save(stream,id,1);
  assert.deepEqual(await read(stream,sourceId),content(stream,1),`${label}: found and read back exactly`);
  save(stream,id,2);
  assert.equal(store.getWorldMemorySourceById(sourceId)?.id,sourceId,`${label}: updated in place`);
  assert.deepEqual(await read(stream,sourceId),content(stream,2),`${label}: the update is what is read`);
 }
 store.close();store=new IntelRuntimeStore(dbPath);
 for(const [index,stream] of RETAINED.entries()){
  const id=`stream-${index}`,sourceId=appDataSourceId(stream.feature,id),label=`${stream.feature}/${stream.type}`;
  assert.deepEqual(await read(stream,sourceId),content(stream,2),`${label}: survives a restart`);
  store.deleteWorldMemorySource(sourceId,{reason:'client_source_removed'});
  assert.equal(await read(stream,sourceId),null,`${label}: withdrawn records leave the catalog`);
  const late=save(stream,id,3);
  assert.equal(late.skipped,true,`${label}: a late copy cannot resurrect a withdrawn record`);
  store.restoreWorldMemorySource(sourceId);
  assert.deepEqual(await read(stream,sourceId),content(stream,2),`${label}: restore brings back the latest kept revision`);
 }
 console.log(`Adapter streams: ${RETAINED.length} retained streams pass the whole lifecycle; ${NOT_RETAINED.length} operational, delivery-copy and canonical-owner streams are classified`);
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
