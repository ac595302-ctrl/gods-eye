import {amount,dollars,mergeEarnings,usdForecast,type ForecastRow} from '../../stock-desk/shared/earningsForecast';
import type {Article} from '../../../store/useNewsStore';
import type {Draft} from './AskView';

/** Places to start from, made of what the app already reads: the stories of the day that have a picture, and the company
 * results that come next. They are drafts; a press fills the question and runs nothing. */
export type Story={lead:Article;articles:Article[]};
export type Cluster={articleIds?:string[];sourceCount?:number};
const MOST_REPORTS=8;
/** The most reported stories with a picture, one for each publisher that leads it. */
export function startingStories(articles:Article[],clusters:Cluster[],count=3):Story[]{
 const byId=new Map(articles.map(item=>[item.id,item])),pictured=(item:Article)=>/^(?:https?:|\/)/.test(item.image||''),used=new Set<string>(),leads=new Set<string>(),stories:Story[]=[];
 const take=(list:Article[])=>{const lead=list.find(item=>pictured(item)&&!leads.has(item.source));if(!lead||list.some(item=>used.has(item.id))||stories.length>=count)return;leads.add(lead.source);list.forEach(item=>used.add(item.id));stories.push({lead,articles:[lead,...list.filter(item=>item!==lead)].slice(0,MOST_REPORTS)});};
 for(const cluster of [...clusters].sort((a,b)=>(b.sourceCount||0)-(a.sourceCount||0)))take((cluster.articleIds||[]).flatMap(id=>byId.get(id)||[]));
 for(const article of articles)take([article]);
 return stories;
}
export {dollars};
type Call=ForecastRow & {name:string;marketCap?:string;retrievedAt?:string};
export const forecastFresh=(call:Call,now:Date)=>{
 if(typeof call.retrievedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(call.retrievedAt))return false;
 const age=now.getTime()-Date.parse(call.retrievedAt);
 return age>=0&&age<60*60_000;
};
export const shortName=(name:string)=>name.replace(/\s*\(the\)\s*$/i,'').replace(/,?\s+(?:common stock|ordinary shares|class [a-c].*)$/i,'').replace(/(?<!&),?\s+(?:incorporated|inc|corporation|corp|company|co|ltd|limited|plc|holdings)\.?$/i,'').replace(/\s+&\s+co\.?$/i,'');
const nextDay=(day:string)=>new Date(Date.parse(`${day}T00:00:00Z`)+86_400_000).toISOString().slice(0,10);
/** The largest companies that report in the next six weeks and have a forecast to measure against. */
export function comingResults(calls:Call[],now=new Date(),count=5):Array<Call&{day:string;forecast:number}>{
 const today=now.toISOString().slice(0,10),last=new Date(now.getTime()+42*86_400_000).toISOString().slice(0,10),seen=new Set<string>();
 return mergeEarnings(calls.filter(row=>row&&forecastFresh(row,now))).flatMap(call=>{
  if(!/^[A-Z0-9][A-Z0-9.-]{0,23}$/.test(call.symbol)||typeof call.name!=='string'||!call.name.trim())return [];
  const day=call.isoDate||call.date||'';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day<=today||day>last||!Number.isFinite(Date.parse(day))||
    new Date(day).toISOString().slice(0,10)!==day||call.estimated||call.endIsoDate||!forecastFresh(call,now))return [];
  const forecast=usdForecast(call);
  if(forecast===null)return [];
  return [{...call,day,forecast}];
 })
  .sort((a,b)=>(amount(b.marketCap)||0)-(amount(a.marketCap)||0)).filter(call=>!seen.has(call.symbol)&&seen.add(call.symbol)).slice(0,count).sort((a,b)=>a.day.localeCompare(b.day));
}
export function resultsDraft(call:Call&{day:string;forecast:number}):Draft{
 const name=shortName(call.name),figure=dollars(call.forecast),source='company results release or news';
 const date=new Date(call.day+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
 const quarter=call.fiscalQuarterEnding&&call.fiscalQuarterEnding!=='TBD'?' for the quarter ending '+call.fiscalQuarterEnding:'';
 const basis='USD EPS forecast'+quarter+' from '+call.source+' retrieved '+call.retrievedAt;
 return {draftQuestion:`Will ${name} (${call.symbol}) report more than ${figure} a share on ${date}?`,subjectQuery:call.name,relatedQuery:call.symbol,draftHorizon:nextDay(call.day),draftOutcomes:[
  {id:'yes',label:'Yes',criterion:`${name} reports earnings above ${figure} a share for the quarter, on ${date}, on the same basis as the ${basis}, in its results release or in a published report.`,resolvingSourceKind:source},
  {id:'no',label:'No',criterion:`The reported figure on that same basis is ${figure} or lower, or ${name} does not report on ${date}. A missing source is not proof of either outcome.`,resolvingSourceKind:source}]};
}
