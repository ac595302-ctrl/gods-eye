import type {IntelAnnotation} from '../../../shared/intelInvestigation';
import type {ResearchTrace} from '../../../shared/externalResearch';

export type SourceAttention=
 |{kind:'pin';id:string;title:string;detail:string;checkedAt:string}
 |{kind:'connector';id:string;title:string;detail:string;connector:string};
const CONNECTORS:Array<[RegExp,string]>=[[/gmail/i,'Gmail'],[/^x_|twitter/i,'X'],[/reddit/i,'Reddit']];

/** What this investigation can't currently read: pins whose last check failed, and connector steps
 * that failed in the latest run. A source that was never checked is not reported as failed. */
export function sourcesNeedingAttention(annotations:IntelAnnotation[],traces:ResearchTrace[]):SourceAttention[]{
 const pins=annotations.flatMap(item=>item.context&&item.contextCheck?.state==='unavailable'?[{kind:'pin' as const,id:item.id,title:item.context.title,detail:item.contextCheck.detail,checkedAt:item.contextCheck.checkedAt}]:[]);
 const connectors=traces.flatMap(trace=>{
  if(trace.state!=='failed')return [];
  const connector=CONNECTORS.find(([pattern])=>pattern.test(trace.tool))?.[1];
  return connector?[{kind:'connector' as const,id:trace.id,title:trace.summary,detail:trace.error||`${connector} did not answer this step.`,connector}]:[];
 });
 return [...pins,...connectors];
}
