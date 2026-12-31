import fs from 'node:fs/promises';
import {createCodexResearchEngine} from '../src/features/ask-ai/server/research/codexEngine';
import {RESEARCH_SCENE_CONTRACT,RESEARCH_SCENE_DATA_CONTRACT} from '../src/shared/researchScene';
import {splitAnswerVisuals} from '../src/features/ask-ai/runtime/answerVisuals';
import type {ResearchEvent} from '../src/shared/externalResearch';
if(!process.argv.includes('--native-ui'))throw Error('Explicit --native-ui only. This does not qualify a complete live research turn.');
const files=(await fs.readdir('output/ask-ai-repair/native')).filter(file=>file.startsWith('stock-attempt-')).sort(),latest=files.at(-1);
if(!latest)throw Error('First perform the public-provider market qualification.');
const capture=JSON.parse(await fs.readFile('output/ask-ai-repair/native/'+latest,'utf8')) as {events:ResearchEvent[]};
const view=capture.events.filter(event=>event.type==='view').at(-1),citations=capture.events.filter(event=>event.type==='citation').map(event=>event.type==='citation'?event.citation:null).filter(Boolean);
if(view?.type!=='view'||!view.view.marketHistory||view.view.marketHistory.points.length<40)throw Error('Complete qualified history was not captured.');
const engine=createCodexResearchEngine({runTimeoutMs:180000}),owner=new AbortController(),timer=setTimeout(()=>owner.abort(),185000);
try{
  const status=await engine.status(owner.signal),model=status.models.find(item=>item.id==='gpt-6-luna'&&item.efforts.includes('xhigh'));
  if(!status.authenticated||!model)throw Error('Existing Luna xhigh account unavailable. No fallback.');
  const answer=await engine.run({model:model.id,effort:'xhigh',allowNativeExperts:false,allowNativeImageGeneration:false,signal:owner.signal,tools:[],
    developerInstructions:RESEARCH_SCENE_CONTRACT+'\n'+RESEARCH_SCENE_DATA_CONTRACT+'\nUI COMPOSITION ONLY: facts and actual public observations are already supplied. Do not research, use any external tool, read files, change symbols or invent data. Produce one compact complete function body, roughly 4–6KB, with one responsive shared-axis SVG price/event plot and a compact selected-event/source explanation directly below. No dashboard cards or permanent inspector. No foreignObject. Actual source/selection/reset controls only.',
    prompt:'Compose a cohesive stock-price/catalyst view from this captured source-qualified snapshot. Plot ALL provided weekly close-field observations across 2024 and the three inspected Tesla publication dates on ONE calendar axis. Event markers keep their actual dates; weekly timestamps are provider period buckets, not exact closing trades. No invented event-day price, intraday reaction, causal effect or forecast. Use data.view.marketHistory.points, not literal invented arrays. Selectable quarterly release markers must reveal their source and day date, with actual source buttons. Include concise cited prose outside one complete godseye-scene program. The original whole research attempt timed out: this is an isolated rendering/composition qualification, not a claim that the whole live flow passed. Current supplied evidence: '+JSON.stringify({view:view.view,citations}),callTool:async()=>{throw Error('No tools in this composition phase');},onText(){}});
  if(splitAnswerVisuals(answer).visuals.filter(visual=>visual.language==='godseye-scene').length!==1)throw Error('One integrated supported program was not produced.');
  const events:ResearchEvent[]=[...citations.map(citation=>({type:'citation' as const,citation:citation!})),view,{type:'completed',runId:'market-ui-composition',state:'completed',answer}];
  await fs.writeFile('output/ask-ai-repair/native/stock-ui.json',JSON.stringify({label:'Real Luna UI-only composition from actual captured public history and Tesla releases. Original full live attempt timed out; this is a renderer qualification, not a complete-live-flow pass.',events}));
  console.log(JSON.stringify({model:model.id,effort:'xhigh',historyPoints:view.view.marketHistory.points.length,answerBytes:Buffer.byteLength(answer),uiOnly:true}));
}finally{clearTimeout(timer);owner.abort();await engine.dispose();}
