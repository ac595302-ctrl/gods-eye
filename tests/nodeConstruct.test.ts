import assert from 'node:assert/strict';
import {readNodeConstruct,constructNodeCount} from '../src/shared/nodeConstruct';
import {parseNodeConstructLaunch} from '../src/shared/nodeConstructLocator';
const spec={version:1,title:'Receipt model',summary:'Synthetic qualification scene.',space:'object',basis:{kind:'illustration',note:'No observed evidence.'},groups:[{id:'a',label:'Deck'}],parts:[{id:'deck',label:'Deck',group:'a',shape:'box',size:[2,1,3],at:[0,0,0],count:5,repeat:{times:3,move:[1,0,0]},mirror:'x'}],points:[{id:'p1',label:'First',group:'a',at:[0,0,0]},{id:'p2',label:'Second',group:'a',at:[1,0,0]}],links:[['p1','p2']],arrangements:[{id:'built',label:'Built',description:'Position is schematic.',axes:[{label:'Distance'}],layout:'as-built'}]};
const content={spec,request:'Keep the evidence identities',model:'fixture',effort:'high',evidenceIds:['article-a'],memoryRecordIds:['wmobj_a'],attachmentExcerpt:{id:'input',title:'input.txt',text:'Retained bounded excerpt'}};
for(const payload of [{content},{data:{content}},content]){
 const saved=readNodeConstruct(payload);assert.ok(saved);assert.equal(constructNodeCount(saved.spec),32,'six copies of five sampled nodes, plus two individual records');assert.equal(saved.request,content.request);assert.deepEqual(saved.memoryRecordIds,['wmobj_a']);assert.deepEqual(saved.attachmentExcerpt,content.attachmentExcerpt);
}
assert.equal(readNodeConstruct({content:{...content,spec:{...spec,parts:[{...spec.parts[0],shape:'execute_code'}]}}}),null);
assert.equal(readNodeConstruct({content:{...content,memoryRecordIds:Array(201).fill('x')}}),null,'never silently omit a canonical parent');
assert.equal(parseNodeConstructLaunch({recordId:'wmobj_a',sourceId:'source',namespace:'app-data',action:'refine',content:{secret:'must not ride navigation'}}),null);
assert.equal(parseNodeConstructLaunch({recordId:'wmobj_a',sourceId:'source',namespace:'app-data',action:'refine'})?.action,'refine');
// F-165: a kept Build input is claimed only when the record attaches the same original.
const kept={originalId:'orig-1',sha256:'a'.repeat(64),bytes:48211};
const withOriginal={...content,originalIds:['orig-1','orig-2'],attachmentExcerpt:{...content.attachmentExcerpt,original:kept},referencePicture:{title:'block.png',originalId:'orig-2',sha256:'b'.repeat(64),bytes:5120}};
const whole=readNodeConstruct({content:withOriginal});
assert.deepEqual(whole?.attachmentExcerpt?.original,kept,'the complete file stays attached to the excerpt');
assert.equal(whole?.referencePicture?.originalId,'orig-2');
const unattached=readNodeConstruct({content:{...withOriginal,originalIds:[]}});
assert.deepEqual(unattached?.attachmentExcerpt,content.attachmentExcerpt,'an original the record does not attach is not claimed; the excerpt stays');
assert.equal(unattached?.referencePicture,undefined);
assert.equal(readNodeConstruct({content:{...withOriginal,attachmentExcerpt:{...content.attachmentExcerpt,original:{...kept,sha256:'not-a-hash'}}}})?.attachmentExcerpt,undefined,'a malformed original is not read as an excerpt either');
console.log('Construct readable contract: wrapper compatibility, independent count, exact references/attachment excerpt and locator-only launch passed.');
