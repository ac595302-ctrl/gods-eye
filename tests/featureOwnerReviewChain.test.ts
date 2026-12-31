import assert from 'node:assert/strict';
import {CHECKPOINT,parseReviews,requirePrefix,reverseReviews} from '../scripts/featureOwnerReviews.mjs';

// Small synthetic byte witnesses. These tests never inspect local Git state.
const file='src/features/example/server/fixture.ts', paths=new Set([file]);
const a='a'.repeat(40), b='b'.repeat(40), c='c'.repeat(40);
const row={file,previous:a,commit:b,reason:'Pin both fields of this record',qualification:'Synthetic fixture, exact fields checked'};
const second={...row,previous:b,commit:c};
const header=JSON.stringify({version:1,checkpoint:CHECKPOINT})+'\n';
const bytes=(...rows:unknown[])=>Buffer.from(header+rows.map(item=>JSON.stringify(item)+'\n').join(''));
const reviewed=bytes(row,second);
const parse=(...rows:unknown[])=>parseReviews(bytes(...rows),paths);
const chain=parse(row,second).get(file)!;
assert.equal(chain.length,2);
assert.equal(parse().size,0);
requirePrefix(bytes(row),reviewed);
for(const changed of [bytes(),bytes({...row,reason:'Review changed after commit'},second),bytes(second,row)]){
  assert.throws(()=>requirePrefix(bytes(row),changed));
}
for(const bad of [{file:'src/features/retired.ts'},{file:'../other'},{previous:'abc'},
    {commit:b.slice(0,9)},{commit:a},{commit:b.toUpperCase()},{commit:b+'~'},
    {qualification:''},{reason:' '},{disabled:true}]){
  assert.throws(()=>parse({...row,...bad}));
}
assert.throws(()=>parse(row,row));
assert.throws(()=>parse(row,{...second,previous:a}));
assert.throws(()=>parse(row,{...second,commit:a}));
assert.throws(()=>parseReviews(Buffer.from(header+JSON.stringify(row)),paths));
assert.throws(()=>parseReviews(Buffer.from(header+JSON.stringify(row).replace('{','{"commit":"substituted",')+'\n'),paths));
const contents=new Map([[CHECKPOINT,'original'],[a,'original'],[b,'review one'],[c,'review two']]);
const history={
  expand:(id:string)=>id==='aaa'?a:id,
  blob:(id:string,name:string)=>{assert.equal(name,file);assert.ok(contents.has(id));return Buffer.from(contents.get(id)!);},
  lastChange:(id:string,name:string)=>{assert.equal(name,file);return id==='HEAD'?c:id;},
  ancestor:(before:string,after:string)=>{assert.ok(before===a&&after===b||before===b&&after===c);},
};
const now=Buffer.from('review two');
assert.deepEqual(reverseReviews(file,now,chain,'aaa',history),Buffer.from('original'));
assert.deepEqual(reverseReviews(file,now,chain,undefined,history),Buffer.from('original'));
assert.equal(reverseReviews(file,now,undefined,undefined,history),now);
assert.throws(()=>reverseReviews(file,now,chain,c,history));
for(const changed of [Buffer.from('review one'),Buffer.from('review two\n'),Buffer.concat([now,Buffer.from([0xff])])]){
  assert.throws(()=>reverseReviews(file,changed,chain,'aaa',history));
}
for(const override of [{lastChange:()=>b},{lastChange:()=>c},{ancestor(){throw Error('unrelated history');}},
    {blob:(id:string)=>Buffer.from(id===b?'review two':contents.get(id)!)}]){
  assert.throws(()=>reverseReviews(file,now,chain,'aaa',{...history,...override}));
}
contents.set(CHECKPOINT,'someone else');
assert.throws(()=>reverseReviews(file,now,chain,undefined,history));
console.log('Feature owner review chain checks passed.');
