import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createCodexResearchEngine} from '../src/features/ask-ai/server/research/codexEngine';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import {splitAnswerVisuals} from '../src/features/ask-ai/runtime/answerVisuals';
import type {ResearchEvent} from '../src/shared/externalResearch';
if(!process.argv.includes('--native'))throw Error('Explicit --native qualification only. No account/provider call in tests.');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-market-scene-')),previous=process.env.GODS_EYE_DATA_DIR;
process.env.GODS_EYE_DATA_DIR=root;
const engine=createCodexResearchEngine({runTimeoutMs:180000}),index=new FeedResearchSourceIndex(':memory:'),owner=new AbortController(),timer=setTimeout(()=>owner.abort(),190000);
let service:ResearchService|undefined;
try{
  const status=await engine.status(owner.signal),model=status.models.find(item=>item.id==='gpt-6-luna'&&item.efforts.includes('xhigh'));
  if(!status.authenticated||!model)throw Error('Existing Luna xhigh sign-in unavailable; no key or model fallback.');
  const sources=[
    {id:'tesla-q1',title:'Tesla first-quarter 2024 results release',source:'Tesla Investor Relations',pubDate:'2024-04-23',link:'https://ir.tesla.com/press-release/tesla-releases-first-quarter-2024-financial-results',contentSnippet:'Tesla reports publishing its first-quarter results on April 23, 2024. The separately announced webcast time is not an exact release timestamp.'},
    {id:'tesla-q2',title:'Tesla second-quarter 2024 results release',source:'Tesla Investor Relations',pubDate:'2024-07-23',link:'https://ir.tesla.com/press-release/tesla-releases-second-quarter-2024-financial-results',contentSnippet:'Tesla reports publishing its second-quarter results on July 23, 2024. No price effect is asserted by this source.'},
    {id:'tesla-q3',title:'Tesla third-quarter 2024 results release',source:'Tesla Investor Relations',pubDate:'2024-10-23',link:'https://ir.tesla.com/press-release/tesla-releases-third-quarter-2024-financial-results',contentSnippet:'Tesla reports publishing its third-quarter results on October 23, 2024. The webcast and publication times remain distinct.'},
  ];index.register(sources);
  service=new ResearchService({engines:[engine],feedSources:index,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'public-market-qualification',invoke:async()=>{throw Error('No private or trading actions');}});
  const events:ResearchEvent[]=[],started=Date.now();
  await service.runFeed({surface:'feed',contextKey:'stock:TSLA',deskContext:{desk:'stock',symbol:'TSLA',watchlist:[]},engine:'codex',model:model.id,effort:'xhigh',sceneMode:'reconstruct',selectedIds:sources.map(source=>source.id),requestKey:crypto.randomUUID(),question:'Show TSLA provider historical closing observations across 2024 and the three supplied company results-release dates in ONE cohesive visual. Call market_history for TSLA from 2024-01-01 to 2025-01-01 with interval 1wk. Use only its complete actual series and the three supplied source receipts with their stated coverage; excerpt-only receipts do not establish a successful publisher-body read. Put event markers on the SAME calendar axis, not a standalone event timeline beside another chart. Weekly timestamps are provider period buckets, not exact closing-trade instants; markers keep their actual day dates without an invented price at that instant. No intraday reaction, causal price effect, trading advice, external research, files or agents. Compose an elegant wide plot with readable price units/months and source-linked selected-event detail immediately beneath it, plus compact observation inspection. Controls select the three events and inspect actual source IDs; no fake buttons or separate automatic native chart. Use data.view.marketHistory.points rather than embedding invented arrays. Return concise cited prose and one compact complete godseye-scene program, about 4–6KB. No foreignObject or chart image. Preserve provider-close/corporate-action basis and historical/not-live provenance.'},event=>{events.push(event);if(event.type==='trace')console.log(JSON.stringify({elapsedMs:Date.now()-started,tool:event.trace.tool,state:event.trace.state}));},owner.signal);
  const capture={label:'Actual native Luna xhigh output with public provider history and three supplied Tesla release receipts with actual retrieval coverage; historical, not live or causal/trading analysis',events},final=events.filter(event=>event.type==='completed').at(-1);
  await fs.mkdir('output/ask-ai-repair/native',{recursive:true});await fs.writeFile('output/ask-ai-repair/native/stock-attempt-'+Date.now()+'.json',JSON.stringify(capture));
  if(final?.type!=='completed'||final.state!=='completed')throw Error('Market scene qualification failed: '+(final?.type==='completed'?final.error:'No terminal receipt'));
  const view=events.filter(event=>event.type==='view').at(-1);
  if(view?.type!=='view'||!view.view.marketHistory||view.view.marketHistory.points.length<40)throw Error('The requested actual history was not published.');
  if(splitAnswerVisuals(final.answer).visuals.filter(visual=>visual.language==='godseye-scene').length!==1)throw Error('One integrated supported scene was not produced.');
  await fs.writeFile('output/ask-ai-repair/native/stock.json',JSON.stringify(capture));
  console.log(JSON.stringify({model:model.id,historyPoints:view.view.marketHistory.points.length,answerBytes:Buffer.byteLength(final.answer),basis:view.view.marketHistory.basis}));
}finally{clearTimeout(timer);owner.abort();await service?.dispose();if(!service)await engine.dispose();index.close();if(previous===undefined)delete process.env.GODS_EYE_DATA_DIR;else process.env.GODS_EYE_DATA_DIR=previous;await fs.rm(root,{recursive:true,force:true});}
