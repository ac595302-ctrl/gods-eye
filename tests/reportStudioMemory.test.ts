import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createWorldMemoryIngressEnvelope} from '../src/features/unified-memory/runtime/worldMemoryIngressIdentity';
import {planAppMemoryWrite,type AdapterPlan} from '../src/platform/memory/adapter/appDataAdapter';
import {backfillStudioReports,retainStudioReport,studioReportFileItem,reportMemoryItemId,REPORT_MEMORY_MARKER_KEY} from '../src/features/report-studio/runtime/reportMemory';
import type {StudioReport} from '../src/features/report-studio/contracts/report';
import { receiveAppRecord } from '../src/platform/memory/adapter/appDataReceiver';
import { decodeRetainedReport, MAP_REPORT_LOCAL_ONLY } from '../src/features/report-studio/runtime/reportMemory';
import { createReportStudioStore } from '../src/features/report-studio/runtime/reportStore';
import { importReportText } from '../src/features/report-studio/runtime/importReport';

// Data richness: a Studio report's canonical record must reproduce what Report
// Studio shows (answer, citations, agents, evidence snapshot), under one ID shared
// with "Save to Files", and an oversize report must not be truncated.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'godseye-report-memory-'));
Object.assign(process.env,{GODS_EYE_DATA_DIR:root,GODS_EYE_WORLD_MEMORY_DIR:path.join(root,'memory')});
const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');
const store=new IntelRuntimeStore(path.join(root,'workspace.sqlite'));
const retained:string[]=[];
const write=async(plan:AdapterPlan)=>{
 assert.equal(plan.mode,'retained');if(plan.mode!=='retained')return;
 const result=store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet)) as any;
 retained.push(plan.packet.id!);return result;
};
const originals=new Map<string,string>();
const retainOriginal=async(file:File)=>{const text=await file.text();const id='orig-'+originals.size;originals.set(id,text);return {id,name:file.name,mimeType:file.type,bytes:file.size,sha256:'fixture',createdAt:new Date(0).toISOString()};};
const report:StudioReport={version:1,id:'6f1c2a4e-1b2d-4c3e-8f9a-0b1c2d3e4f5a',title:'Harbor closure impacts',question:'What closed the harbor?',
 answer:'## Executive overview\nA dredging notice closed berth two overnight (café receipts confirm).',
 citations:[{id:'c1',provider:'news',remoteId:'n-1',title:'Port authority notice',url:'https://example.test/notice',date:'2026-10-26'},{id:'c2',provider:'memory',remoteId:'m-9',title:'Pilot schedule memo'}],
 agents:[{id:'a1',name:'Source reader',task:'Read the notice',state:'completed',summary:'Notice confirms closure.'}],createdAt:1000,updatedAt:2000};
try{
 // Revisions follow this test's own clock (2000, then the explicit Save at 3000).
 const first=await retainStudioReport(report,{write,retainOriginal},undefined,report.updatedAt) as any;
 const proof=first.fileProof;
 const openedReport=store.studioReadPin(proof.objectId,proof.sourceId,proof.namespace);
 assert.equal(openedReport.reportId,report.id);
 assert.match(openedReport.pin,/^[a-f0-9]{64}$/);
 assert.throws(()=>store.studioReadPin(proof.objectId,proof.sourceId,'saved-file-'+'a'.repeat(64)));
 assert.throws(()=>store.studioReadPin('missing',proof.sourceId,proof.namespace));
 const restricted=studioReportFileItem({...report,id:crypto.randomUUID()});
 restricted.memoryContract!.policy={allowedApplications:['files']};
 const savedRestricted=await write(planAppMemoryWrite('files',restricted)) as any;
 const rp=savedRestricted.fileProof;
 assert.throws(()=>store.studioReadPin(rp.objectId,rp.sourceId,rp.namespace),/Unified Files/);
 retained.pop();
 assert.deepEqual(first.result.source.metadata.policyEnvelope.allowedApplications,['files','report-studio']);
 const sourceId=retained[0];
 assert.equal(sourceId,'wm_app_data_files_'+reportMemoryItemId(report.id),'one stable canonical source per report');
 const record=store.readMemoryRecord({id:first.objectId})!;
 assert.equal(record.object.subtype,'report','typed as a report, not a generic file');
 const original=store.readStructuredMemoryPayload(sourceId,'saved-file-'+first.result.source.contentHash) as any;
 assert.deepEqual(original.content.data,{schema:'gods-eye.report-studio.v1',...report},'the canonical original reproduces the full report, citations and agents included');

 // "Save to Files" for the same report lands on the same source (a revision, not a copy).
 const filesSave=planAppMemoryWrite('files',{...studioReportFileItem(report),timestamp:3000});
 assert.ok(filesSave.mode==='retained'&&filesSave.packet.id===sourceId);
 assert.throws(()=>store.retainLibraryCapture(createWorldMemoryIngressEnvelope((filesSave as any).packet)),/no matching edit basis/);
 (filesSave as any).packet.metadata.studioWriteBasis=openedReport.pin;
 assert.throws(()=>store.ingestWorldMemoryEnvelopeV2(createWorldMemoryIngressEnvelope((filesSave as any).packet),{clientSubmission:false}),/Report Studio/);
 const again=store.retainLibraryCapture(createWorldMemoryIngressEnvelope((filesSave as any).packet)) as any;
 assert.equal(again.objectId,first.objectId);
 const latest=store.studioReportStatus(report.id);assert.equal(latest.state,'available');
 const changed={...report,answer:'An authorized same-device amendment.',updatedAt:4000};
 await assert.rejects(()=>retainStudioReport(changed,{write,retainOriginal},undefined,4000,openedReport.pin),/no matching edit basis/);
 if(latest.state!=='available')throw Error('Missing current fixture edition');
 const edited=await retainStudioReport(changed,{write,retainOriginal},undefined,4000,latest.pin) as any;
 assert.equal(edited.objectId,first.objectId);
 assert.throws(()=>store.studioReportStatus(report.id,'model'),/model processing/);

 // An oversize report keeps its complete JSON as an original; the record references it.
 const huge={...report,id:'0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',answer:'Long analysis paragraph. '.repeat(50_000)};
 const big=await retainStudioReport(huge,{write,retainOriginal}) as any;
 const bigOriginal=store.readStructuredMemoryPayload(retained.at(-1)!,'saved-file-'+big.result.source.contentHash) as any;
 assert.equal(bigOriginal.content.data.originalId,'orig-0');
 assert.equal(JSON.parse(originals.get('orig-0')!).answer,huge.answer,'nothing is truncated: the full answer is in the referenced original');
 assert.equal(store.getWorldMemorySourceById(retained.at(-1)!)?.metadata?.originalId,'orig-0','the canonical source carries the original reference');
 const db=(store as any).db;
 db.exec('CREATE TABLE IF NOT EXISTS workspace_originals(id TEXT PRIMARY KEY,sha256 TEXT,bytes INTEGER,metadata TEXT,sealed TEXT)');
 const originalMeta={id:'orig-0',sha256:bigOriginal.content.data.originalSha256,bytes:bigOriginal.content.data.originalBytes,role:'record-body',mimeType:'application/json'};
 db.prepare('INSERT INTO workspace_originals(id,sha256,bytes,metadata,sealed) VALUES(?,?,?,?,?)').run(originalMeta.id,originalMeta.sha256,originalMeta.bytes,JSON.stringify(originalMeta),'fixture');
 const bigProof=big.fileProof;
 assert.ok(store.studioReadPin(bigProof.objectId,bigProof.sourceId,bigProof.namespace).original);
 db.prepare("INSERT INTO intel_world_memory_source_lifecycle(source_id,state,generation,updated_at) VALUES(?,'deleted',1,?)").run('wm_original:'+originalMeta.id,new Date().toISOString());
 assert.throws(()=>store.studioReadPin(bigProof.objectId,bigProof.sourceId,bigProof.namespace),/Unified Files/,'independent deleted owner cannot be treated as never registered');

 // An imported map report can exceed the inline size. Its full body stays
 // under the pinned canonical report source, never an independent original.
 const pin = { objectId: 'wmobj_' + 'a'.repeat(24), revision: 7, sources: [
   { sourceId: 'wm_app_data_world-map-views_' + crypto.randomUUID(), version: 'e'.repeat(64) },
 ] };
 const mapReport = importReportText(JSON.stringify({ ...report, mapEvidence: { parents: [pin], articles: [] },
   citations: [{ id: 'C1', provider: 'memory', remoteId: pin.objectId, title: 'Saved situation · Harbour · revision 7' },
     ...Array.from({ length: 360 }, (_, i) => ({ id: 'C' + (i + 2), provider: 'news', remoteId: 'n' + i, title: '港'.repeat(980) }))],
 }));
 const plans: AdapterPlan[] = [], bodies: Array<{ owner: string; namespace: string; text: string }> = [];
 const transport = {
   write: async (plan: AdapterPlan) => { plans.push(plan); },
   retainOriginal: async () => { throw Error('An unbound original must never be created.'); },
   retainLarge: async (owner: string, namespace: string, text: string) => { bodies.push({ owner, namespace, text }); },
 };
 const flowPin = { ...pin, sources: [{ sourceId: 'workflow-test', version: 'c'.repeat(64) }] };
 await retainStudioReport({ ...report, citations: mapReport.citations.slice(1), flowParents: [flowPin] }, transport);
 assert.equal(plans.length, 1);
 assert.ok(plans[0].mode === 'retained');
 assert.deepEqual(plans[0].packet.metadata?.parentRecordPins, [flowPin]);
 assert.equal(bodies.length, 1, 'the workflow original is bound to the exact Memory source');
 plans.length = 0; bodies.length = 0;
 await retainStudioReport(mapReport, transport);
 assert.equal(plans.length, 1);
 const plan = plans[0];
 assert.ok(plan.mode === 'retained');
 assert.deepEqual(plan.packet.metadata?.parentRecordPins, [pin]);
 assert.equal(plan.packet.metadata?.originalId, undefined);
 assert.equal(bodies.length, 1);
 const body = bodies[0];
 assert.ok(Buffer.byteLength(body.text) > 1024 * 1024);
 assert.equal(body.owner, plan.packet.id);
 const opened = await receiveAppRecord({ sourceId: body.owner, namespace: 'saved-file-reference',
   title: mapReport.title, recordId: 'wmobj_' + 'b'.repeat(24) }, decodeRetainedReport, undefined, {
   list: async () => ({ objects: [] }),
   fetch: async value => {
     const query = new URL(String(value), 'https://example.invalid').searchParams;
     assert.equal(query.get('sourceId'), body.owner);
     return new Response(query.get('namespace') === body.namespace ? body.text : plan.packet.text);
   },
 });
 assert.ok(opened.status === 'received');
 assert.deepEqual(opened.value, { report: mapReport });
 await assert.rejects(retainStudioReport(mapReport, { ...transport, write: async () => { throw Error('Pin changed'); } }), /Pin changed/);
 assert.equal(bodies.length, 1, 'a failed parent check never sends the body');
 const incomplete = { ...mapReport, mapEvidence: undefined };
 const localReports = new Map<string, string>();
 const studio = createReportStudioStore(() => ({ getItem: key => localReports.get(key) ?? null,
   setItem: (key, value) => { localReports.set(key, value); } }));
 studio.getState().save(incomplete);
 await studio.getState().retryMemory(incomplete);
 assert.equal(studio.getState().memoryErrors[incomplete.id], MAP_REPORT_LOCAL_ONLY);
 assert.deepEqual(studio.getState().reports[0].citations, incomplete.citations, 'the complete local report survives a refused delivery');
 assert.equal(originals.size, 1, 'only the ordinary oversized report used a standalone original');

 // Backfill retains historical reports once; an unchanged library is not resent.
 const storage=new Map<string,string>();
 const local={getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>void storage.set(key,value)};
 const before=retained.length;
 const historical={...report,id:crypto.randomUUID()};
 const firstPass=await backfillStudioReports([report,historical],local,{write,retainOriginal});
 assert.equal(firstPass.retained,1);
 assert.equal(firstPass.failed.length,1);
 assert.match(firstPass.failed[0],/no matching edit basis/);
 assert.equal((await backfillStudioReports([historical],local,{write,retainOriginal})).retained,0);
 const changedHistory=await backfillStudioReports([{...historical,updatedAt:2500}],local,{write,retainOriginal});
 assert.equal(changedHistory.retained,0);
 assert.equal(changedHistory.failed.length,1,'a background migration cannot replace an edition without a basis');
 assert.equal(retained.length,before+1);
 assert.deepEqual(JSON.parse(storage.get(REPORT_MEMORY_MARKER_KEY)!),{[historical.id]:historical.updatedAt});
 // Two default sends can fall in the very same clock tick, even with an edit time ahead of the host clock.
 const instant = { ...report, id: crypto.randomUUID(), updatedAt: Date.UTC(2099, 0, 1) };
 const sent: number[] = [];
 const collect = async (plan: AdapterPlan) => {
   if (plan.mode === 'retained') sent.push(Number(plan.packet.metadata?.sourceRevisionNumber));
 };
 await Promise.all([instant, { ...instant, answer: 'Edited.' }].map(item => retainStudioReport(item, { write: collect, retainOriginal })));
 assert.deepEqual(sent, [instant.updatedAt, instant.updatedAt + 1]);
 console.log('Report Studio Memory: full report round trip, one source shared with Save to Files, oversize original reference without truncation, idempotent backfill.');
}finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
