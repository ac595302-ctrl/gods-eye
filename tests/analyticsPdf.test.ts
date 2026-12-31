import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {jsPDF} from 'jspdf';
const directory=mkdtempSync(path.join(tmpdir(),'gods-eye-pdf-intake-contract-'));
process.env.GODS_EYE_DATA_DIR=directory;process.env.GODS_EYE_WORKSPACE_DB=path.join(directory,'workspace.sqlite');process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(directory,'memory');process.env.GODS_EYE_VAULT_KEY='synthetic-pdf-contract-only-'.repeat(3);
const [{AnalyticsIntakeService},{extractIntakeInWorker,intakeWorkerStats},{validatedIntakeProposals},{IntelRuntimeStore},{getWorkspaceDb}]=await Promise.all([import('../src/features/analytics/server/intakeService'),import('../src/features/analytics/server/intakeWorker'),import('../src/features/analytics/server/intakeExtraction'),import('../src/platform/memory/server/intelRuntimeStore'),import('../src/platform/workspace/server/workspaceStore')]);
const memory=new IntelRuntimeStore(process.env.GODS_EYE_WORKSPACE_DB);
const service=new AnalyticsIntakeService({run:async()=>''} as any,memory);
try{
 const pdf=new jsPDF();pdf.text('Retained original page one.',20,20);pdf.addPage();pdf.text('Suez Canal traffic remains exposed to disruption.',20,20);
 const original=Buffer.from(pdf.output('arraybuffer')),input={name:'source.pdf',mime:'application/pdf',dataBase64:original.toString('base64')};
 const source=service.sources.create(input).source,extraction=await extractIntakeInWorker(input,new AbortController().signal);await service.sources.installExtraction(source.id,source.generation,extraction);
 assert.equal(extraction.format,'pdf');assert.equal((extraction as typeof extraction&{pageCount:number}).pageCount,2);assert.equal(extraction.units[1].locator.kind,'pdf-page');assert.equal((extraction.units[1].locator as any).page,2);assert.match(extraction.units[1].text,/Suez Canal/);
 const retained=service.sources.original(source.id);assert.ok('dataBase64' in retained);assert.deepEqual(Buffer.from(retained.dataBase64,'base64'),original);assert.equal(service.sources.create(input).replayed,true);
 const proposals=validatedIntakeProposals({sourceRevision:source.sourceRevision,candidates:[{label:'Suez Canal',entityType:'location',unitId:extraction.units[1].id,quote:'Suez Canal traffic remains exposed to disruption.'}]},source.sourceRevision,extraction.units);const detail=service.sources.proposals(source.id,proposals);
 service.review(source.id,{sourceRevision:source.sourceRevision,proposalRevision:detail.source.proposalRevision,decisions:[{id:proposals[0].id,decision:'accepted'}]});const preview=service.preview(source.id);const receipt=service.admit(source.id,{sourceRevision:source.sourceRevision,proposalRevision:preview.source.proposalRevision,expectedGraphRevision:preview.expectedGraphRevision});
 const object=memory.getWorldMemoryObject(receipt.objectIds[0]);assert.equal((object?.metadata.sourceLocator as any).page,2);assert.equal(object?.metadata.analyticsSourceId,source.id);assert.equal(object?.metadata.quote,proposals[0].quote);assert.equal(object?.reviewStatus,'unreviewed');
 assert.ok(!String((getWorkspaceDb().prepare('SELECT original_sealed FROM analytics_intake_sources WHERE id=?').get(source.id) as any).original_sealed).includes(input.dataBase64));
 const blank=new jsPDF();const scan=await extractIntakeInWorker({name:'blank.pdf',mime:'application/pdf',dataBase64:Buffer.from(blank.output('arraybuffer')).toString('base64')},new AbortController().signal);assert.equal(scan.units.length,0,'no text or identities are fabricated for a PDF without extractable text');
 await assert.rejects(extractIntakeInWorker({name:'bad.pdf',mime:'application/pdf',dataBase64:Buffer.from('%PDF-1.7\nbroken').toString('base64')},new AbortController().signal));
 assert.deepEqual(intakeWorkerStats(),{queued:0,queuedBytes:0,active:false,worker:false,retiring:false});
 console.log('PDF original bytes, encrypted retention, page locators, reviewed canonical admission, blank/corrupt readers and zero idle workers pass.');
}finally{service.dispose();memory.close();getWorkspaceDb().close();rmSync(directory,{recursive:true,force:true});}
