import fs from 'node:fs/promises';
import {createCodexResearchEngine} from '../src/features/ask-ai/server/research/codexEngine';
import {RESEARCH_SCENE_CONTRACT,RESEARCH_SCENE_DATA_CONTRACT} from '../src/shared/researchScene';
import {splitAnswerVisuals} from '../src/features/ask-ai/runtime/answerVisuals';
import {normalizeSourceCitationLinks} from '../src/features/ask-ai/runtime/citationLinks';
import type {ResearchEvent} from '../src/shared/externalResearch';
import {NEURAL_SCENE_INSTRUCTIONS} from '../src/features/neural-map/runtime/neuralSceneInstructions';
if(!process.argv.includes('--native-ui'))throw Error('Explicit --native-ui only; no automatic research call.');
const original=JSON.parse(await fs.readFile('output/ask-ai-repair/native/neural-shared.json','utf8')) as {events:ResearchEvent[]};
const view=original.events.filter(event=>event.type==='view').at(-1),citations=original.events.flatMap(event=>event.type==='citation'?[event.citation]:[]);
if(view?.type!=='view'||view.view.nodes.length!==7||view.view.edges.length!==10)throw Error('The accepted seven-record source snapshot is required.');
const engine=createCodexResearchEngine({runTimeoutMs:360000}),owner=new AbortController(),timer=setTimeout(()=>owner.abort(),365000);
try{
  const status=await engine.status(owner.signal),model=status.models.find(item=>item.id==='gpt-6-luna'&&item.efforts.includes('xhigh'));
  if(!status.authenticated||!model)throw Error('Existing Luna UI composition unavailable; no substitute.');
  const answer=normalizeSourceCitationLinks(await engine.run({model:model.id,effort:'xhigh',allowNativeExperts:false,allowNativeImageGeneration:false,signal:owner.signal,tools:[],
    developerInstructions:RESEARCH_SCENE_CONTRACT+'\n'+RESEARCH_SCENE_DATA_CONTRACT+'\n'+NEURAL_SCENE_INSTRUCTIONS+'\nUI COMPOSITION ONLY: supplied fictional records/edges/citations are the complete facts. No retrieval, web, files, delegation or external actions. Return a compact 3–5KB complete program.',
    prompt:'Refine this spatial research answer into an editorial, wide composition. A 360px high FULL-WIDTH graph with exactly seven records and ten actual edges is the dominant visual. There must be NO sidebar/aside column, default shared-topic summary panel, card grid or redundant paragraphs. Keep one short heading plus one short provenance caption. A selected record gets one compact horizontal explanation/source row immediately BELOW the graph; with no selection it is a short selection hint. Show all links clears to empty selection, keeps ten links, zero pressed node controls. Use data.view.nodes/edges and data.neuralLayout positions; fine curved draft links, human names, distinct document versus topic symbols, restrained teal/violet accents, clear contrast. No duplicated application chrome/composer. Return one sentence of cited prose and one godseye-scene body; every control must work. Actual supplied fictional snapshot: '+JSON.stringify({view:view.view,citations}),callTool:async()=>{throw Error('UI-only; no tools');},onText(){}}));
  if(splitAnswerVisuals(answer).visuals.filter(visual=>visual.language==='godseye-scene').length!==1)throw Error('One supported program required.');
  const capture=JSON.stringify({label:'Actual Luna/xhigh UI-only refinement from an accepted fictional native snapshot. Not a new research/live-data qualification.',events:[...citations.map(citation=>({type:'citation',citation})),view,{type:'completed',runId:'ui-refinement',state:'completed',answer}]});
  await fs.writeFile('output/ask-ai-repair/native/neural-ui-refinement-attempt-'+Date.now()+'.json',capture);
  await fs.writeFile('output/ask-ai-repair/native/neural-ui-refined-oct13.json',capture);
  console.log(JSON.stringify({model:model.id,effort:'xhigh',answerBytes:Buffer.byteLength(answer),uiOnly:true}));
}finally{clearTimeout(timer);owner.abort();await engine.dispose();}
