/** Real public-world qualification, isolated from the operator profile and sources. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {mergeResearchCitation} from '../src/shared/researchCitationUpdates';
import {ResearchInlineImages,inspectInlineImage} from '../src/features/ask-ai/server/research/inlineImages';
import {parseResearchVisual,researchVisualSources} from '../src/shared/researchVisual';
import { studioReportSchema, publicationReportTitle } from '../src/features/report-studio/contracts/report';
import { completeReportAnswer } from '../src/features/report-studio/runtime/reportContext';
import { mergeResearchMessage, type ResearchMessage } from '../src/shared/researchMessages';
import type { ResearchEvent } from '../src/shared/externalResearch';
if(!process.argv.includes('--native'))throw Error('Native model work requires explicit --native.');
const spaceReport=process.argv.includes('--space-report');
const question=spaceReport?'Create a richly illustrated research report about the James Webb Space Telescope: what its design makes possible, two concrete source-backed science examples, and a useful comparison with Hubble. Use public primary sources, real source photographs, an understandable chronology and a supported comparison or relationship visual where helpful. Use public_source_media on exact retrieved NASA/ESA/STScI page URLs to obtain actual usable image URLs; include at least one materially relevant Markdown image with its source-page attribution. Do not guess image URLs, invent performance figures or replace photos with generated illustrations. Keep the report thoughtful, readable and subject-specific.':'Create a report on Epstein.';
const root=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-public-report-'));
const previous=Object.fromEntries(['GODS_EYE_DATA_DIR','GODS_EYE_WORLD_MEMORY_DIR','GODS_EYE_WORKSPACE_DB'].map(key=>[key,process.env[key]]));
process.env.GODS_EYE_DATA_DIR=root;process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'memory');process.env.GODS_EYE_WORKSPACE_DB=path.join(root,'workspace.sqlite');
const [{createCodexResearchEngine},{ResearchService},{FeedResearchSourceIndex},{NeuralResearchSources},{IntelRuntimeStore},{reportWorkflow},{splitAnswerVisuals}]=await Promise.all([
  import('../src/features/ask-ai/server/research/codexEngine'),import('../src/features/ask-ai/server/research/researchService'),import('../src/features/ask-ai/server/research/feedSources'),import('../src/features/ask-ai/server/research/neuralSources'),import('../src/platform/memory/server/intelRuntimeStore'),import('../src/features/report-studio/runtime/reportWorkflow'),import('../src/features/ask-ai/runtime/answerVisuals'),
]);
const engine=createCodexResearchEngine(),index=new FeedResearchSourceIndex(':memory:'),memory=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
const service=new ResearchService({engines:[engine],feedSources:index,neuralSources:new NeuralResearchSources(memory),scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'isolated-public-report-qualification',invoke:async()=>{throw Error('Private sources and actions are unavailable.');}});
const owner=new AbortController(),guard=setTimeout(()=>owner.abort(),620000),events:ResearchEvent[]=[],started=Date.now();
try{
  const status=await engine.status(owner.signal),model=status.models.find(item=>item.id==='gpt-6-luna'&&item.efforts.includes('max'));
  if(!status.authenticated||!model)throw Error('Existing native account does not offer Luna/max. No fallback.');
  await service.runFeed({requestKey:crypto.randomUUID(),purpose:'report',surface:'intel',engine:'codex',model:model.id,effort:'max',selectedIds:[],intelWorkflow:reportWorkflow(),mediaMode:'rich',question},event=>{events.push(event);if(event.type==='trace'&&['report_synthesis','codex_context_compaction'].includes(event.trace.tool))console.log(JSON.stringify({elapsedMs:Date.now()-started,lifecycle:event.trace.tool,state:event.trace.state}));},owner.signal);
  const terminal=[...events].reverse().find(event=>event.type==='completed');
  const capture={label:'Actual Luna/max output on public-world research, isolated empty memory; not an operator-profile rerun',model:model.id,effort:'max',elapsedMs:Date.now()-started,events};
  const base='output/ask-ai-repair/native/'+(spaceReport?'report-webb-public-max':'report-public-max');await fs.mkdir(path.dirname(base),{recursive:true});
  await fs.writeFile(base+'-attempt-'+Date.now()+'.json',JSON.stringify(capture));
  if(terminal?.type!=='completed'||terminal.state!=='completed')throw Error('Public report did not complete: '+(terminal?.type==='completed'?terminal.error:'No terminal receipt.'));
  const messages=events.reduce((items,event)=>event.type==='message'||event.type==='message_delta'?mergeResearchMessage(items,event):items,[] as ResearchMessage[]);
  const answer=completeReportAnswer({answer:terminal.answer,messages});
  if(events.some(event=>event.type==='agent'))throw Error('Standard report unexpectedly dispatched experts.');
  if(!/^# /m.test(answer)||(answer.match(/^## /gm)||[]).length<3)throw Error('Report lacks substantial document structure.');
  if(events.filter(event=>event.type==='citation').length<3)throw Error('Report lacks observed public-source receipts.');
  const visuals=splitAnswerVisuals(answer).visuals;if(!visuals.some(item=>item.language==='godseye-ui'))throw Error('Report lacks a valid useful supported visual.');
  const citations=events.reduce((sources,event)=>event.type==='citation'?mergeResearchCitation(sources,event.citation):sources,[] as import('../src/shared/externalResearch').ResearchCitation[]);
  for(const artifact of visuals.filter(item=>item.language==='godseye-ui')){let view;try{view=parseResearchVisual(artifact.content);}catch{throw Error('Interactive report visual failed the supported schema; original output retained.');}if(view.items.some(item=>researchVisualSources(item,citations).missing.length))throw Error('Interactive report contains unobserved source references.');}
  if(spaceReport&&!/!\[[^\]]*\]\(https:\/\//.test(answer))throw Error('The illustrated report omitted actual source images.');
  if(spaceReport){
    const media=new ResearchInlineImages(),urls=[...new Set([...answer.matchAll(/!\[[^\]]*\]\((https:\/\/[^\s)]+)\)/g)].map(match=>match[1]))],manifest=[];
    const imagesRoot='artifacts/refinement-oct12-report/webb-public-images';await fs.mkdir(imagesRoot,{recursive:true});
    for(const[urlIndex,url]of urls.entries()){if(!citations.some(source=>source.image===url))throw Error('Report embedded an image without the inspected host source-media receipt.');const image=await media.read(url,owner.signal),shape=inspectInlineImage(image.bytes),file='image-'+urlIndex+'.'+(image.mime==='image/png'?'png':image.mime==='image/webp'?'webp':'jpg');await fs.writeFile(imagesRoot+'/'+file,image.bytes);manifest.push({url,file,mime:image.mime,sha256:crypto.createHash('sha256').update(image.bytes).digest('hex'),...shape});}
    if(!manifest.length)throw Error('No actual report images were captured.');await fs.writeFile(imagesRoot+'/manifest.json',JSON.stringify(manifest));
  }
  await fs.writeFile(base+'.json',JSON.stringify(capture));
  const report=studioReportSchema.parse({version:1,id:crypto.randomUUID(),title:publicationReportTitle(answer,'Public-world report qualification'),question,answer,citations,agents:[],createdAt:Date.now(),updatedAt:Date.now()});
  await fs.mkdir('artifacts/refinement-oct12-report',{recursive:true});await fs.writeFile('artifacts/refinement-oct12-report/'+(spaceReport?'native-webb-public-max-report.json':'native-public-max-report.json'),JSON.stringify(report));
  console.log(JSON.stringify({model:model.id,effort:'max',elapsedMs:capture.elapsedMs,answerBytes:Buffer.byteLength(answer),sources:citations.length,toolReceipts:events.filter(event=>event.type==='trace').length,visuals:visuals.length,outcome:'completed',label:capture.label}));
}finally{clearTimeout(guard);owner.abort();await service.dispose();index.close();memory.close();for(const[key,value]of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}await fs.rm(root,{recursive:true,force:true});}
