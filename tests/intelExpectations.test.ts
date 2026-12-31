import assert from 'node:assert/strict';
import {checkIntelExpectations,watchPredictionDraft,INTEL_EXPECTATION_CONTRACT} from '../src/shared/intelExpectations';
import {splitAnswerVisuals} from '../src/features/ask-ai/runtime/answerVisuals';
const {compileIntelPrompt}=await import('../src/features/ask-ai/server/research/intelPromptCompiler');
const {defaultIntelWorkflow}=await import('../src/shared/intelWorkflow');

// Intel Search prediction layer: commit to expectations, reconcile them, propose next searches and
// watch items. The host checks the block against the turn's real receipts; it never runs anything.
const citations=[{id:'C1',url:'https://example.test/a'},{id:'C2',url:'https://example.test/b'}];
const block={version:1,expectations:[
 {text:'An official notice of the port review exists',kind:'expect',result:'confirmed',citationIds:['C1']},
 {text:'No court has blocked the review',kind:'absent',result:'not_found'},
 {text:'A retraction of the announcement',kind:'falsifier',result:'contradicted',citationIds:['C9']},
 {text:'Industry comment',kind:'expect',result:'confirmed',citationUrls:['https://example.test/b']}],
 next:[{question:'Has the port authority published a date?',why:'Separates a review from a decision'}],
 watch:[{indicator:'The decision is published in the Federal Register.',subject:'Donald J. Trump',by:'2026-12-15'}]};
const checked=checkIntelExpectations(JSON.stringify(block),citations);
assert.ok('value' in checked);
const rows=(checked as any).value.expectations;
assert.deepEqual(rows.map((item:any)=>item.unsupported),[false,false,true,false],'a contradicted result citing an unknown ID is unsupported; a known URL counts');
assert.deepEqual(rows[2].unknownCitations,['C9']);
assert.ok('error' in checkIntelExpectations('{not json',citations));
assert.ok('error' in checkIntelExpectations(JSON.stringify({version:1,expectations:[]}),citations),'at least one expectation');
assert.ok('error' in checkIntelExpectations(JSON.stringify({...block,expectations:[{text:'x',kind:'guess',result:'confirmed'}]}),citations));
// Watch → Predictions draft (question, subject search text, settle date); nothing runs.
assert.deepEqual(watchPredictionDraft(block.watch[0]),{draftQuestion:'Will this happen by 2026-12-15: The decision is published in the Federal Register?',subjectQuery:'Donald J. Trump',draftHorizon:'2026-12-15'});
// The block stays in the reading flow (not pulled out as a separate visual).
const answer='Finding [C1].\n\n```godseye-expectations\n'+JSON.stringify(block)+'\n```\n';
const split=splitAnswerVisuals(answer);
assert.equal(split.visuals.length,0);assert.match(split.text,/godseye-expectations/);
// Intel Search's compiled instructions carry the contract, once.
const compiled=compileIntelPrompt(defaultIntelWorkflow());
assert.equal(compiled.instructions.split(INTEL_EXPECTATION_CONTRACT).length,2);
console.log('Intel expectations: receipt checks, Predictions drafts, stays in the reading flow, in the Intel contract');
