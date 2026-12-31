import assert from 'node:assert/strict';
import {readFullPromptDrafts,writeFullPromptDrafts,fullPromptDraftId,FULL_PROMPT_DRAFT_KEY,type FullPromptDraft} from '../src/features/intel-search/runtime/fullPromptDrafts';
const data=new Map<string,string>(),storage={getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value);}};
const first:FullPromptDraft={nodeId:'entry',nodeName:'Coordinator',role:'alco-executive-orchestrator',text:'Full role body\n'+'α'.repeat(45000)+'\nUnapplied instruction.',baseline:'prior-default',updatedAt:1};
writeFullPromptDrafts(storage,{[fullPromptDraftId(first)]:first});assert.equal(readFullPromptDrafts(storage)[0].text,first.text);
const second:FullPromptDraft={...first,nodeId:'scout',role:'discovery-search-scout',nodeName:'Scout',text:'Another unaccepted role draft'};
writeFullPromptDrafts(storage,{[fullPromptDraftId(second)]:second});
const staleEdit={...first,text:'A later coordinator draft',updatedAt:2};writeFullPromptDrafts(storage,{[fullPromptDraftId(staleEdit)]:staleEdit});assert.equal(readFullPromptDrafts(storage).find(x=>x.nodeId==='scout')?.text,second.text,'A write merges another role added by another window');
writeFullPromptDrafts(storage,{[fullPromptDraftId(first)]:null});assert.deepEqual(readFullPromptDrafts(storage),[second]);
const durable=data.get(FULL_PROMPT_DRAFT_KEY);
assert.throws(()=>writeFullPromptDrafts({...storage,setItem(){}},{[fullPromptDraftId(first)]:first}),/could not be kept/);assert.equal(data.get(FULL_PROMPT_DRAFT_KEY),durable);
assert.throws(()=>writeFullPromptDrafts({...storage,setItem(){throw Error('quota');}},{[fullPromptDraftId(first)]:first}),/could not be kept/);assert.equal(data.get(FULL_PROMPT_DRAFT_KEY),durable);
const large=Object.fromEntries(Array.from({length:7},(_,at)=>{const value={...first,nodeId:'unicode-'+at,text:'🙂'.repeat(75000)};return [fullPromptDraftId(value),value];}));assert.throws(()=>writeFullPromptDrafts(storage,large),/no more room/);assert.equal(data.get(FULL_PROMPT_DRAFT_KEY),durable,'Capacity refuses without evicting any older draft');
for(const raw of ['corrupt','{"version":2,"entries":[]}',JSON.stringify({version:1,entries:[first,first]})]){data.set(FULL_PROMPT_DRAFT_KEY,raw);assert.throws(()=>readFullPromptDrafts(storage),/unreadable|unsupported/);assert.throws(()=>writeFullPromptDrafts(storage,{[fullPromptDraftId(second)]:second}),/unreadable|unsupported/);assert.equal(data.get(FULL_PROMPT_DRAFT_KEY),raw);}
console.log('Full-prompt recovery preserves exact text and distinct roles, merges latest durable data, confirms writes and refuses corrupt/unsupported/duplicate/over-capacity stores without eviction.');
