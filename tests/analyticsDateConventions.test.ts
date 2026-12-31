import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {resolveSourceDate} from '../src/features/analytics/contracts/statedDate';
import {validatedIntakeProposals} from '../src/features/analytics/server/intakeExtraction';
import type {IntakeUnit} from '../src/features/analytics/contracts/intake';
for(const [text,language]of [['miércoles, 4 de marzo de 2026','es'],['mercredi 4 mars 2026','fr'],['Mittwoch, 4. März 2026','de']]as const){assert.equal(resolveSourceDate(text,{language})?.iso,'2026-03-04');assert.equal(resolveSourceDate(text),null);}
assert.equal(resolveSourceDate('martes, 4 de marzo de 2026',{language:'es'}),null);
assert.equal(resolveSourceDate('03/04/2026'),null);assert.equal(resolveSourceDate('03/04/2026',{numericOrder:'day-first'})?.iso,'2026-04-03');assert.equal(resolveSourceDate('03/04/2026',{numericOrder:'month-first'})?.iso,'2026-03-04');assert.equal(resolveSourceDate('31/04/2026',{numericOrder:'day-first'}),null);
const sourceRevision='a'.repeat(64),event:IntakeUnit={id:randomUUID(),ordinal:0,text:'Harbor North announced a port closure.',locator:{kind:'office-cell',part:'xl/worksheets/sheet1.xml',sheet:'Events',cell:'A2',cachedFormula:false,valueType:'text',start:0,end:37}};
const date:IntakeUnit={id:randomUUID(),ordinal:1,text:'61',locator:{kind:'office-cell',part:'xl/worksheets/sheet1.xml',sheet:'Events',cell:'B2',cachedFormula:false,valueType:'number',format:{kind:'date'},start:0,end:2}};
const proposal={sourceRevision,candidates:[{label:'port closure',entityType:'event',subject:'Harbor North',unitId:event.id,quote:event.text,eventDate:'1900-03-01',eventDateUnitId:date.id}]};
const value=validatedIntakeProposals(proposal,sourceRevision,[event,date])[0];assert.deepEqual(value.eventDateEvidence,{unitId:date.id,sheet:'Events',cell:'B2',storedValue:'61',calendar:'1900',cachedFormula:false});
assert.throws(()=>validatedIntakeProposals(proposal,sourceRevision,[event]),/same workbook/);
assert.throws(()=>validatedIntakeProposals(proposal,sourceRevision,[event,{...date,locator:{...date.locator,cell:'B3'} as any}]),/same workbook/);
assert.throws(()=>validatedIntakeProposals(proposal,sourceRevision,[event,{...date,text:'60'}]),/resolve exactly/);
assert.throws(()=>validatedIntakeProposals(proposal,sourceRevision,[event,{...date,locator:{...date.locator,format:{kind:'number'}} as any}]),/resolve exactly/);
console.log('Explicit language/numeric conventions and selected same-row typed date evidence preserve exact calendar provenance.');

assert.throws(()=>validatedIntakeProposals({...proposal,candidates:[{...proposal.candidates[0],eventDateText:'2020-01-01'}]},sourceRevision,[event,date]),/resolve exactly/);
assert.throws(()=>validatedIntakeProposals(proposal,sourceRevision,[{...event,locator:{...event.locator,cell:'A9999998'} as any},{...date,locator:{...date.locator,cell:'B9999999'} as any}]),/same workbook/);

for(const [text,language]of [['mercoledì 4 marzo 2026','it'],['quarta-feira, 4 de março de 2026','pt']] as const){assert.equal(resolveSourceDate(text,{language})?.iso,'2026-03-04');assert.equal(resolveSourceDate(text,{language:'en'}),null);}assert.equal(resolveSourceDate('quinta-feira, 4 de março de 2026',{language:'pt'}),null);assert.equal(resolveSourceDate('giovedì 4 marzo 2026',{language:'it'}),null);

for(const [text,language,iso]of [
 ['1er mars 2026','fr','2026-03-01'],['Mittwoch, den 4. März 2026','de','2026-03-04'],
 ['miercoles, 4 de marzo de 2026','es','2026-03-04'],['1 de setiembre de 2026','es','2026-09-01'],['1.º de marzo de 2026','es','2026-03-01'],
 ["l'11 marzo 2026",'it','2026-03-11'],['l’11 marzo 2026','it','2026-03-11'],['1º marzo 2026','it','2026-03-01'],
 ['1.º de março de 2026','pt','2026-03-01'],['quarta, 4 de março de 2026','pt','2026-03-04'],
]as const){assert.equal(resolveSourceDate(text,{language})?.iso,iso,text);assert.equal(resolveSourceDate(text,{language:'en'}),null,'The operator must select the source language.');}
for(const [text,language]of [['2er mars 2026','fr'],['2º marzo 2026','it'],['miercoles, 5 de marzo de 2026','es'],['Mittwoch, den 5. März 2026','de'],['quinta, 4 de março de 2026','pt'],['1er marzo 2026','es'],['31 de setiembre de 2026','es'],['l’11 mars 2026','it']]as const)assert.equal(resolveSourceDate(text,{language}),null,text);
