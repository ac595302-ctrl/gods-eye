import assert from 'node:assert/strict';
import {activityInWords,formatClock,formatDuration,recordStepTime,RUN_CARD_SURFACES,runFlow,runPhaseLabel,runSegments,runSteps,searchInWords} from '../src/features/ask-ai/ui/research/runCardModel';
import type {ResearchTrace} from '../src/shared/externalResearch';

const trace=(id:string,state:ResearchTrace['state'],extra:Partial<ResearchTrace>={}):ResearchTrace=>({id,tool:'feed_search',summary:id,state,...extra});

// A step starts once and its first terminal event ends it.
let times=recordStepTime(undefined,trace('a','running'),1000);
assert.deepEqual(times.a,{startedAt:1000});
times=recordStepTime(times,trace('a','running'),1500);
assert.deepEqual(times.a,{startedAt:1000},'a repeated running event does not restart the step');
times=recordStepTime(times,trace('a','completed'),3000);
assert.deepEqual(times.a,{startedAt:1000,endedAt:3000});
times=recordStepTime(times,trace('a','failed'),9000);
assert.equal(times.a.endedAt,3000,'a later event does not move the end');
times=recordStepTime(times,trace('b','completed'),3500);
assert.deepEqual(times.b,{startedAt:3500,endedAt:3500},'a step first seen finished has no invented duration');

// Steps without observed timing are left out rather than given a made-up duration.
assert.deepEqual(runSteps([trace('unseen','completed')],times),[]);

// Shares follow time: 2 s finished, 6 s still running, against a run started at 0.
const stepsForShare=[{...trace('done','completed'),startedAt:1000,endedAt:3000},{...trace('live','running'),startedAt:3000}];
const segments=runSegments(stepsForShare,0,9000);
assert.deepEqual(segments.map(item=>item.durationMs),[2000,6000]);
assert.deepEqual(segments.map(item=>item.share),[.25,.75]);
assert.deepEqual(segments.map(item=>item.startOffsetMs),[1000,3000]);

// Steps with no measurable time share evenly, without dividing by zero.
assert.deepEqual(runSegments([{...trace('x','completed'),startedAt:5,endedAt:5},{...trace('y','completed'),startedAt:5,endedAt:5}],0,9).map(item=>item.share),[.5,.5]);

// A long run keeps its newest steps.
const many=Array.from({length:40},(_,index)=>({...trace('s'+index,'completed'),startedAt:index,endedAt:index+1}));
const kept=runSegments(many,0,100);
assert.equal(kept.length,24);
assert.equal(kept.at(-1)?.step.id,'s39');
assert.equal(kept[0].step.id,'s16');

assert.equal(formatClock(75000),'1:15');
assert.equal(formatClock(-5),'0:00');
assert.equal(formatDuration(400),'400 ms');
assert.equal(formatDuration(1800),'1.8 s');
assert.equal(formatDuration(75000),'1:15');

// Each surface counts what its own user cares about, from what actually happened.
const none={traces:[],citations:[],agentCount:0};
for(const presentation of Object.values(RUN_CARD_SURFACES))assert.equal(presentation.measure(none),'','no activity reports no count');
const citation={id:'1',provider:'news',remoteId:'1',title:'One'} as const;
assert.equal(RUN_CARD_SURFACES.feed.measure({...none,traces:[trace('r','completed',{tool:'feed_read',itemCount:3}),trace('p','running',{tool:'feed_read',itemCount:9})]}),'3 articles read');
const now=(lastActivity:string,quietMs=0)=>({lastActivity,quietMs}),listed=[{summary:'Search · site:war.gov Cuba'}];
assert.equal(activityInWords(now('Started: Search · site:war.gov Cuba'),listed),'Search in war.gov · Cuba');
assert.equal(activityInWords(now('Finished: Search · site:war.gov Cuba'),listed),'Waiting for the next step','the finished step is the newest row already');
assert.equal(activityInWords(now('Finished: Search · site:war.gov Cuba'),[]),'Finished: Search in war.gov · Cuba','a folded card has no rows');
assert.equal(activityInWords(now('Started: Read the map',20000),listed),'Read the map · Waiting for the next step');
for(const [raw,words] of [
 ['Search · site:war.gov "quarantine" oil Cuba January 2026 ...','Search in war.gov · quarantine oil Cuba January 2026'],
 ['Search · site:a.gov OR site:b.gov “Cuba” vessels after:2026-12-24','Search in a.gov, b.gov · Cuba vessels'],
 ['Search · Cuba OR Havana news …','Search · Cuba OR Havana news'],['Search','Search'],['Open page · https://example.test/a','Open page · https://example.test/a'],
])assert.equal(searchInWords(raw),words);
assert.equal(RUN_CARD_SURFACES.neural.measure({...none,traces:[trace('r','completed',{tool:'neural_read',itemCount:1})]}),'1 record read');
assert.equal(RUN_CARD_SURFACES.intel.measure({traces:[],citations:[citation],agentCount:2}),'2 experts','the run line counts the sources itself');
assert.equal(RUN_CARD_SURFACES.report.measure({traces:[],citations:[citation,{...citation,id:'2'}],agentCount:0}),'');
assert.equal(RUN_CARD_SURFACES.stock.measure({...none,traces:[trace('a','completed',{summary:'Read source quote: AAPL'}),trace('b','completed',{summary:'Read qualified price history: AAPL'}),trace('c','completed',{summary:'Read source quote: MSFT'})]}),'2 symbols read');

// Phase wording is the surface's own, with the shared wording as its fallback.
assert.equal(runPhaseLabel('report','responding'),'Writing the report');
assert.equal(runPhaseLabel('neural','reading'),'Reading records');
assert.equal(runPhaseLabel('feed','reading'),'Reading sources');
// The run chart reads left to right in time. Nothing unobserved appears.
{
 const flowSteps=[
  {...trace('s1','completed',{tool:'feed_search',itemCount:12}),startedAt:0,endedAt:1000},
  {...trace('s2','completed',{tool:'memory_search'}),startedAt:1000,endedAt:1500},
  {...trace('r1','completed',{tool:'feed_read',itemCount:1}),startedAt:1500,endedAt:3000},
  {...trace('bad','failed',{tool:'codex_web_search',summary:'Open page · gone',error:'Gone'}),startedAt:3000,endedAt:3500},
  {...trace('s3','completed',{tool:'feed_search'}),startedAt:3500,endedAt:3600},
  {...trace('live','running',{tool:'feed_read'}),startedAt:3600},
 ];
 const flow=runFlow(flowSteps,5100);
 assert.deepEqual(flow.stages.map(stage=>stage.title),['Search','Read','Search','Read'],'returning to a kind of work starts a new column');
 assert.deepEqual(flow.stages.map(stage=>stage.status),['done','failed','done','running']);
 assert.equal(flow.stages[0].meta,'2/2');
 assert.deepEqual(flow.items.map(item=>item.status),['done','done','done','failed','done','running']);
 assert.equal(flow.items[0].meta,'1.0 s · 12 items');
 assert.equal(flow.items[5].meta,'1.5 s','a running step measures to now');
 const position=new Map(flow.items.map(item=>[item.id,flow.stages.findIndex(stage=>stage.id===item.stage)]));
 assert.ok(flow.links.every(link=>position.get(link.from)!+1===position.get(link.to)),'lines only run to the next column');
 assert.deepEqual(flow.links.filter(link=>link.to==='r1').map(link=>link.from),['s1','s2'],'steps merge into the next column');
 assert.equal(flow.links.at(-1)!.reached,false,'the column still running is not yet reached');
 const long=runFlow(Array.from({length:12},(_,i)=>({...trace('s'+i,'completed',{tool:'feed_read'}),startedAt:i,endedAt:i+1})),20);
 assert.equal(long.items.length,7,'a long column stays bounded');
 assert.equal(long.items[0].title,'6 earlier steps');
 const many=runFlow(Array.from({length:30},(_,i)=>({...trace('m'+i,'completed',{tool:i%2?'feed_read':'feed_search'}),startedAt:i,endedAt:i+1})),40);
 assert.equal(many.stages.length,8,'a long run keeps its latest columns');
 assert.equal(runFlow([],0).items.length,0);
}
console.log('Run card timing, shares and per-surface counts follow observed events.');
