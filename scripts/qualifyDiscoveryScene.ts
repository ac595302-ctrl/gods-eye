import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createCodexResearchEngine} from '../src/features/ask-ai/server/research/codexEngine';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import {ResearchAttachments} from '../src/features/ask-ai/server/research/attachments';
import {splitAnswerVisuals} from '../src/features/ask-ai/runtime/answerVisuals';
import type {ResearchEvent} from '../src/shared/externalResearch';
if(!process.argv.includes('--native'))throw Error('Explicit --native is required; existing signed-in plan only.');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-discovery-native-')),previous=process.env.GODS_EYE_DATA_DIR,previousMemory=process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_DATA_DIR=root;process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'memory');
const protocol:Array<Record<string,unknown>>=[];
const hash=(value:unknown)=>typeof value==='string'?createHash('sha256').update(value).digest('hex').slice(0,10):null;
const captureProtocol=process.argv.includes('--protocol-shape');
if(captureProtocol&&!process.env.GODS_EYE_CODEX_PATH)throw Error('Protocol capture requires the explicit installed native executable path.');
const engine=createCodexResearchEngine({runTimeoutMs:420000,...(captureProtocol?{codexPath:process.env.GODS_EYE_CODEX_PATH,processFactory(command,args,options){
 const child=spawn(command,args,options);let lines='';child.stdout?.on('data',chunk=>{lines+=String(chunk);let end;while((end=lines.indexOf('\n'))>=0){const line=lines.slice(0,end);lines=lines.slice(end+1);try{const message=JSON.parse(line),params=message.params||{},result=message.result||{};if(message.method||result.thread||result.turn){if(protocol.length>=250)protocol.shift();protocol.push({method:message.method||'rpc-response',keys:Object.keys(params),thread:hash(params.threadId||params.thread?.id||result.thread?.id),turn:hash(params.turnId||params.turn?.id||result.turn?.id),turnKeys:params.turn?Object.keys(params.turn):undefined});}}catch{}}});return child;
}}:{} )}),index=new FeedResearchSourceIndex(':memory:'),owner=new AbortController(),timer=setTimeout(()=>owner.abort(),450000);
let service:ResearchService|undefined;
try{
 const status=await engine.status(owner.signal),model=status.models.find(item=>item.id==='gpt-6-luna'&&item.efforts.includes('high'));
 console.log(JSON.stringify({authenticated:status.authenticated,models:status.models.map(item=>({id:item.id,efforts:item.efforts})),installed:status.installed}));
 if(!status.authenticated||!model)throw Error('Existing native Luna high is unavailable. No substitution or credential fallback.');
 const recording=JSON.parse(await fs.readFile('output/discovery-refinement/public-reporting.json','utf8'));
 const sources=recording.articles.filter(article=>article.image).filter((article,index,all)=>all.findIndex(other=>other.source===article.source)===index).slice(0,6);
 if(sources.length<3)throw Error('At least three actual publisher records with images are required.');index.register(sources);
 service=new ResearchService({engines:[engine],feedSources:index,attachments:new ResearchAttachments(),scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'public-discovery-editorial-qualification',invoke:async()=>{throw Error('No private tools or external connectors in this qualification.');}});
 const events:ResearchEvent[]=[];
 await service.runFeed({requestKey:crypto.randomUUID(),surface:'feed',contextKey:'news',sceneMode:'reconstruct',engine:'codex',model:model.id,effort:'high',selectedIds:sources.map(item=>item.id),mediaMode:'rich',question:'Give me a visual briefing of these selected publisher stories. Use only the source excerpts and actual source photos supplied here, with each source date visible; do not search outside this set, use private sources, subagents or generated images. Choose an editorial multimedia composition that makes these reports easy to scan and understand: a strong source-backed visual lead, varied story sizes, concise explanations and useful source/category selection where supported. This expanded view owns the feature canvas. Match God’s Eye’s near-black navy glass, restrained cyan/blue accents, readable system typography and fine separators. Avoid generic boxed dashboards, giant blank panels, stacked redundant headings or tiny text. Take advantage of the existing semantic presentation primitives where useful. Do not repeat a full essay inside the view or recreate the app chrome. Make it responsive with natural scrolling and real data-scene-source controls; selection controls must work from an empty state. Article photographs may be archive/context imagery: preserve that distinction. Do not invent scores, prices, weather, source counts, corroboration or links between unrelated events. Return a short cited synthesis and one complete godseye-scene program.'},event=>{events.push(event);if(event.type==='trace')console.log(event.trace.tool+': '+event.trace.state);},owner.signal);
 await fs.mkdir('output/discovery-refinement/native',{recursive:true});await fs.writeFile('output/discovery-refinement/native/editorial-attempt.json',JSON.stringify({kind:'Actual signed-in native Codex output on public publisher records; no private sources or new model installation',model:model.id,events}));
 const final=[...events].reverse().find(event=>event.type==='completed');if(final?.type!=='completed'||final.state!=='completed')throw Error('Native editorial qualification did not complete.');if(!splitAnswerVisuals(final.answer).visuals.some(item=>item.language==='godseye-scene'))throw Error('No scene program was returned.');await fs.copyFile('output/discovery-refinement/native/editorial-attempt.json','output/discovery-refinement/native/editorial.json');console.log(JSON.stringify({model:model.id,characters:final.answer.length,citations:events.filter(event=>event.type==='citation').length}));
}finally{await fs.mkdir('output/discovery-refinement/native',{recursive:true});await fs.writeFile('output/discovery-refinement/native/protocol-shape.json',JSON.stringify(protocol,null,2));clearTimeout(timer);owner.abort();await service?.dispose();if(!service)await engine.dispose();index.close();if(previous===undefined)delete process.env.GODS_EYE_DATA_DIR;else process.env.GODS_EYE_DATA_DIR=previous;if(previousMemory===undefined)delete process.env.GODS_EYE_WORLD_MEMORY_DIR;else process.env.GODS_EYE_WORLD_MEMORY_DIR=previousMemory;await fs.rm(root,{recursive:true,force:true});}
