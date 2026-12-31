import assert from 'node:assert/strict';
import type {ReviewAnswerInput,ReviewBoard,ReviewDecision,ReviewOutcome,ReviewReceipt} from '../src/shared/reviewDecisions';

// Memory Review in the page: an answer leaves the board at once, is sent in steps, and comes back when Memory refuses it;
// Undo sends exactly the receipts; a board that was read before an answer never shows the answered record again.
const seen=new EventTarget();
Object.defineProperty(globalThis,'window',{value:seen,configurable:true});
const decision=(key:string,kind:ReviewDecision['kind'],count:number,prefix=kind==='articles'?'article':'record'):ReviewDecision=>({key,kind,about:key,items:Array.from({length:count},(_,index)=>({ref:`${prefix}:${key}-${index}`,text:`${key} ${index}`,objectId:`${key}-${index}`}))});
let waiting:ReviewDecision[]=[],refuse=new Set<string>(),hold:Promise<void>|null=null;
const sent:Array<{path:string;refs:string[]}>=[],asked:string[]=[];
const reply=(value:unknown,ok=true)=>({ok,json:async()=>JSON.parse(JSON.stringify(value))}) as Response;
globalThis.fetch=(async(url:string,init?:RequestInit)=>{
 const path=url.split('/review')[1],body=init?.body?JSON.parse(String(init.body)):null;
 if(!body){asked.push(path);const board:ReviewBoard={decisions:waiting,records:0,behind:{statements:0,articles:0},later:0,checkedAt:''};const answer=reply(board);if(hold)await hold;return answer;}
 const rows=(body.answers||body.receipts) as Array<ReviewAnswerInput&ReviewReceipt>;sent.push({path,refs:rows.map(row=>row.ref)});
 const outcomes:ReviewOutcome[]=rows.map(row=>refuse.has(row.ref)?{ref:row.ref,ok:false,error:'It was changed elsewhere.'}:{ref:row.ref,ok:true,...(body.answers?{receipt:{ref:row.ref,answer:row.answer}}:{})});
 return reply({outcomes});
}) as typeof fetch;
const store=await import('../src/features/unified-memory/ui/review/reviewStore');
const keys=()=>store.reviewState().board!.decisions.map(entry=>`${entry.key} ${entry.items.length}`);

waiting=[decision('one','statements',30),decision('two','statements',2),decision('three','statements',1),decision('news','articles',12)];
await store.readReview();
assert.deepEqual(keys(),['one 30','two 2','three 1','news 12']);
assert.equal(store.reviewState().board!.records,45);

// Answered: gone at once, before the server spoke; 30 records go in two steps; the unticked one says no.
const [one]=store.reviewState().board!.decisions;
store.keepReviewDraft('one',{left:new Set(['record:one-3']),sourceOnly:false,note:''});
store.answerReview([one],'yes','Kept 29 statements',{left:new Set(['record:one-3'])});
assert.deepEqual(keys(),['two 2','three 1','news 12']);
assert.equal(store.reviewDraft('one'),undefined,'the ticks of an answered decision are forgotten');
assert.deepEqual(store.reviewState().tally,{yes:29,no:1,later:0});
await store.reviewSettled();
assert.deepEqual(sent.map(row=>row.refs.length),[25,5]);
assert.equal(store.reviewState().answered[0].receipts.find(row=>row.ref==='record:one-3')!.answer,'no');

// Undo sends the receipts back and the decision stands first again.
sent.length=0;store.undoReview();
assert.deepEqual(keys(),['one 30','two 2','three 1','news 12']);
assert.deepEqual(store.reviewState().tally,{yes:0,no:0,later:0});
await store.reviewSettled();
assert.deepEqual(sent.map(row=>[row.path,row.refs.length]),[['/undo',25],['/undo',5]]);

// Articles go five at a time, because each one is written with its people and places.
sent.length=0;store.answerReview([store.reviewState().board!.decisions[3]],'yes','Added 12 articles');await store.reviewSettled();
assert.deepEqual(sent.map(row=>row.refs.length),[5,5,2]);

// A record that Memory refuses comes back with its reason; the others stay answered.
refuse=new Set(['record:two-1']);
store.answerReview([store.reviewState().board!.decisions[1]],'yes','Kept 2 statements');await store.reviewSettled();
assert.deepEqual(keys(),['two 1','one 30','three 1']);
assert.equal(store.reviewState().problems['record:two-1'],'It was changed elsewhere.');
assert.equal(store.reviewState().tally.yes,13);
refuse=new Set();

// A read that started before the answer was written must not bring the record back.
let open=()=>{};hold=new Promise(resolve=>{open=resolve;});
const late=store.readReview();
store.answerReview(store.reviewState().board!.decisions.filter(entry=>entry.key==='three'),'later','Put off');assert.equal(store.reviewState().board!.later,1,'what was put off can be shown again at once');await store.reviewSettled();
open();hold=null;await late;
assert.ok(!keys().some(key=>key.startsWith('three')),'the older board does not show it again');
// A read after the write is believed: a record that waits again is shown.
await new Promise(resolve=>setTimeout(resolve,3));await store.readReview();
assert.ok(keys().includes('three 1'));

// An alert's record comes along and its decision stands first; later reads of the board keep it in.
asked.length=0;await store.readReview({focus:'record:three-0'});
assert.equal(store.reviewState().board!.decisions[0].key,'three');
await store.readReview();
assert.deepEqual(asked,['?focus=record%3Athree-0','?focus=record%3Athree-0']);
// Without a connection the board stays and the reason is said.
const online=globalThis.fetch;globalThis.fetch=(async()=>{throw Error('No connection.');}) as typeof fetch;
await store.readReview();
assert.equal(store.reviewState().error,'No connection.');assert.ok(keys().length);
globalThis.fetch=online;
console.log('Review in the page: answers, steps, refusals, Undo and late reads');
