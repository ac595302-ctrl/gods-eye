import {summaryEdition} from '../../../../platform/memory/server/sources/sportsSections';
import {sportsScalar} from '../../contracts/sportsObservations';
import type {SportsCheck} from '../../contracts/sportsObservations';
import {retainSportsMatches,sportsKeys} from './sportsMemory';
import {promoteSportsSection,type SportsStore} from './sportsPromotion';
import type {SportsLeagueConfig,SportsMatch} from './service';

const record=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const list=(value:unknown):unknown[]=>Array.isArray(value)?value:[];
const text=(value:unknown,max:number)=>sportsScalar(value).slice(0,max);

/** Preserve the selected game's provider box score and scoring list, with explicit
 * coverage. No model probability, odds, player graph edges, or fetched context. */
export function retainSportsMatchSummary(store:SportsStore,league:SportsLeagueConfig,match:SportsMatch,details:unknown){
  const key=sportsKeys.match(league,match.id);
  const accepted=retainSportsMatches(store,[match],()=>league).get(key)!;
  const ordinary={objectId:accepted.event.objectId,revision:accepted.event.revision,sections:[accepted.event,accepted.listing]};
  const body=record(details),check=body.observation as SportsCheck|undefined;
  // The route hands both values over from the same normalized response.
  // A fallback or a separately supplied box score cannot extend a game receipt.
  if(body.fallback||body.match!==match||!check||check!==match.observation||
    check.league!==(league.id==='CUSTOM'?league.endpoint:String(league.id))||check.count!==1||check.omitted||
    check.provider!=='ESPN'||check.endpoint!==league.endpoint||check.resource!=='summary'||
    check.scope!==match.id||check.state!=='ok'||!check.checkedAt||!check.requestedAt)return ordinary;
  const edition=summaryEdition(ordinary.sections);
  const sides=match.race?[]:[match.home,match.away];
  const box=list(body.stats),events=list(body.scoringEvents);
  const statistics=box.slice(0,2).flatMap(value=>{
    const side=record(value),team=record(side.team),participant=sides.find(s=>s.id===text(team.id,64));
    if(!participant)return [];
    return list(side.statistics).slice(0,80).flatMap(item=>{
      const stat=record(item),label=text(stat.label||stat.name,160),value=text(stat.displayValue,100);
      return label&&value?[{label,value,context:participant.name}]:[];
    });
  });
  const scoring=events.slice(-160).flatMap(item=>{
    const event=record(item),label=text(event.label||event.type,160),value=text(event.text,400);
    if(!label||!value)return [];
    return [{label,value,context:[text(event.period,60),text(event.clock,60),text(event.score,60)].filter(Boolean).join(' · ')}];
  });
  const omitted=Math.max(0,box.slice(0,2).reduce<number>((n,item)=>n+list(record(item).statistics).length,0)-statistics.length)+events.length-scoring.length;
  // Unknown additional side groups are excluded rather than counted as individual statistics.
  const extraGroups=Math.max(0,box.length-2);
  try{
    const summary=store.inWorldMemoryTransaction(()=>promoteSportsSection(store,{
      key,slot:'summary',name:match.race?.name||match.away.name+' at '+match.home.name,
      kind:'event',subtype:'sports_match',identifiers:{espnEvent:league.endpoint+':'+match.id},
      endpoint:league.endpoint,league:league.label,checkedAt:check.checkedAt,requestedAt:check.requestedAt,
      resource:'summary',scope:match.id,description:'ESPN selected game box score and scoring timeline.',
      fields:{edition},payload:{edition,eventId:match.id,statistics,scoring,omitted,extraGroups,providerTimelineBound:160},
    }).proof);
    return {objectId:summary.objectId,revision:summary.revision,
      sections:[accepted.event,accepted.listing,summary].map(proof=>({...proof,revision:summary.revision}))};
  }catch{return ordinary;}
}
