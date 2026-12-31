import { mkdir, writeFile } from 'node:fs/promises';
import { createCodexResearchEngine } from '../src/features/ask-ai/server/research/codexEngine';
import { RESEARCH_SCENE_CONTRACT } from '../src/shared/researchScene';
import { splitAnswerVisuals } from '../src/features/ask-ai/runtime/answerVisuals';

// Explicit opt-in live qualification, never part of npm test; uses existing native sign-in only.
const engine=createCodexResearchEngine({runTimeoutMs:150000});
const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),150000);
try {
  const status=await engine.status(controller.signal);
  const model=status.models.find(item=>item.id==='gpt-6-luna'&&item.efforts.includes('xhigh'));
  if(!status.authenticated||!model)throw Error('The existing signed-in runtime does not qualify Luna xhigh. No model/API fallback.');
  const answer=await engine.run({model:model.id,effort:'xhigh',signal:controller.signal,developerInstructions:RESEARCH_SCENE_CONTRACT,prompt:'This is a synthetic UI qualification, not news research. Do not use web search, subagents, images, files or any external tools. Create one polished full-canvas geographic scene about illustrative shipping-route choices. data.assets.worldLand is true: use <g data-scene-world-land="true" fill="#173147" stroke="#4d718c" stroke-width="0.2"></g> in viewBox="0 0 720 360". Land is verified Natural Earth geometry with x=(lng+180)*2 and y=(90-lat)*2; never draw fake continents. Invented DEMO events are explicitly supplied: Suez (lat30,lng32,day1), Red Sea (lat18,lng42,day2), Cape of Good Hope (lat-34,lng18,day3). These are synthetic illustration positions, not verified incidents. data.citations is empty. Do not invent citation IDs or claim live reporting. Make visually thoughtful route paths, source-style illustrative annotations, useful pin selection, a time scrubber filtering events and a region/world zoom control. Keep titles concise, navy/slate translucent surfaces and blue-gray/gold restrained accents. The entire scene is the workspace; no split chat or canned card grid. Avoid giant empty space and leave bottom 170px for the host composer. Return one fenced godseye-scene function body using data,state,event as documented, no imports. Concise prose outside the fence.',tools:[],callTool:async()=>{throw Error('Qualification has no app tools.');},onText:()=>{}});
  const code=splitAnswerVisuals(answer).visuals.find(item=>item.language==='godseye-scene')?.content;
  if(!code)throw Error('The actual model did not emit a runnable scene program.');
  await mkdir('output/scene-native',{recursive:true});
  await writeFile('output/scene-native/qualification.json',JSON.stringify({model:model.id,effort:'xhigh',label:'Real Codex output · synthetic scenario, not live data',answer,code}));
  console.log(JSON.stringify({nativeModel:model.id,sceneBytes:Buffer.byteLength(code),output:'output/scene-native/qualification.json'}));
} finally {clearTimeout(timer);controller.abort();await engine.dispose();}
