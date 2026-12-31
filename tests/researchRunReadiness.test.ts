import assert from 'node:assert/strict';
import {researchRunBlocker,type ResearchRunReadiness} from '../src/features/ask-ai/ui/research/researchRunReadiness';
const ready:ResearchRunReadiness={active:true,restoringChat:false,chatRestoreFailed:false,running:false,goalBusy:false,uploading:false,enginesLoaded:true,scopeFresh:true,engineReady:true,hasModel:true,hasSelectedSources:true,hasValidDateRange:true,processingAllowed:true,hasQuestion:true};
assert.equal(researchRunBlocker(ready),null);
const blocked:Array<[Partial<ResearchRunReadiness>,RegExp]>=[
 [{active:false},/Open this research view/],[{restoringChat:true},/Opening the saved conversation/],[{chatRestoreFailed:true},/Retry it or start a new chat/],
 [{running:true},/use Stop/],[{goalBusy:true},/Checking the current goal/],[{uploading:true},/files.*uploading/],
 [{enginesLoaded:false},/available models/],[{scopeFresh:false},/Source permissions/],[{engineReady:false},/sign in/],[{hasModel:false},/model.*reasoning/],
 [{hasSelectedSources:false},/selected sources/],[{hasValidDateRange:false},/date range/],[{processingAllowed:false},/processing is off/],[{hasQuestion:false},/Write a question/],
];
for(const [change,reason] of blocked)assert.match(researchRunBlocker({...ready,...change})||'',reason);
assert.match(researchRunBlocker({...ready,scopeFresh:false,hasQuestion:false})||'',/permissions/,'a missing draft must not hide the permission failure');
// A busy or starting server is not a permission failure (26 Nov 2026): the guard still blocks, and says why.
const starting=researchRunBlocker({...ready,scopeFresh:false,scopeRechecking:true})||'';
assert.match(starting,/still starting/); assert.match(starting,/checked again automatically/); assert.doesNotMatch(starting,/could not be checked/);
assert.match(researchRunBlocker({...ready,scopeFresh:false,scopeRechecking:false})||'',/could not be checked/,'after the retries end, the failure is reported');
console.log('Every research submit guard has a specific recoverable cause; valid input alone cannot bypass source permissions.');
