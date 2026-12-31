/** Explicit native public qualification. Never touches the operator chat/memory or enables experts. */
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';
import {mergeResearchCitation} from '../src/shared/researchCitationUpdates';
import type {ResearchEvent,ResearchCitation} from '../src/shared/externalResearch';
if(!process.argv.includes('--native'))throw Error('Explicit --native is required.');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-ordinary-public-'));
const saved=Object.fromEntries(['GODS_EYE_DATA_DIR','GODS_EYE_WORLD_MEMORY_DIR','GODS_EYE_WORKSPACE_DB'].map(key=>[key,process.env[key]]));
process.env.GODS_EYE_DATA_DIR=root;process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'memory');process.env.GODS_EYE_WORKSPACE_DB=path.join(root,'workspace.sqlite');
const {createCodexResearchEngine}=await import('../src/features/ask-ai/server/research/codexEngine');
const {ResearchService}=await import('../src/features/ask-ai/server/research/researchService');
const {FeedResearchSourceIndex}=await import('../src/features/ask-ai/server/research/feedSources');
await fs.mkdir(path.join(root,'native'),{recursive:true});
const engine=createCodexResearchEngine({tempRoot:path.join(root,'native'),sessionRoot:path.join(root,'sessions')}),index=new FeedResearchSourceIndex(':memory:');
const service=new ResearchService({engines:[engine],feedSources:index,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'isolated-ordinary-public-research',invoke:async()=>{throw Error('Private sources and actions unavailable.');}});
const owner=new AbortController(),timer=setTimeout(()=>owner.abort(),390000),events:ResearchEvent[]=[],started=Date.now();
try{
 const status=await engine.status(owner.signal),model=status.models.find(item=>item.id==='gpt-6-luna'&&item.efforts.includes('xhigh'));if(!status.authenticated||!model)throw Error('Existing sign-in does not offer Luna/xhigh. No fallback.');
 await service.runFeed({requestKey:crypto.randomUUID(),surface:'feed',engine:'codex',model:model.id,effort:'xhigh',sceneMode:'reconstruct',selectedIds:[],question:'As of October 13, 2026, what are the most significant developments affecting international shipping routes and energy over the past two days, and how do they connect? Separate confirmed developments from official claims and uncertain effects. Help me understand what matters and what to watch next.'},event=>{events.push(event);if(event.type==='trace'&&event.trace.tool==='research_synthesis')console.log(JSON.stringify({lifecycle:event.trace.tool,state:event.trace.state,elapsedMs:Date.now()-started}));},owner.signal);
 const terminal=[...events].reverse().find(event=>event.type==='completed'),sources=events.filter(event=>event.type==='citation').reduce((all,event)=>mergeResearchCitation(all,event.type==='citation'?event.citation:null!),[] as ResearchCitation[]);
 const captured={label:'Actual ordinary Luna/xhigh public output on isolated empty news storage; no operator chat/model retry or private read',model:model.id,effort:'xhigh',elapsedMs:Date.now()-started,events};
 const base='output/ask-ai-repair/native/ordinary-public-xhigh';await fs.mkdir(path.dirname(base),{recursive:true});await fs.writeFile(base+'-attempt-'+Date.now()+'.json',JSON.stringify(captured));
 if(terminal?.type!=='completed'||terminal.state!=='completed')throw Error('Ordinary public qualification failed: '+(terminal?.type==='completed'?terminal.error:'No terminal receipt.'));
 if(!terminal.answer.trim()||!sources.length)throw Error('Completed output lacks a substantive sourced answer.');
 if(events.some(event=>event.type==='agent'))throw Error('Ordinary research unexpectedly emitted expert activity.');
 await fs.writeFile(base+'.json',JSON.stringify(captured));console.log(JSON.stringify({model:model.id,effort:'xhigh',elapsedMs:captured.elapsedMs,answerBytes:Buffer.byteLength(terminal.answer),sources:sources.length,toolReceipts:events.filter(event=>event.type==='trace').length,outcome:'completed',label:captured.label}));
}finally{clearTimeout(timer);owner.abort();await service.dispose();index.close();for(const[key,value]of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}await fs.rm(root,{recursive:true,force:true});}
