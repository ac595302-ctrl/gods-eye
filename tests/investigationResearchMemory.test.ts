import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ResearchEngine, ResearchEngineRun, ResearchEvent } from '../src/shared/externalResearch';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'investigation-research-memory-'));
process.env.GODS_EYE_DATA_DIR = path.join(root, 'data');
process.env.GODS_EYE_WORKSPACE_DB = path.join(root, 'workspace.sqlite');
process.env.GODS_EYE_WORLD_MEMORY_DIR = path.join(root, 'world');
process.env.GODS_EYE_ENV_DIR = path.join(root, 'env');
const [{ IntelRuntimeStore }, { ResearchMemoryRetention }, { ResearchService }, { NeuralResearchSources }, { FeedResearchSourceIndex }, { EncryptedResearchConversationStore }, { createResearchConversationPersistence }, { runFeedWithConversation, runWithConversation }, { emptyIntelInvestigation, intelInvestigationSchema }] = await Promise.all([
  import('../src/platform/memory/server/intelRuntimeStore'), import('../src/features/ask-ai/server/research/researchMemory'), import('../src/features/ask-ai/server/research/researchService'), import('../src/features/ask-ai/server/research/neuralSources'), import('../src/features/ask-ai/server/research/feedSources'), import('../src/features/ask-ai/server/research/conversationStore'), import('../src/features/ask-ai/server/research/conversationAdapter'), import('../src/features/ask-ai/server/research/conversationRoutes'), import('../src/shared/intelInvestigation'),
]);
let memory = new IntelRuntimeStore(path.join(root, 'memory.sqlite'));
const feed = new FeedResearchSourceIndex(':memory:');
let inspect: (run: ResearchEngineRun) => Promise<string> = async () => '';
const engine: ResearchEngine = { id: 'codex', status: async () => ({id:'codex',installed:true,authenticated:true,models:[{id:'fixture',name:'Fixture',efforts:[]}]}), login:async()=>({status:'unsupported'}), dispose:async()=>{}, run:run=>inspect(run) };
const chatsFile=path.join(root,'chats.json');
try {
  const retention = new ResearchMemoryRetention(memory);
  {
    const {inspectSportsCitation}=await import('../src/platform/memory/server/sources/sportsCitation');
    const capturedAt=Date.parse('2026-12-01T00:00:00Z');
    const observation=(hash:string,score:string)=>{
      const remoteId='sports:NFL:match:456:current:'+hash.repeat(64);
      const citation={id:'C1',provider:'news' as const,remoteId,title:'Fixture game',author:'ESPN',url:'https://example.test/event',date:new Date(capturedAt).toISOString()};
      const result=retention.retainCompleted({surface:'feed',engine:'codex',model:'fixture',question:'Score?',answer:'Fixture result [C1].',
        evidence:[{citation,coverage:'qualified_sports_snapshot',excerpt:JSON.stringify({capturedAt,kind:'match',league:'NFL',data:{id:'456',score}})}]});
      assert.equal(result.status,'retained');
      return remoteId;
    };
    const first=observation('a','14'),next=observation('b','21');
    const earlier=inspectSportsCitation(memory,first);
    assert.equal(earlier.observations[0].panels[0].rows[0].value,'14');
    assert.ok(!('facts' in earlier.observations[0]));
    assert.equal(inspectSportsCitation(memory,next).observations[0].panels[0].rows[0].value,'21');
    assert.equal(observation('a','14'),first);
    assert.throws(()=>inspectSportsCitation(memory,'sports:NFL:match:456:1234'));
    const source=earlier.observations[0].sourceId;
    memory.deleteWorldMemorySource(source);
    assert.throws(()=>inspectSportsCitation(memory,first));
    memory.restoreWorldMemorySource(source);
    assert.throws(()=>inspectSportsCitation(memory,first),'a restore has a new generation');
    const reused=retention.retainCompleted({surface:'feed',engine:'codex',model:'fixture',question:'Again?',answer:'New answer [C1].',
      evidence:[{citation:{id:'C1',provider:'news',remoteId:first,title:'Fixture game',author:'ESPN',url:'https://example.test/event',
        date:new Date(capturedAt).toISOString()},coverage:'qualified_sports_snapshot',
        excerpt:JSON.stringify({capturedAt,kind:'match',league:'NFL',data:{id:'456',score:'14'}})}]});
    assert.equal(reused.status,'skipped','an old generation cannot become a fresh supporting citation');
    assert.equal(inspectSportsCitation(memory,next).observations[0].panels[0].rows[0].value,'21');
  }
  const receipt = retention.retainCompleted({ surface:'feed',engine:'codex',model:'fixture',question:'Harbor inspection analysis',answer:'The Harbor cause is unconfirmed [C1].',evidence:[{citation:{id:'C1',provider:'news',remoteId:'harbor',title:'Harbor source',url:'https://example.test/harbor'},excerpt:'Inspection complete. Cause remains unconfirmed.',coverage:'publisher_page_excerpt'}] });
  assert.equal(receipt.status,'retained');
  let encrypted = new EncryptedResearchConversationStore(chatsFile);
  const project=encrypted.createProject({name:'Fixture investigation',workspace:'Intel Search'}), chat=encrypted.createConversation({projectId:project.id,title:'Harbor inquiry'});
  const selected={id:randomUUID(),kind:'note' as const,text:'A PRIVATE NOTE THAT MUST NOT BE INJECTED',context:{kind:'memory' as const,title:'Harbor analysis',objectId:receipt.objectId!,textRevision:'a'.repeat(64)},evidence:[],useForResearch:true};
  encrypted.setInvestigation(chat.id,{...emptyIntelInvestigation(),annotations:[selected,{id:randomUUID(),kind:'note',text:'Unselected private note',evidence:[],context:{kind:'memory',objectId:'foreign-record',title:'Foreign unselected record'}}]});
  memory.close(); memory=new IntelRuntimeStore(path.join(root,'memory.sqlite')); encrypted=new EncryptedResearchConversationStore(chatsFile);
  assert.equal(encrypted.getConversation(chat.id).investigation?.annotations[0].useForResearch,true,'selection survives encrypted restart');
  for(const name of fs.readdirSync(encrypted.folder))assert.doesNotMatch(fs.readFileSync(path.join(encrypted.folder,name),'latin1'),/PRIVATE NOTE|Harbor analysis/);
  const store=createResearchConversationPersistence(encrypted);
  const service=new ResearchService({engines:[engine],feedSources:feed,neuralSources:new NeuralResearchSources(memory),memoryRetention:new ResearchMemoryRetention(memory),scope:()=>({gmail:{granted:false,labelIds:[]},x:{granted:false}}),policyBinding:()=> 'fixture',invoke:async()=>{throw Error('No private grants');}});
  const bindings:string[]=[];
  const persistence={...store,nativeSession:(_id:string,_engine:unknown,binding:string)=>{bindings.push(binding);return {key:binding,onThreadId:()=>{}};}};
  const request=()=>({conversationId:chat.id,surface:'intel',engine:'codex',model:'fixture',requestKey:randomUUID(),question:'What is still unconfirmed?',selectedIds:[]});
  inspect=async run=>{
    assert.match(run.prompt,/SELECTED INVESTIGATION MEMORY/);assert.doesNotMatch(run.prompt,/PRIVATE NOTE|foreign-record|Unselected private note/);
    assert.doesNotMatch(run.prompt,/The Harbor cause is unconfirmed/,'the body is not injected ahead of a relevant read');
    const read=await run.callTool('memory_read',{id:receipt.objectId}) as any;
    assert.match(read.object.excerpt,/model_inference/);assert.match(read.object.excerpt,/unconfirmed/);
    const rejected=await run.callTool('memory_read',{id:'foreign-record'}) as any;assert.ok(rejected.error);
    return `The selected analysis remains unreviewed [${read.object.citationId}].`;
  };
  const events:ResearchEvent[]=[];
  await runFeedWithConversation(persistence,service,request(),event=>events.push(event),new AbortController().signal);
  assert.equal((events.at(-1) as any).state,'completed',JSON.stringify(events.at(-1)));
  const saved=store.getConversation(chat.id);
  assert.ok(saved.turns[0].traces.some(trace=>trace.memoryObjectId),'new retained analysis remains selectable in the saved investigation');
  assert.ok(saved.turns[0].citations.some(citation=>citation.remoteId===receipt.objectId));
  const initialBinding=bindings.at(-1);
  engine.compact=async session=>{assert.equal(session.threadId,'selected-context-thread');};
  const selectedState=store.getConversation(chat.id).investigation!;
  await service.compactFeed({surface:'intel',engine:'codex',model:'fixture'},binding=>{assert.equal(binding,initialBinding);return {key:binding,threadId:'selected-context-thread',onThreadId:()=>{}};},new AbortController().signal,selectedState);
  inspect=async run=>{assert.match(run.prompt,/SELECTED INVESTIGATION MEMORY/);const read=await run.callTool('memory_read',{id:receipt.objectId}) as any;assert.equal(read.object.epistemicClass,'model_inference');return `Shared selected analysis [${read.object.citationId}].`;};
  const accountRequest={conversationId:chat.id,engine:'codex',model:'fixture',requestKey:randomUUID(),question:'Use the selected Harbor analysis',scope:{providers:[],dateFrom:'2026-10-01',dateTo:'2026-10-21',allowExternalProcessing:true}};
  const accountEvents:ResearchEvent[]=[];
  await runWithConversation(persistence,service,accountRequest,event=>accountEvents.push(event),new AbortController().signal,true);
  assert.equal((accountEvents.at(-1) as any).state,'completed',JSON.stringify(accountEvents.at(-1)));
  const accountBinding=bindings.at(-1);
  const {conversationId:ignored,...compactRequest}=accountRequest;void ignored;
  await service.compact(compactRequest,binding=>{assert.equal(binding,accountBinding);return {key:binding,threadId:'selected-context-thread',onThreadId:()=>{}};},new AbortController().signal,true,selectedState);
  memory.upsertWorldMemoryObject({...memory.getWorldMemoryObject(receipt.objectId!)!,description:'Updated inspection: cause remains unresolved.'});
  inspect=async run=>{assert.match(run.prompt,/SELECTED INVESTIGATION MEMORY/);return 'Selected metadata available; no read needed for this message.';};
  await runFeedWithConversation(persistence,service,request(),()=>{},new AbortController().signal);
  assert.notEqual(bindings.at(-1),initialBinding,'a changed selected record receives a fresh native binding');
  const enabledBinding=bindings.at(-1);
  const current=store.getConversation(chat.id).investigation!;
  store.setInvestigation!(chat.id,{...current,annotations:current.annotations.map(item=>({...item,useForResearch:false}))});
  inspect=async run=>{assert.doesNotMatch(run.prompt,/SELECTED INVESTIGATION MEMORY/);const result=await run.callTool('memory_read',{id:receipt.objectId}) as any;assert.ok(result.error);return 'No selected Memory was implicitly injected.';};
  await runFeedWithConversation(persistence,service,request(),()=>{},new AbortController().signal);
  assert.notEqual(bindings.at(-1),enabledBinding,'turning a selection off retires its native context');
  const state=store.getConversation(chat.id).investigation!;
  store.setInvestigation!(chat.id,{...state,annotations:[selected]});
  inspect=async run=>{assert.doesNotMatch(run.prompt,new RegExp(receipt.objectId!));assert.match(run.prompt,/"unavailable":1/);return 'This isolated scope does not admit the selected record.';};
  const isolated={...request(),surface:'neural',neuralScope:{sourceIds:[]}};
  await runFeedWithConversation(persistence,service,isolated,()=>{},new AbortController().signal);
  memory.upsertWorldMemoryObject({...memory.getWorldMemoryObject(receipt.objectId!)!,reviewStatus:'rejected'});
  const removedEvents:ResearchEvent[]=[];
  await runFeedWithConversation(persistence,service,request(),event=>removedEvents.push(event),new AbortController().signal);
  assert.ok(removedEvents.some(event=>event.type==='trace'&&event.trace.tool==='investigation_context'&&event.trace.summary.includes('1 unavailable')&&event.trace.summary.includes('Unified Memory')));
  assert.equal(intelInvestigationSchema.safeParse({...emptyIntelInvestigation(),annotations:[{...selected,context:undefined}]}).success,false);
  assert.equal(intelInvestigationSchema.safeParse({...emptyIntelInvestigation(),annotations:Array.from({length:9},(_,index)=>({...selected,id:randomUUID(),context:{...selected.context,objectId:'record-'+index}}))}).success,false);
  assert.equal(intelInvestigationSchema.safeParse({...emptyIntelInvestigation(),annotations:[selected,{...selected,id:randomUUID()}]}).success,false);
  await assert.rejects(()=>service.runFeed({...request(),conversationId:undefined,investigation:{annotations:[selected]}},()=>{},new AbortController().signal),/Enter a question/,'HTTP-shaped input cannot smuggle host-selected investigation context');
  console.log('Retained Feed analysis → selected investigation state → encrypted restart → lazy cited Memory read; opt-out, version/session changes, private-note exclusion, Neural scope, removal and bounded schemas passed.');
} finally {feed.close();memory.close();fs.rmSync(root,{recursive:true,force:true});}
