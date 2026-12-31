import assert from 'node:assert/strict';
import {buildSceneFromSpec} from '../src/components/nodeEngine/buildSceneFromSpec';
import {readNodeSceneReply} from '../src/features/neural-map/server/nodeSceneReply';
import {NodePreviewValidator} from '../src/shared/nodeBuildPreview';
import {NodeSceneIncremental} from '../src/features/neural-map/server/nodeSceneIncremental';
import {fitSceneToNodeBudget,MIN_PART_NODES} from '../src/shared/nodeBudget';
import {countSceneSpecNodes,nodeSceneSpecSchema} from '../src/shared/nodeSceneSpec';

// A reply over the node budget is scaled to fit instead of refused (27 Nov 2026: temple-entrance). Expected counts are
// worked out by hand below: one factor R/S for every part, rounded down, with each part held at its minimum.
const box=(id:string,count:number,extra:Record<string,unknown>={})=>({id,label:id,group:'g',shape:'box',size:[1,1,1],at:[0,0,0],count,details:[],...extra});
const scene=(parts:unknown[],points=0,strokes:unknown[]=[])=>({version:1,title:'Budget',summary:'Budget test.',space:'object',basis:{kind:'illustration',note:'Test.'},groups:[{id:'g',label:'G'}],
 parts,points:Array.from({length:points},(_,i)=>({id:`p${i}`,label:`P${i}`,group:'g',at:[i,0,0],details:[]})),links:[],arrangements:[{id:'b',label:'B',description:'B.',axes:[{label:'S'}],layout:'as-built'}],...(strokes.length?{strokes}:{})});

// 1. Inside the budget nothing changes: the very same object comes back, with no note.
{
 const value=scene([box('a',600),box('b',400)]),fitted=fitSceneToNodeBudget(value,1000);
 assert.ok('value' in fitted&&fitted.value===value&&fitted.notes.length===0);
}

// 2. 600,000 + 2 × 300,000 (mirrored) + 1,000 points = 1,201,000 nodes into 1,000,000. Room for parts R = 999,000,
// scalable S = 1,200,000: a = ⌊600,000 · 999,000 / 1,200,000⌋ = 499,500 and b = ⌊300,000 · 0.8325⌋ = 249,750, so
// 499,500 + 2 · 249,750 + 1,000 = 1,000,000 exactly.
{
 const fitted=fitSceneToNodeBudget(scene([box('a',600000),box('b',300000,{mirror:'x'})],1000),1000000);
 assert.ok('value' in fitted);
 const parts=fitted.value.parts as Array<{count:number}>;
 assert.deepEqual(parts.map(part=>part.count),[499500,249750]);
 assert.equal(fitted.notes.length,1);
 assert.match(fitted.notes[0],/scaled to 83\.2% \(1,201,000 → 1,000,000 nodes\) to fit the 1,000,000-node budget; every part, point and stroke is kept/);
}

// 3. A part that would fall under its minimum is held there and the rest share what is left. b = 60 nodes × 400
// copies (60 is under the 100 minimum, so its own 60 is its floor); scaling b by 1e6/2.024e6 would give 29, so it is held
// at 60: R = 1,000,000 − 24,000 = 976,000, S = 2,000,000, a = ⌊100,000 · 0.488⌋ = 48,800; 48,800 · 20 + 24,000 = 1,000,000.
{
 const fitted=fitSceneToNodeBudget(scene([box('a',100000,{repeat:{times:20}}),box('b',60,{repeat:{times:400}})]),1000000);
 assert.ok('value' in fitted);
 assert.deepEqual((fitted.value.parts as Array<{count:number}>).map(part=>part.count),[48800,60]);
 // c is reduced to its minimum of 100 (from 5,000): 2,000 + 1,500 + 100 = 3,600 with a, b scaled.
 const held=fitSceneToNodeBudget(scene([box('a',10000),box('b',10000),box('c',5000)]),3000);
 // S = 25,000 first gives c ⌊5,000 · 3,000 / 25,000⌋ = 600 (above 100), a = b = 1,200: total 3,000; nothing held.
 assert.ok('value' in held);assert.deepEqual((held.value.parts as Array<{count:number}>).map(part=>part.count),[1200,1200,600]);
 const tight=fitSceneToNodeBudget(scene([box('a',100000),box('c',5000)]),1000);
 // c would get ⌊5,000 · 1,000 / 105,000⌋ = 47 < 100: held at 100, then a = ⌊100,000 · 900 / 100,000⌋ = 900.
 assert.ok('value' in tight);assert.deepEqual((tight.value.parts as Array<{count:number}>).map(part=>part.count),[900,100]);
 assert.match(tight.notes[0],/1 part held at the minimum of 100 per copy/);
}

// 4. Refused only when even the minimum does not fit: 20 parts × 800 copies × 100 + 1,000 points = 1,601,000.
{
 const parts=Array.from({length:20},(_,i)=>box(`a${i}`,5000,{repeat:{times:400},mirror:'y'}));
 const fitted=fitSceneToNodeBudget(scene(parts,1000),1000000);
 assert.ok('problem' in fitted);
 assert.match(fitted.problem,/needs at least 1,601,000 nodes even with every part at its minimum \(100 nodes per copy/);
 // Points and stroke vertices are never scaled: 100 nodes of part and 2 stroke vertices do not fit in 101.
 const stroke=fitSceneToNodeBudget(scene([box('a',100)],0,[{id:'w',label:'W',group:'g',path:[[0,0,0],[1,0,0]],details:[]}]),101);
 assert.ok('problem' in stroke&&/at least 102 nodes/.test(stroke.problem));
 assert.equal(MIN_PART_NODES,100);
}

// 5. The reply reader fits the scene, names it in adjustments, and the result parses and builds at that size; a reply
// inside the budget is read exactly as before.
{
 const over=scene([box('a',90000),box('b',60000,{mirror:'z'})],10);
 const read=readNodeSceneReply(JSON.stringify(over),undefined,[],100000);
 assert.ok('spec' in read,'problem' in read?read.problem:'');
 // R = 99,990, S = 210,000: a = ⌊90,000 · 99,990 / 210,000⌋ = 42,852, b = ⌊60,000 · 99,990 / 210,000⌋ = 28,568; with b
 // mirrored and 10 points the scene has 42,852 + 57,136 + 10 = 99,998 nodes (rounding down leaves 2 spare).
 assert.deepEqual(read.spec.parts.map(part=>part.count),[42852,28568]);
 assert.equal(countSceneSpecNodes(read.spec),99998);
 assert.ok(read.adjustments.some(note=>/node counts scaled to 47\.6% \(210,010 → 99,998 nodes\)/.test(note)));
 assert.equal(buildSceneFromSpec(read.spec).cloud!.part.length,99998);
 const inside=scene([box('a',900),box('b',100)]),plain=readNodeSceneReply(JSON.stringify(inside),undefined,[],1000);
 assert.ok('spec' in plain);assert.deepEqual(plain.adjustments,[]);
 assert.deepEqual(plain.spec,nodeSceneSpecSchema.parse(inside),'a reply inside the budget is read exactly as before');
}

// 6. The streamed preview checks every item but stops drawing at the budget instead of stopping the run.
{
 const header={version:1,title:'Budget',summary:'Budget test.',space:'object',basis:{kind:'illustration',note:'Test.'},groups:[{id:'g',label:'G'}]};
 const validator=new NodePreviewValidator(100);
 assert.ok(validator.accept({type:'preview-start',header,evidenceIds:[]}));
 assert.ok(validator.accept({type:'preview-part',part:box('a',60)}));
 assert.equal(validator.accept({type:'preview-part',part:box('b',60)}),null,'over the budget: checked, not drawn');
 assert.equal(validator.overBudget,1);assert.equal(validator.count,60);
 assert.ok(validator.accept({type:'preview-part',part:box('c',40)}),'a later item that fits is still drawn');
 assert.throws(()=>validator.accept({type:'preview-part',part:box('b',10)}),/Duplicate/,'a skipped item still counts for duplicates');
 assert.throws(()=>validator.accept({type:'preview-part',part:{...box('d',10),group:'missing'}}),'a skipped item is still checked');
}
// 7. The server's streamed preview of an over-budget reply (the temple case) draws parts until the budget and keeps
// reading; the complete reply is then scaled by the reader. Before 27 Nov the preview threw and the reply was lost.
{
 const over=scene([box('a',700),box('b',700),box('c',700)]),events:Array<{type:string}>=[];
 const stream=new NodeSceneIncremental(1000,[],event=>events.push(event));
 assert.doesNotThrow(()=>{for(const char of JSON.stringify(over))stream.feed(char);});
 assert.equal(events.filter(event=>event.type==='preview-part').length,1,'only the part that fits is drawn while streaming');
 const read=readNodeSceneReply(JSON.stringify(over),undefined,[],1000);
 // 2,100 into 1,000: ⌊700 · 1,000 / 2,100⌋ = 333 each, 999 in all.
 assert.ok('spec' in read);assert.deepEqual(read.spec.parts.map(part=>part.count),[333,333,333]);
}

console.log('node budget ok');
