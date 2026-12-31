import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {occursAsWholeExpression,resolveStatedDate} from '../src/features/analytics/contracts/statedDate';
import {extractIntake,validatedIntakeProposals} from '../src/features/analytics/server/intakeExtraction';

for(const [text,iso,form] of [
 ['2026-03-04','2026-03-04','iso'],['March 4, 2026','2026-03-04','month-day-year'],['Mar. 4 2026','2026-03-04','month-day-year'],['Sept 30, 2026','2026-09-30','month-day-year'],
 ['4 March 2026','2026-03-04','day-month-year'],['the 4th of March, 2026','2026-03-04','day-month-year'],['Wednesday, 4 March 2026','2026-03-04','day-month-year'],['wed. march 4th, 2026','2026-03-04','month-day-year'],
 ['29 February 2028','2028-02-29','day-month-year'],
] as const)assert.deepEqual(resolveStatedDate(text),{iso,text:text.trim(),form},text);
for(const refused of ['03/04/2026','04.03.2026','March 2026','4 March','yesterday','2026-02-30','29 February 2026','31 April 2026','Thursday, 4 March 2026','March 4, 26','Q1 2026','2026-3-4','next Tuesday','March 0, 2026','Smarch 4, 2026'])
 assert.equal(resolveStatedDate(refused),null,refused);

assert.equal(occursAsWholeExpression('On 4 March 2026, the port closed.','4 March 2026'),true);
assert.equal(occursAsWholeExpression('On 14 March 2026, the port closed.','4 March 2026'),false,'a day must not match inside a larger day number');
assert.equal(occursAsWholeExpression('Filed 2026-10-012.','2026-10-01'),false);
assert.equal(occursAsWholeExpression('From 14 March 2026 to 4 March 2026.','4 March 2026'),true,'a later bounded occurrence still counts');

const quote='On Wednesday, 4 March 2026 Harbor North announced a port closure, weeks after the 14 March 2025 review.';
const text=extractIntake({name:'written-date.txt',text:quote}),unitId=text.units[0].id;
const event={entityType:'event',label:'port closure',unitId,quote,subject:'Harbor North',eventDate:'2026-03-04',eventDateText:'Wednesday, 4 March 2026'};
const accepted=validatedIntakeProposals({sourceRevision:text.sourceRevision,candidates:[event]},text.sourceRevision,text.units)[0];
assert.equal(accepted.eventDate,'2026-03-04');assert.equal(accepted.eventDateText,'Wednesday, 4 March 2026');
for(const [patch,reason] of [
 [{eventDateText:undefined},'without the written expression the ISO date must itself occur in the quote'],
 [{eventDate:'2026-04-03'},'the written day must resolve to exactly the proposed event date'],
 [{eventDateText:'4 March 2027'},'the written date must occur in the quote'],
 [{eventDateText:'4 March 2025',eventDate:'2025-03-04'},'a substring of a larger day number is not a stated date'],
 [{eventDateText:'Thursday, 4 March 2026'},'a contradictory weekday is refused'],
 [{eventDate:undefined},'an event without a date is refused'],
] as const)assert.throws(()=>validatedIntakeProposals({sourceRevision:text.sourceRevision,candidates:[{...event,...patch}]},text.sourceRevision,text.units),/full calendar date/,reason);
const slashText=extractIntake({name:'slash.txt',text:'On 03/04/2026 Harbor North announced a port closure.'});
assert.throws(()=>validatedIntakeProposals({sourceRevision:slashText.sourceRevision,candidates:[{...event,unitId:slashText.units[0].id,quote:slashText.units[0].text,eventDateText:'03/04/2026'}]},slashText.sourceRevision,slashText.units),/Numeric slash dates/);
assert.throws(()=>validatedIntakeProposals({sourceRevision:text.sourceRevision,candidates:[{entityType:'claim',label:'announced a port closure',unitId,quote,subject:'Harbor North',eventDateText:'Wednesday, 4 March 2026'}]},text.sourceRevision,text.units),/claim does not have/);
assert.throws(()=>validatedIntakeProposals({sourceRevision:text.sourceRevision,candidates:[{entityType:'organization',label:'Harbor North',unitId,quote,eventDateText:'Wednesday, 4 March 2026'}]},text.sourceRevision,text.units),/typed claims or events only/);

const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'gods-eye-stated-date-'));process.env.GODS_EYE_DATA_DIR=temporary;process.env.GODS_EYE_WORKSPACE_DB=path.join(temporary,'workspace.sqlite');process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(temporary,'memory');process.env.GODS_EYE_VAULT_KEY='fixture-key-material-'.repeat(4);
const {AnalyticsIntakeService}=await import('../src/features/analytics/server/intakeService');const {IntelRuntimeStore}=await import('../src/platform/memory/server/intelRuntimeStore');const {getWorkspaceDb}=await import('../src/platform/workspace/server/workspaceStore');
const memory=new IntelRuntimeStore(process.env.GODS_EYE_WORKSPACE_DB);const service=new AnalyticsIntakeService({run:async()=>'{}'} as any,memory);
try{
 const created=service.sources.create({name:'written-date.txt',text:quote}),id=created.source.id,local=extractIntake({name:'written-date.txt',text:quote});await service.sources.installExtraction(id,1,local);
 service.sources.proposals(id,validatedIntakeProposals({sourceRevision:local.sourceRevision,candidates:[{...event,unitId:local.units[0].id}]},local.sourceRevision,local.units));
 const detail=service.sources.detail(id);assert.equal(detail.candidates[0].eventDateText,'Wednesday, 4 March 2026','the written expression survives sealed storage');
 service.review(id,{sourceRevision:local.sourceRevision,proposalRevision:detail.source.proposalRevision!,decisions:[{id:detail.candidates[0].id,decision:'accepted'}]});
 const preview=service.preview(id),receipt=service.admit(id,{sourceRevision:local.sourceRevision,proposalRevision:preview.source.proposalRevision!,expectedGraphRevision:preview.expectedGraphRevision});
 const admitted=receipt.objectIds.map(objectId=>memory.getWorldMemoryObject(objectId)!).find(item=>item.kind==='event')!;
 assert.equal(admitted.metadata.eventDate,'2026-03-04');assert.equal(admitted.metadata.eventDateText,'Wednesday, 4 March 2026');assert.equal(admitted.metadata.quote,quote);assert.equal((admitted.metadata.sourceLocator as any).kind,'text-range');assert.equal(admitted.reviewStatus,'unreviewed');
 console.log('Stated event dates: written English and ISO days resolve deterministically; ambiguous, partial, contradictory and embedded dates are refused; admitted events keep the written date, quote and locator.');
}finally{service.dispose();memory.close();getWorkspaceDb().close();fs.rmSync(temporary,{recursive:true,force:true});}
