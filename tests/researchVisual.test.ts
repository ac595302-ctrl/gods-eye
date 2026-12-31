import assert from 'node:assert/strict';import {parseResearchVisual,RELEVANT_INTERACTIVE_VISUAL_CONTRACT,researchVisualSources} from '../src/shared/researchVisual';
const good={version:1,kind:'graph',title:'Recorded connections',items:[{id:'a',label:'A',citationIds:['C1']},{id:'b',label:'B'}],edges:[{source:'a',target:'b',label:'Recorded relationship'}]};
assert.equal(parseResearchVisual(JSON.stringify(good)).edges?.length,1);
for(const bad of [{...good,script:'fetch("/private")'},{...good,items:[{id:'a',label:'A'},{id:'a',label:'Alias'}]},{...good,edges:[{source:'a',target:'missing'}]},{...good,kind:'timeline'},{...good,kind:'scenario'}])assert.throws(()=>parseResearchVisual(JSON.stringify(bad)));
assert.throws(()=>parseResearchVisual('X'.repeat(25000)),/budget/);assert.match(RELEVANT_INTERACTIVE_VISUAL_CONTRACT,/Do not decorate every answer/);assert.match(RELEVANT_INTERACTIVE_VISUAL_CONTRACT,/no scripts/i);
console.log('Interactive view strict local-data schema, identity/edge/date/numeric bounds and relevance-first instructions passed.');

const publicItem={id:'public',label:'Observed event',citationUrls:['https://example.com/record#section']};
assert.equal(parseResearchVisual(JSON.stringify({...good,items:[publicItem],edges:[]})).items[0].citationUrls?.length,1);
const receipt={id:'W:host-turn:1',provider:'news' as const,remoteId:'observed',title:'Actual retained receipt',url:'https://example.com/record'};
assert.deepEqual(researchVisualSources(publicItem,[receipt]).found,[receipt]);
assert.deepEqual(researchVisualSources({...publicItem,citationUrls:['https://example.com/unobserved']},[receipt]).missing,['https://example.com/unobserved']);
for(const bad of [{...publicItem,citationIds:['turn8view1']},{...publicItem,citationUrls:['javascript:alert(1)']},{...publicItem,citationUrls:['https://user:password@example.com/']}])assert.throws(()=>parseResearchVisual(JSON.stringify({...good,items:[bad],edges:[]})));
assert.match(RELEVANT_INTERACTIVE_VISUAL_CONTRACT,/never put internal search references/);

const qualitative={...good,kind:'compare',items:[{id:'a',label:'Observed capability',value:'Near and mid infrared',citationIds:['C1']}],edges:[]};assert.equal(parseResearchVisual(JSON.stringify(qualitative)).items[0].value,'Near and mid infrared');for(const kind of ['scenario','timeline','graph'])assert.throws(()=>parseResearchVisual(JSON.stringify({...qualitative,kind,note:'Precision retained'})));assert.throws(()=>parseResearchVisual(JSON.stringify({...qualitative,items:[{id:'a',label:'A',value:'x'.repeat(501)}]})));assert.throws(()=>parseResearchVisual(JSON.stringify({...qualitative,items:[{id:'a',label:'A',value:1e15}]})));
