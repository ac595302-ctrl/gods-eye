import assert from 'node:assert/strict';
import {sourcesNeedingAttention} from '../src/features/intel-search/ui/sourceAttention';

const baseline='article:https://example.test/a';
const pin=(id:string,state?:'unavailable'|'unchanged')=>({id,kind:'note',text:id,evidence:[],context:{kind:'article',title:'Source '+id,url:'https://example.test/'+id},...(state?{contextCheck:{state,checkedAt:'2026-10-31T00:00:00.000Z',detail:'Could not read it.',baseline}}:{})}) as never;
const trace=(id:string,tool:string,state:'failed'|'completed',error?:string)=>({id,tool,summary:'Step '+id,state,...(error?{error}:{})});
const rows=sourcesNeedingAttention([pin('a','unavailable'),pin('b','unchanged'),pin('c')],[trace('g','gmail_search','failed','Gmail sign-in expired'),trace('x','x_read','failed'),trace('ok','gmail_read','completed'),trace('w','feed_read','failed')]);
assert.deepEqual(rows.map(row=>[row.kind,row.id]),[['pin','a'],['connector','g'],['connector','x']],'only failed checks and connector steps, never an unchecked source');
assert.equal(rows[0].detail,'Could not read it.');
assert.equal(rows[1].detail,'Gmail sign-in expired');
assert.equal(rows[2].detail,'X did not answer this step.');
assert.deepEqual(sourcesNeedingAttention([],[]),[]);
console.log('Only real failures reach the investigation’s attention list.');
