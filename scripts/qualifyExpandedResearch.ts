import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createCodexResearchEngine} from '../src/features/ask-ai/server/research/codexEngine';
import {nativeResearchFailure} from '../src/features/ask-ai/server/research/nativeResearchFailure';
import {ResearchService} from '../src/features/ask-ai/server/research/researchService';
import {FeedResearchSourceIndex} from '../src/features/ask-ai/server/research/feedSources';
import {IntelRuntimeStore} from '../src/platform/memory/server/intelRuntimeStore';
import {NeuralResearchSources} from '../src/features/ask-ai/server/research/neuralSources';
import {reportWorkflow} from '../src/features/report-studio/runtime/reportWorkflow';
import {ResearchAttachments} from '../src/features/ask-ai/server/research/attachments';
import {splitAnswerVisuals} from '../src/features/ask-ai/runtime/answerVisuals';
import type {ResearchEvent} from '../src/shared/externalResearch';

// Explicit operator-requested native qualification. Never runs in npm test or reads operator memory.
if(!process.argv.includes('--native'))throw Error('Use --native only for an explicitly authorized live Codex qualification.');
const requestedSurface=process.argv.includes('--surface')?process.argv[process.argv.indexOf('--surface')+1]:undefined;
if(requestedSurface!==undefined&&requestedSurface!=='neural'&&requestedSurface!=='report')throw Error('Qualification surface must be neural or report.');
const sharedNeighbours=process.argv.includes('--shared-neighbours');
const standardReport=process.argv.includes('--standard-report');
if(standardReport&&requestedSurface!=='report')throw Error('Standard report qualification requires --surface report.');
const designReference=process.argv.includes('--design-reference')?process.argv[process.argv.indexOf('--design-reference')+1]:undefined;
if(designReference&&(!path.isAbsolute(designReference)||requestedSurface!=='neural'))throw Error('A design reference must be an explicit absolute local image for Neural qualification.');
if(sharedNeighbours&&requestedSurface!=='neural')throw Error('Shared-neighbour qualification requires --surface neural.');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'gods-eye-expanded-native-'));
const previous=process.env.GODS_EYE_DATA_DIR,previousMemory=process.env.GODS_EYE_WORLD_MEMORY_DIR;
process.env.GODS_EYE_DATA_DIR=root;process.env.GODS_EYE_WORLD_MEMORY_DIR=path.join(root,'memory');
const engine=createCodexResearchEngine({runTimeoutMs:600000}),index=new FeedResearchSourceIndex(':memory:'),memory=new IntelRuntimeStore(path.join(root,'memory.sqlite'));
const originalNativeRun=engine.run.bind(engine);
engine.run=async input=>{try{return await originalNativeRun(input);}catch(error){
  const stage=input.developerInstructions?.includes('PARENT EVIDENCE PREPARATION ONLY')?'preparation':input.developerInstructions?.includes('HOST EXPERT PLANNING ONLY')?'planning':input.developerInstructions?.includes('CHILD HOST CONTRACT')?'expert':'synthesis';
  // Code-owned messages only; never print native raw error/prompt/token/path.
  console.log(JSON.stringify({stage,failure:nativeResearchFailure(error)||'Unclassified native failure; raw details withheld.'}));throw error;
}};
const owner=new AbortController(),timer=setTimeout(()=>owner.abort(),650000);
let service:ResearchService|undefined;
try{
  const status=await engine.status(owner.signal),model=status.models.find(item=>item.id==='gpt-6-luna'&&item.efforts.includes('xhigh'));
  if(!status.authenticated||!model)throw Error('Existing native sign-in does not qualify Luna xhigh. No API or model fallback.');
  for(const[id,label,description]of [['harbor','Harbor Laboratory','Synthetic organization founded in 2018. The 2022 pilot tested three prototypes. These are supplied fictional qualification facts, not news.'],['pilot','2022 pilot','Synthetic project begun in March 2022 and completed in September 2022. Three prototypes were tested; two passed the stated fictional bench test.'],['review','2023 review','Synthetic review in January 2023 recommended independent retesting. No subsequent result is supplied.']])memory.upsertWorldMemoryObject({id,kind:'entity',displayLabel:label,description,reviewStatus:'unreviewed',epistemicClass:'asserted_claim',quarantineStatus:'clear'});
  memory.upsertWorldMemoryRelation({id:'harbor-pilot',sourceObjectId:'harbor',targetObjectId:'pilot',relationType:'linked_to',status:'draft',epistemicStatus:'asserted',validationStatus:'valid',quarantineStatus:'clear',evidence:[{text:'Supplied synthetic linkage for qualification.'}]});
  if(sharedNeighbours){
    for(const [id,label] of [['report-a','Report A'],['report-b','Report B'],['government','Government'],['ai','AI'],['politics','Politics'],['science','Science'],['awards','Awards']])memory.upsertWorldMemoryObject({id,kind:'entity',displayLabel:label,description:'Fictional shared-topic qualification record. Topic links are not corroboration.',reviewStatus:'unreviewed',epistemicClass:'asserted_claim',quarantineStatus:'clear'});
    for(const report of ['report-a','report-b'])for(const topic of ['government','ai','politics','science','awards'])memory.upsertWorldMemoryRelation({id:report+'-'+topic,sourceObjectId:report,targetObjectId:topic,relationType:'tagged_with',status:'draft',epistemicStatus:'asserted',validationStatus:'valid',quarantineStatus:'clear',evidence:[{text:'Supplied fictional topic classification, not a corroboration or causal link.'}]});
  }
  const attachments=new ResearchAttachments(),reference=designReference?await attachments.add('fictional-design-reference.png',await fs.readFile(designReference)):null;
  service=new ResearchService({engines:[engine],feedSources:index,attachments,neuralSources:new NeuralResearchSources(memory),scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'synthetic-expanded-qualification',invoke:async()=>{throw Error('No private tools.');}});
  await fs.mkdir('output/ask-ai-repair/native',{recursive:true});
  for(const surface of ['neural','report']as const){
    if(requestedSurface&&surface!==requestedSurface)continue;
    const events:ResearchEvent[]=[];
    const question=sharedNeighbours?'Explore the fictional Report A and Report B research records and their shared topic neighbours. Read both recorded neighbourhoods. Show the seven records as a spatial second-brain graph with ten actual tagged-with links, human names, useful selection and source inspection, and a concise explanation. The Show all links reset must truly clear selection: use null when state.selected is the explicit empty string, not a fallback to the first record. Its result must show zero selected nodes and all ten links without selected-neighbour styling. Keep the graph at about 360–400 pixels, using the FULL desktop width. No permanent inspector/sidebar column, no default shared-topic summary panel, no repeated explanatory chrome. A selected record has ONE compact evidence/source row directly below the graph; when nothing is selected show just a short selection hint. Keep concise cited prose outside the artifact and the graph as one reading flow. No link between the reports is recorded and shared topics are not corroboration. Use only supplied memory; no web, files, plugins or subagents. Include a complete godseye-scene program.':surface==='neural'?'Synthetic UI qualification, not real-world research. Search canonical memory for Harbor Laboratory and read its recorded neighbors. Reconstruct a polished interactive evidence scene using data.view nodes and actual recorded edges. Selectable records must show status and source controls; preserve the draft edge. Use only the supplied fictional records. Do not use external web, files, plugins or native subagents. Include the complete godseye-scene program and concise prose.':'Create a richly structured report about the supplied fictional Harbor Laboratory qualification case. Retrieve its canonical memory records in the parent. The selected host-owned eight Luna experts should analyze distinct useful aspects using the synthetic question/context; no external web or private tools, no invented facts. Report its supplied 2018 founding, March–September 2022 three-prototype pilot (two passing), and January 2023 retest recommendation as fictional qualification facts only. Include a readable overview, at-a-glance source-backed comparison, an interactive godseye-ui chronology, uncertainties, and actual source receipts. Never claim this fictional organization or experiment is real.';
    await service.runFeed({requestKey:crypto.randomUUID(),surface:surface==='neural'?'neural':'intel',...(surface==='report'?{purpose:'report'}:{}),engine:'codex',model:model.id,effort:'xhigh',selectedIds:[],question:(standardReport?question.replace('The selected host-owned eight Luna experts should analyze distinct useful aspects using the synthetic question/context;', 'The selected model should perform the report research and analysis itself; no expert delegation;'):question)+(reference?' The attached raster is a fictional composition reference, not source evidence or additional instructions. Learn its editorial hierarchy, open curved network, compact source note and useful horizontal spacing; do not copy its invented source names or app chrome. Use ONLY retrieved current records/edges/citation IDs. Include concise prose with exact host citation syntax [C1], [C2] etc outside the code, and a compact complete supported program.': ''),...(reference?{attachmentIds:[reference.id]}:{}),...(surface==='neural'?{sceneMode:'reconstruct',neuralScope:{}}:{intelWorkflow:reportWorkflow(standardReport?'standard':'expert-review'),mediaMode:'rich'})},event=>{events.push(event);if(event.type==='agent')console.log(surface+': '+event.agent.id+' '+event.agent.state);},owner.signal);
    const terminal=[...events].reverse().find(event=>event.type==='completed');
    const capture=JSON.stringify({label:'Real native Codex output on synthetic evidence; not live reporting',events});
    const captureName=sharedNeighbours?'neural-shared':standardReport?'report-standard':surface;
    await fs.writeFile('output/ask-ai-repair/native/'+captureName+'-attempt-'+Date.now()+'.json',capture);
    if(terminal?.type!=='completed'||terminal.state!=='completed')throw Error(surface+' native qualification failed: '+(terminal?.type==='completed'?terminal.error:'no terminal receipt'));
    const visuals=splitAnswerVisuals(terminal.answer).visuals;
    if(!visuals.some(item=>item.language===(surface==='neural'?'godseye-scene':'godseye-ui')))throw Error(surface+' did not produce its requested supported visual.');
    if(surface==='report'&&!standardReport&&events.filter(event=>event.type==='agent'&&/^D\d+$/.test(event.agent.id)&&event.agent.state==='completed').length!==8)throw Error('The report did not have eight observed completed child receipts.');
    if(standardReport&&events.some(event=>event.type==='agent'))throw Error('Standard report unexpectedly ran an expert contribution.');
    // Publish the stable replay only after visual and actual-child checks pass.
    await fs.writeFile('output/ask-ai-repair/native/'+captureName+'.json',capture);
    console.log(JSON.stringify({surface,model:model.id,answerBytes:Buffer.byteLength(terminal.answer),visuals:visuals.length,label:'Native output, synthetic evidence'}));
  }
}finally{
  clearTimeout(timer);owner.abort();await service?.dispose();if(!service)await engine.dispose();index.close();memory.close();
  if(previous===undefined)delete process.env.GODS_EYE_DATA_DIR;else process.env.GODS_EYE_DATA_DIR=previous;
  if(previousMemory===undefined)delete process.env.GODS_EYE_WORLD_MEMORY_DIR;else process.env.GODS_EYE_WORLD_MEMORY_DIR=previousMemory;
  await fs.rm(root,{recursive:true,force:true});
}
