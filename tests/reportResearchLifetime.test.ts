import assert from 'node:assert/strict';
import { ResearchService } from '../src/features/ask-ai/server/research/researchService';
import { FeedResearchSourceIndex } from '../src/features/ask-ai/server/research/feedSources';
import type { ResearchEngine, ResearchEngineRun, ResearchEvent } from '../src/shared/externalResearch';
import { reportWorkflow } from '../src/features/report-studio/runtime/reportWorkflow';
import { REPORT_RESEARCH_POLICY } from '../src/features/report-studio/server/reportResearchPolicy';
import { runFeedWithConversation, type ResearchConversationPersistence } from '../src/features/ask-ai/server/research/conversationRoutes';
import type { SavedResearchTurn } from '../src/shared/researchConversations';

const selection = { requestKey: crypto.randomUUID(), engine: 'codex', model: 'fixture', effort: 'max', question: 'Create a report.', selectedIds: [] };
let observed: ResearchEngineRun;
const engine: ResearchEngine = { id: 'codex', status: async () => ({ id: 'codex', installed: true, authenticated: true, models: [{id:'fixture',name:'Fixture',efforts:['max']}] }), login: async () => ({status:'unsupported'}), dispose: async () => {}, run: async input => { observed = input; return '# Report\n\nSupported findings.'; } };
const index = new FeedResearchSourceIndex(':memory:');
const options = { engines: [engine], feedSources: index, scope: () => ({gmail:{granted:false,labelIds:[]},x:{granted:false}}), policyBinding: () => 'fictional-lifetime-test', invoke: async () => { throw Error('Private tools denied.'); } };
const service = new ResearchService(options);
const events: ResearchEvent[] = [];
await service.runFeed({...selection,surface:'intel',purpose:'report',intelWorkflow:reportWorkflow()}, event => events.push(event), new AbortController().signal);
assert.equal(observed!.runTimeoutMs, undefined, 'production Codex reports have no fixed wall-clock timeout');
assert.ok(observed!.synthesisReminderAfterMs! <= REPORT_RESEARCH_POLICY.durationMs - REPORT_RESEARCH_POLICY.synthesisReserveMs);
assert.ok(events.some(event => event.type === 'progress' && event.progress.limitMs === undefined));
assert.equal(observed!.allowNativeExperts, false);
assert.match(observed!.developerInstructions!, /REPORT DELIVERY LIFECYCLE/);
assert.match(observed!.developerInstructions!, /synthesis checkpoint|plan time for synthesis/);
assert.ok(events.some(event => event.type === 'completed' && event.state === 'completed'));
for (const request of [{...selection,surface:'intel',intelWorkflow:reportWorkflow()}, {...selection,surface:'intel',purpose:'report',mode:'plan',intelWorkflow:reportWorkflow()}, {...selection}]) {
  await service.runFeed(request, () => {}, new AbortController().signal);
  assert.equal(observed!.runTimeoutMs, undefined);
  assert.equal(observed!.synthesisReminderKind,('mode' in request && request.mode==='plan')?undefined:'research','an arbitrary graph name or plan does not enable report delivery');
  assert.doesNotMatch(observed!.developerInstructions||'',/REPORT DELIVERY LIFECYCLE/);
}
await assert.rejects(service.runFeed({...selection,purpose:'report'}, () => {}, new AbortController().signal), /Reports use/);
await service.dispose();

let begin!: () => void;
const pending: ResearchEngine = {...engine,run:async input => { observed=input; input.onMessage?.({type:'message',message:{id:'progress',kind:'assistant',phase:'commentary',text:'Inspected evidence; final report still pending.',state:'completed'}}); input.onNativeWebCitation?.({id:'native',provider:'news',remoteId:'https://example.com/record',url:'https://example.com/record',title:'Retained record'}); begin(); return await new Promise<string>(() => {}); }};
for (const stop of [false,true]) {
  const started = new Promise<void>(resolve => {begin=resolve;});
  const bounded = new ResearchService({...options,engines:[pending],durationMs:40});
  const owner = new AbortController(), emitted: ResearchEvent[] = [], saved: SavedResearchTurn[]=[];
  const chatId=crypto.randomUUID(),projectId=crypto.randomUUID();
  const store={getConversation:()=>({id:chatId,projectId,title:'Fixture',updatedAt:new Date().toISOString(),summary:'',turns:[]}),getContext:()=>[],beginTurn:()=> 'lease',releaseTurn:()=>{},appendTurn:(_id:string,turn:SavedResearchTurn)=>saved.push(turn)} as unknown as ResearchConversationPersistence;
  const run=runFeedWithConversation(store,bounded,{...selection,requestKey:crypto.randomUUID(),conversationId:chatId,surface:'intel',purpose:'report',intelWorkflow:reportWorkflow()},event=>emitted.push(event),owner.signal);
  await started; if(stop)owner.abort(new Error('Arbitrary private caller reason must not leak.')); await run;
  const terminal=[...emitted].reverse().find(event=>event.type==='completed');
  assert.equal(terminal?.type==='completed'&&terminal.state, stop?'cancelled':'failed');
  assert.match(terminal?.type==='completed'?terminal.error!:'',stop?/search was stopped/:/Report research reached its/);
  assert.doesNotMatch(terminal?.type==='completed'?terminal.error!:'',/Arbitrary private|stopped or reached/);
  assert.equal(saved[0].state,stop?'cancelled':'failed'); assert.equal(saved[0].answer,'');
  assert.equal(saved[0].messages?.[0].text,'Inspected evidence; final report still pending.');
  assert.equal(saved[0].citations.length,1,'both timeout and Stop persist source receipts without certifying a report');
  assert.throws(()=>observed!.onNativeWebCitation!({id:'late',provider:'news',remoteId:'late',title:'Late'}),/time limit|stopped/,'late callbacks cannot append evidence after termination');
  await bounded.dispose();
}
index.close();
console.log('Advisory report synthesis, unlimited Codex procedures and durable timeout/Stop outcomes passed.');
