import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createCodexResearchEngine} from '../src/features/ask-ai/server/research/codexEngine';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import {ResearchAttachments} from '../src/features/ask-ai/server/research/attachments';
import {splitAnswerVisuals} from '../src/features/ask-ai/runtime/answerVisuals';
import type {ResearchEvent} from '../src/shared/externalResearch';

// Deliberately opt-in. Real signed-in Codex + public NASA pages, not an automatic unit test or operator memory.
if(!process.argv.includes('--native'))throw Error('Native scene qualification requires --native.');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-feed-scene-'));
const previous=process.env.GODS_EYE_DATA_DIR,previousMemory=process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_DATA_DIR=root;process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'memory');
const engine=createCodexResearchEngine({runTimeoutMs:420000}),index=new FeedResearchSourceIndex(':memory:');
const owner=new AbortController(),timer=setTimeout(()=>owner.abort(),450000);
let service:ResearchService|undefined;
try {
  const status=await engine.status(owner.signal),model=status.models.find(item=>item.id==='gpt-6-luna'&&item.efforts.includes('high'));
  if(!status.authenticated||!model)throw Error('Existing native sign-in does not qualify Luna high. No model or API fallback.');
  const sources=[
    {id:'nasa-launch',title:'Liftoff! NASA’s Artemis I Mega Rocket Launches Orion to Moon',source:'NASA',pubDate:'2022-11-16T11:04:00Z',link:'https://www.nasa.gov/news-release/liftoff-nasas-artemis-i-mega-rocket-launches-orion-to-moon/',contentSnippet:'NASA reports the uncrewed SLS/Orion launch on November 16, 2022.',image:'https://www.nasa.gov/wp-content/uploads/2022/11/nhq202211160203.jpg?w=1024'},
    {id:'nasa-timeline',title:'Artemis I Mission Timeline',source:'NASA',pubDate:'2025-03-12T18:35:23Z',link:'https://www.nasa.gov/reference/artemis-i-mission-timeline/',contentSnippet:'NASA’s retrospective reference records the mission from launch through recovery. Its reference publication date is not a 2022 mission-event date.',image:'https://www.nasa.gov/wp-content/uploads/2025/02/nhq202211160002orig.jpg?w=768'},
    {id:'nasa-images',title:'View the Best Images from NASA’s Artemis I Mission',source:'NASA',pubDate:'2022-12-21T20:35:00Z',link:'https://www.nasa.gov/humans-in-space/view-the-best-images-from-nasas-artemis-i-mission/',contentSnippet:'NASA’s photographic retrospective describes the November–December 2022 mission. Its featured full-Moon photograph was taken before launch in June, not during liftoff.',image:'https://www.nasa.gov/wp-content/uploads/2022/12/prelaunch_with_full_moon_ksc-20220614-ph-csh01_0068.jpg?w=768'},
  ];
  index.register(sources);
  const attachments=new ResearchAttachments();
  service=new ResearchService({engines:[engine],feedSources:index,attachments,scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'public-nasa-feed-scene-qualification',invoke:async()=>{throw Error('No private tools.');}});
  const events:ResearchEvent[]=[];
  const previousOutput=process.argv.includes('--refine')?JSON.parse(await fs.readFile('output/ask-ai-repair/native/feed.json','utf8')):null;
  const priorAnswer=previousOutput?.events.findLast((event:ResearchEvent)=>event.type==='completed')?.answer||previousOutput?.events.filter((event:ResearchEvent)=>event.type==='delta').map((event:ResearchEvent)=>event.type==='delta'?event.text:'').join('');
  const baseQuestion='Explain how Artemis I unfolded and what the reporting actually established. Reconstruct Global Feed into an elegant, genuinely interactive investigation using ONLY the three already-refetched public NASA sources. This is a historical November–December 2022 case, not breaking news. Build a dominant, annotated mission chronology with readable selectable developments, a useful source-comparison or evidence view, and source-image media when relevant. Distinguish mission event dates from each article’s publication date. The Moon-at-launch-pad photo is prelaunch June 2022, not liftoff. All sources are NASA: do not imply independent corroboration. Use data.view.stories and actual citation IDs, bind real local selection/filter controls, and include a concise prose answer plus the complete godseye-scene program. No outside web, plugins, files, private memory or subagents. Do not invent exact dates, physical trajectories, coordinates or numbers when the provided excerpts do not establish them.';
  const review=process.argv.includes('--polish')?'The prior attached scene now passes first-render and local-control tests. Refine its visual layout without breaking those controls or supported facts. At narrow widths its header child exceeds the canvas: constrain all flex/grid children with min-width:0 and max-width:100%, and make controls wrap. At widths below 780px put the selected detail panel BEFORE the chronology so the scene opens with useful selected evidence, not just a long list. Add the actual nasa-launch source photograph to the default launch development when hasImage is true, with accurate launch alt text and attribution. Keep the prelaunch photograph accurately labeled June 14; it is portrait, so use object-fit:contain rather than cropping away the Moon. Make supporting source buttons visible ABOVE the photograph, not below the fold. Keep the stable pick IDs prelaunch/launch/influence/flyby/return/splashdown, filter values all/flight/context and string-decoded compare toggle, aria-pressed, proper empty-object state defaults, all six developments and current citation resolution. Tighten redundant explanatory chrome. Return the complete program and concise source-cited prose, no redundant retrieval.':'Your prior program failed its first-render and interaction review: state is initially {} so state||defaults left the filter undefined, hiding all events; !!event.value made string 0 true so Compare could not close; source buttons nested inside timeline buttons produced invalid HTML. Return a COMPLETE corrected program, keep the useful chronology/detail composition, initialize defaults with object spread, decode string booleans, use plain citation text inside selection buttons and source buttons only in the separate detail panel. Add aria-pressed to selection and Compare. Verify first render, selecting splashdown, filtering prelaunch, and Compare on then off. Use the already-refetched excerpts; do not repeat identical source reads.';
  const question=priorAnswer?baseQuestion+' '+review:baseQuestion;
  if(priorAnswer)await fs.copyFile('output/ask-ai-repair/native/feed.json','output/ask-ai-repair/native/feed-before-refinement.json');
  const priorFile=priorAnswer?await attachments.add('prior-feed-scene.txt',Buffer.from(priorAnswer)):null;
  await service.runFeed({requestKey:crypto.randomUUID(),surface:'feed',contextKey:'news',sceneMode:'reconstruct',engine:'codex',model:model.id,effort:'high',selectedIds:sources.map(item=>item.id),question,mediaMode:'rich',...(priorFile?{attachmentIds:[priorFile.id]}:{})},event=>{events.push(event);if(event.type==='trace')console.log(event.trace.tool+': '+event.trace.state);},owner.signal);
  await fs.mkdir('output/ask-ai-repair/native',{recursive:true});
  await fs.writeFile('output/ask-ai-repair/native/feed-attempt.json',JSON.stringify({label:'Real native Codex output on three historical public NASA sources; not live or independently corroborated reporting',events}));
  const final=[...events].reverse().find(event=>event.type==='completed');
  if(final?.type!=='completed'||final.state!=='completed')throw Error('Native Feed qualification failed: '+(final?.type==='completed'?final.error:'no terminal receipt'));
  if(!splitAnswerVisuals(final.answer).visuals.some(item=>item.language==='godseye-scene'))throw Error('The requested native Feed scene was not produced.');
  await fs.copyFile('output/ask-ai-repair/native/feed-attempt.json','output/ask-ai-repair/native/feed.json');
  console.log(JSON.stringify({surface:'feed',model:model.id,answerBytes:Buffer.byteLength(final.answer),sources:events.filter(event=>event.type==='citation').length,view:events.filter(event=>event.type==='view').length}));
} finally {
  clearTimeout(timer);owner.abort();await service?.dispose();if(!service)await engine.dispose();index.close();
  if(previous===undefined)delete process.env.GODS_EYE_DATA_DIR;else process.env.GODS_EYE_DATA_DIR=previous;
  if(previousMemory===undefined)delete process.env.GODS_EYE_WORLD_MEMORY_DIR;else process.env.GODS_EYE_WORLD_MEMORY_DIR=previousMemory;
  await fs.rm(root,{recursive:true,force:true});
}
