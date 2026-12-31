import type {ResearchCitation,ResearchTrace} from '../../../../shared/externalResearch';
import type {ResearchProgress} from '../../../../shared/researchProgress';
import type {FlowItem,FlowLink,FlowStage,FlowStatus} from '../../../../components/flow/stageFlowLayout';

/** When this client saw a step start and finish. Not saved: a reopened conversation has no
 * step timing, so it shows its existing receipts rather than invented durations. */
export type RunStepTimes=Record<string,{startedAt:number;endedAt?:number}>;
export type RunStep=ResearchTrace&{startedAt:number;endedAt?:number};
export type RunSegment={step:RunStep;durationMs:number;share:number;startOffsetMs:number};
export type RunCardSurface='research'|'intel'|'feed'|'map'|'neural'|'report'|'stock'|'sports';

const MAX_SEGMENTS=24;
const TERMINAL_STATES=new Set<ResearchTrace['state']>(['completed','failed','cancelled']);

export function recordStepTime(times:RunStepTimes|undefined,trace:ResearchTrace,now:number):RunStepTimes{
 const current=times?.[trace.id];
 const startedAt=current?.startedAt??now;
 // A step can report running again; only its first terminal event ends it.
 const endedAt=current?.endedAt??(TERMINAL_STATES.has(trace.state)?now:undefined);
 return {...times,[trace.id]:endedAt===undefined?{startedAt}:{startedAt,endedAt}};
}

export function runSteps(traces:ResearchTrace[],times:RunStepTimes|undefined):RunStep[]{
 return traces.flatMap(trace=>{const time=times?.[trace.id];return time?[{...trace,...time}]:[];}).sort((a,b)=>a.startedAt-b.startedAt);
}

/** The same step done several times is one row with a count, where its newest one stands (F-431, 21 Dec 2026: ten rows of
 * the same words said nothing). A failed one is never hidden behind one that worked. */
export function collapseSteps<T extends Pick<ResearchTrace,'tool'|'summary'|'state'|'itemCount'|'error'>>(steps:readonly T[]):Array<T&{times:number}>{
 const rows=new Map<string,T&{times:number}>();
 for(const step of steps){
  const key=JSON.stringify([step.tool,step.summary,step.state,step.error??'']),known=rows.get(key);
  rows.delete(key);
  const items=step.itemCount===undefined&&known?.itemCount===undefined?undefined:(step.itemCount??0)+(known?.itemCount??0);
  rows.set(key,{...step,...(items===undefined?{}:{itemCount:items}),times:(known?.times??0)+1});
 }
 return [...rows.values()];
}
/** A web search in words: the site it looks at, then what it looks for. Search code, quote marks and the mark for more
 * searches are left out here; the step's own details keep the exact search. */
export function searchInWords(summary:string){
 const query=/^Search · (.+)$/s.exec(summary)?.[1];if(!query)return summary;
 const sites=[...new Set([...query.matchAll(/(?:^|\s)site:(\S+)/g)].map(match=>match[1]))];
 const words=query.replace(/(?:^|\s)(?:OR\s+)?-?(?:site|after|before|filetype|intitle|inurl):\S+/g,' ').replace(/^\s*OR\s+/,'').replace(/["“”]/g,'').replace(/\s*(?:\.{3}|…)\s*$/,'').replace(/\s+/g,' ').trim();
 const place=sites.length?`Search in ${sites.join(', ')}`:'Search';return words?`${place} · ${words}`:place;
}
/** What a run does now. A step that just finished is already the newest row of the list, so it is not said twice. */
export function activityInWords(progress:Pick<ResearchProgress,'lastActivity'|'quietMs'>,listed:ReadonlyArray<{summary:string}>){
 const waiting='Waiting for the next step',[,done,happened]=/^(Started: |Finished: )?(.*)$/s.exec(progress.lastActivity)!;
 if(done==='Finished: '&&happened&&listed.some(step=>step.summary.startsWith(happened)))return waiting;
 return `${done==='Finished: '?done:''}${searchInWords(happened)}${progress.quietMs>=20000?` · ${waiting}`:''}`;
}
export const stepLabel=(step:{summary:string;times:number})=>step.times>1?`${searchInWords(step.summary)} (${step.times} times)`:searchInWords(step.summary);

/** One segment per step, sized by time. A long run keeps its newest steps. */
export function runSegments(steps:RunStep[],runStartedAt:number,now:number):RunSegment[]{
 const shown=steps.slice(-MAX_SEGMENTS);
 const durations=shown.map(step=>Math.max(0,(step.endedAt??now)-step.startedAt));
 const total=durations.reduce((sum,value)=>sum+value,0);
 return shown.map((step,index)=>({step,durationMs:durations[index],share:total?durations[index]/total:1/shown.length,startOffsetMs:Math.max(0,step.startedAt-runStartedAt)}));
}

export function formatClock(ms:number){
 const seconds=Math.max(0,Math.floor(ms/1000));
 return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
}

export function formatDuration(ms:number){
 if(ms<1000)return ms+' ms';
 if(ms<60000)return (ms/1000).toFixed(1)+' s';
 return formatClock(ms);
}

const uniqueCount=(values:Array<string|undefined>)=>new Set(values.filter(Boolean)).size;
const plural=(count:number,one:string,many=one+'s')=>`${count} ${count===1?one:many}`;
const finished=(traces:ResearchTrace[],tools:string[])=>traces.filter(trace=>tools.includes(trace.tool)&&trace.state==='completed');
const itemTotal=(traces:ResearchTrace[])=>traces.reduce((sum,trace)=>sum+(trace.itemCount??1),0);
const quotedSymbol=/^Read (?:source quote|qualified price history): ([A-Z0-9.^=-]{1,16})/;

type RunFacts={traces:ResearchTrace[];citations:ResearchCitation[];agentCount:number};
type SurfacePresentation={
 title:string;
 phases?:Partial<Record<ResearchProgress['phase'],string>>;
 /** What this surface's user cares about, counted from what actually happened. The run line itself counts the sources, so they
  * are never repeated here. */
 measure(facts:RunFacts):string;
};
const experts=({agentCount}:RunFacts)=>agentCount?plural(agentCount,'expert'):'',nothing=()=>'';

export const RUN_CARD_SURFACES:Record<RunCardSurface,SurfacePresentation>={
 research:{title:'Research',measure:nothing},
 intel:{title:'Investigation',phases:{preparing:'Preparing the investigation',working:'Investigating'},measure:experts},
 feed:{title:'Ask Feed',measure:({traces})=>{const read=itemTotal(finished(traces,['feed_read']));return read?plural(read,'article')+' read':'';}},
 map:{title:'Ask Map',phases:{preparing:'Preparing the map question',searching:'Searching map evidence',reading:'Reading map evidence'},measure:nothing},
 neural:{title:'Neural research',phases:{searching:'Searching the map',reading:'Reading records'},measure:({traces})=>{const read=itemTotal(finished(traces,['neural_read','memory_read']));return read?plural(read,'record')+' read':'';}},
 report:{title:'Report',phases:{preparing:'Preparing the report',searching:'Researching sources',reading:'Reading sources',responding:'Writing the report'},measure:experts},
 stock:{title:'Stock research',measure:facts=>{const symbols=uniqueCount(facts.traces.map(trace=>quotedSymbol.exec(trace.summary)?.[1]));return symbols?plural(symbols,'symbol')+' read':'';}},
 sports:{title:'Sports research',measure:nothing},
};

export const DEFAULT_PHASE_LABELS:Record<ResearchProgress['phase'],string>={preparing:'Preparing research',searching:'Searching sources',reading:'Reading sources',responding:'Receiving model output',working:'Research is running'};
export function runPhaseLabel(surface:RunCardSurface,phase:ResearchProgress['phase']){
 return RUN_CARD_SURFACES[surface].phases?.[phase]??DEFAULT_PHASE_LABELS[phase];
}

export type RunFlow={stages:FlowStage[];items:FlowItem[];links:FlowLink[]};
const RUN_STAGES:Array<{id:string;title:string;matches(step:RunStep):boolean}>=[
 {id:'search',title:'Search',matches:step=>/search/.test(step.tool)&&!/^(?:Open page|Find in page)/.test(step.summary)},
 {id:'read',title:'Read',matches:step=>/read|media|web_search|quote|history/.test(step.tool)},
 {id:'measure',title:'Measure',matches:step=>/strategy|calculate|analysis/.test(step.tool)},
 {id:'other',title:'Work',matches:()=>true},
];
const flowStatus=(state:ResearchTrace['state']):FlowStatus=>state==='completed'?'done':state==='running'?'running':state==='failed'?'failed':'stopped';
const COLUMN_ITEM_LIMIT=6,COLUMN_LIMIT=8,FULL_LINK_LIMIT=9;
/**
 * The observed run as a chart, left to right in time. A new column starts whenever the kind of work
 * changes. Lines mean "came before", not that one step depended on another.
 */
export function runFlow(steps:RunStep[],now:number):RunFlow{
 const runs:Array<{stage:typeof RUN_STAGES[number];steps:RunStep[]}>=[];
 for(const step of steps){
  const stage=RUN_STAGES.find(item=>item.matches(step))!;
  if(runs.at(-1)?.stage.id===stage.id)runs.at(-1)!.steps.push(step);else runs.push({stage,steps:[step]});
 }
 const firstShown=Math.max(0,runs.length-COLUMN_LIMIT);
 const columns=runs.slice(firstShown).map((run,index)=>{
  const id=`${run.stage.id}-${firstShown+index}`,rows=collapseSteps(run.steps),kept=rows.slice(-COLUMN_ITEM_LIMIT),hidden=rows.slice(0,rows.length-kept.length).reduce((sum,row)=>sum+row.times,0);
  const items:FlowItem[]=[
   ...(hidden?[{id:'more:'+id,stage:id,title:`${hidden} earlier ${hidden===1?'step':'steps'}`,status:'none' as const}]:[]),
   ...kept.map(step=>({id:step.id,stage:id,title:stepLabel(step),status:flowStatus(step.state),meta:formatDuration(Math.max(0,(step.endedAt??now)-step.startedAt))+(typeof step.itemCount==='number'?` · ${step.itemCount} ${step.itemCount===1?'item':'items'}`:''),detail:step.error})),
  ];
  const status:FlowStatus=run.steps.some(step=>step.state==='running')?'running':run.steps.some(step=>step.state==='failed')?'failed':'done';
  return {stage:{id,title:run.stage.title,meta:`${run.steps.filter(step=>step.state!=='running').length}/${run.steps.length}`,status} as FlowStage,items,running:status==='running'};
 });
 const links=columns.slice(1).flatMap((column,index)=>{
  const before=columns[index].items,reached=!column.running;
  if(before.length*column.items.length<=FULL_LINK_LIMIT)return before.flatMap(from=>column.items.map(to=>({from:from.id,to:to.id,reached})));
  return [{from:before.at(-1)!.id,to:column.items[0].id,reached}];
 });
 return {stages:columns.map(column=>column.stage),items:columns.flatMap(column=>column.items),links};
}
