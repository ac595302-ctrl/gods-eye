import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ResearchActivity from '../src/features/ask-ai/ui/research/ResearchActivity';
import {nativeWebTraceSummary} from '../src/features/ask-ai/server/research/nativeWebPolicy';
assert.equal(nativeWebTraceSummary('fixture',{type:'openPage',url:'https://example.test'}),'Open page · https://example.test');
assert.equal(nativeWebTraceSummary('fixture',{type:'findInPage',url:'https://example.test',pattern:'dates'}),'Find in page · https://example.test · dates');
assert.equal(nativeWebTraceSummary('synthetic search',{type:'search'}),'Search · synthetic search');
assert.equal(nativeWebTraceSummary('x'.repeat(3000),{}).length,1000);
const html=renderToStaticMarkup(<ResearchActivity traces={[{id:'receipt',tool:'codex_web_search',summary:'<script>never execute()</script>',state:'completed'}]}/>);
assert.match(html,/Native web/);assert.match(html,/No interactive browser capture is connected/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script|<iframe|href=/);
const bounded=renderToStaticMarkup(<ResearchActivity traces={Array.from({length:80},(_,index)=>({id:String(index),tool:'fixture',summary:'Bounded receipt '+index,state:'completed'}))}/>);
assert.equal((bounded.match(/class="research-activity-row"/g)||[]).length,64);
// Steps that say the same stand once.
const repeated=renderToStaticMarkup(<ResearchActivity traces={Array.from({length:5},(_,index)=>({id:String(index),tool:'fixture',summary:'The same receipt',state:'completed'}))}/>);
assert.equal((repeated.match(/class="research-activity-row"/g)||[]).length,1);
console.log('Receipt-only native search/open/find activity, display bounds, literal untrusted content and no remote embedding passed.');
