import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {dayName,isoDay,wholeSentences,type ToolResult} from '../contracts/investigate';
import {gather,getJson,nothingAnswered,toolError,type ToolFetch} from './toolFetch';

/** One published security flaw: what it is, how serious, and whether it is used in attacks now; or, for the name of a
 * product, its newest flaws (owner, 23 Dec 2026). The CVE register, FIRST's EPSS estimate and the US database NVD are
 * public and need no key. */
type Json=Record<string,any>;
const list=(value:unknown):Json[]=>Array.isArray(value)?value.filter(item=>item&&typeof item==='object'):[];
const english=(value:unknown)=>String((list(value).find(item=>/^en/i.test(String(item.lang)))||{}).value||'').replace(/\s+/g,' ').trim();
export const flawNumber=(input:string)=>input.trim().toUpperCase().match(/\bCVE-\d{4}-\d{4,7}\b/)?.[0]||null;
const WORDS:Record<string,string>={CRITICAL:'Critical',HIGH:'High',MEDIUM:'Medium',LOW:'Low',NONE:'None'};
/** The newest standard that a record is scored with. */
function score(metrics:Json[]):{value:number;word:string}|null{for(const kind of ['cvssV4_0','cvssV3_1','cvssV3_0','cvssV2_0'])for(const metric of metrics){const item=metric[kind];if(typeof item?.baseScore==='number')return {value:item.baseScore,word:WORDS[String(item.baseSeverity)]||(item.baseScore>=9?'Critical':item.baseScore>=7?'High':item.baseScore>=4?'Medium':'Low')};}return null;}
const page=(id:string)=>`https://www.cve.org/CVERecord?id=${id}`;

export async function securityFlaw(input:string,options:{signal:AbortSignal;fetchUrl?:ToolFetch;now?:Date}):Promise<ToolResult<null>>{
 const id=flawNumber(input);
 return id?oneFlaw(id,options):ofProduct(input.replace(/\s+/g,' ').trim(),options);
}
async function oneFlaw(id:string,options:{signal:AbortSignal;fetchUrl?:ToolFetch;now?:Date}):Promise<ToolResult<null>>{
 const {signal}=options,fetchUrl=options.fetchUrl||safeExternalFetch,retrievedAt=(options.now||new Date()).toISOString();
 const {values,failed}=await gather({
  'CVE register':()=>getJson<Json>(fetchUrl,`https://cveawg.mitre.org/api/cve/${id}`,signal,{timeoutMs:20_000}).catch(error=>{if(/No record/.test(String(error?.message)))return null;throw error;}),
  'EPSS estimate':()=>getJson<Json>(fetchUrl,`https://api.first.org/data/v1/epss?cve=${id}`,signal),
 },signal);
 const record=values['CVE register'] as Json|null|undefined;
 if(record===undefined)throw nothingAnswered(failed,'The CVE register did not answer. Try again.');
 const sources=[{name:'CVE register',url:page(id),retrievedAt}];
 if(!record||record.cveMetadata?.state==='REJECTED')return {tool:'flaw',subject:id,title:id,retrievedAt,summary:record?`${id}: this number was withdrawn and names no flaw.`:`${id}: the register has no public record with this number.`,sections:[],sources,failed,entities:[],links:[],extra:null};
 const main=(record.containers?.cna||{}) as Json,added=list(record.containers?.adp),metrics=[...list(main.metrics),...added.flatMap(item=>list(item.metrics))],rated=score(metrics),other=(type:string)=>metrics.find(item=>item.other?.type===type)?.other?.content as Json|undefined;
 const attacked=other('kev'),since=dayName(attacked?.dateAdded),judged=list(other('ssvc')?.options).find(item=>typeof item.Exploitation==='string')?.Exploitation as string|undefined;
 const estimate=list((values['EPSS estimate'] as Json)?.data)[0],chance=Number(estimate?.epss),title=String(main.title||'').trim()||id,text=english(main.descriptions);
 const kinds=[...new Set(list(main.problemTypes).flatMap(item=>list(item.descriptions)).map(item=>String(item.description||'').replace(/^CWE-\d+\s*:?\s*/,'')).filter(item=>item&&!/^n\/a$/i.test(item)))];
 const products=list(main.affected).filter(item=>item.product&&!/^n\/a$/i.test(String(item.product))),versions=(item:Json)=>{const said=list(item.versions).filter(row=>row.status!=='unaffected').map(row=>{const from=String(row.version||''),to=row.lessThan||row.lessThanOrEqual;return to&&!/\*/.test(String(to))?`${from==='0'||/^n\/a$/i.test(from)?'Before':`${from} to before`} ${to}`.replace(/to before (.*)$/,(_all,end)=>row.lessThanOrEqual?`to ${end}`:`to before ${end}`):`${from}${to?' and later':''}`;}).filter(Boolean);return said.slice(0,6).join('; ')+(said.length>6?`; and ${said.length-6} more`:'')||'See the register';};
 const refs=list(main.references).filter(item=>/^https:\/\//.test(String(item.url)));
 return {tool:'flaw',subject:id,title:title===id?id:`${id}: ${title}`,retrievedAt,
  summary:`${id}: ${rated?`${rated.word.toLowerCase()} severity, ${rated.value} of 10`:'no severity score yet'}. ${attacked?`It is used in attacks${since?`, listed as such since ${since}`:''}.`:judged==='active'?'It is reported as used in attacks.':judged==='poc'?'A working example of an attack is public. It is not on the US list of flaws used in attacks.':'It is not on the US list of flaws used in attacks.'}`,
  sections:[{id:'flaw',title:'The flaw',facts:[...(text?[{label:'What it is',value:wholeSentences(text,2400)}]:[]),...(rated?[{label:'Severity',value:`${rated.value} of 10, ${rated.word.toLowerCase()}`,warn:rated.value>=7}]:[]),{label:'Used in attacks',value:attacked?`Yes${since?`, on the US list since ${since}`:''}`:judged==='active'?'Yes, by report':judged==='poc'?'A working example is public':'Not on the US list',...(attacked?{warn:true}:{}),...(/^https:\/\//.test(String(attacked?.reference||''))?{url:String(attacked!.reference)}:{})},...(Number.isFinite(chance)?[{label:'Chance of an attack in 30 days',value:chance>.99?'Over 99%':`${(chance*100).toLocaleString('en-US',{maximumSignificantDigits:2})}%`,note:'EPSS, a computer estimate for the whole internet',url:'https://www.first.org/epss/'}]:[]),...(kinds.length?[{label:'Kind of mistake',value:kinds.slice(0,4).join('; ')}]:[]),{label:'Published',value:isoDay(record.cveMetadata?.datePublished)||'Not said'},...(isoDay(record.cveMetadata?.dateUpdated)?[{label:'Last changed',value:isoDay(record.cveMetadata.dateUpdated)}]:[])]},
   ...(products.length?[{id:'affected',title:'What it affects',table:{columns:['Product','From','Versions'],rows:products.slice(0,20).map(item=>({cells:[String(item.product),/^n\/a$/i.test(String(item.vendor||'n/a'))?'':String(item.vendor),versions(item)]})),...(products.length>20?{more:products.length-20}:{})}}]:[]),
   ...(refs.length?[{id:'references',title:'What was published about it',table:{columns:['Page'],rows:refs.slice(0,12).map(item=>({cells:[String(item.name&&!/^https?:/.test(String(item.name))?item.name:new URL(String(item.url)).hostname.replace(/^www\./,'')+new URL(String(item.url)).pathname).slice(0,200)],url:String(item.url)})),...(refs.length>12?{more:refs.length-12}:{})}}]:[])],
  sources:[...sources,...(estimate?[{name:'EPSS, FIRST.org',url:'https://www.first.org/epss/',retrievedAt}]:[])],failed,
  entities:[{key:`vulnerability:${id.toLowerCase()}`,kind:'vulnerability',label:id,detail:title===id?undefined:title.slice(0,300),url:page(id)}],links:[],extra:null};
}
async function ofProduct(name:string,options:{signal:AbortSignal;fetchUrl?:ToolFetch;now?:Date}):Promise<ToolResult<null>>{
 const {signal}=options,fetchUrl=options.fetchUrl||safeExternalFetch,retrievedAt=(options.now||new Date()).toISOString(),SHOWN=20;
 if(name.length<3)throw toolError('Enter a number such as CVE-2021-44228, or the name of a product.');
 const read=(startIndex:number,resultsPerPage:number)=>getJson<Json>(fetchUrl,`https://services.nvd.nist.gov/rest/json/cves/2.0?${new URLSearchParams({keywordSearch:name,resultsPerPage:String(resultsPerPage),startIndex:String(startIndex)})}`,signal,{timeoutMs:40_000,limit:6*1024*1024}).catch(error=>{signal.throwIfAborted();throw nothingAnswered([{reason:String(error?.message||'')}],'The US flaw database did not answer. Try again in a minute.');});
 // The database lists the oldest first: the first question asks how many there are, the second for the last of them.
 const total=Number((await read(0,1)).totalResults)||0,rows=total?list((await read(Math.max(0,total-SHOWN),SHOWN)).vulnerabilities).map(item=>item.cve as Json).filter(item=>item?.id).sort((a,b)=>String(b.published).localeCompare(String(a.published))):[];
 const rated=(item:Json)=>score(Object.entries((item.metrics||{}) as Json).flatMap(([kind,values])=>list(values).map(value=>({[kind.replace('cvssMetricV40','cvssV4_0').replace('cvssMetricV31','cvssV3_1').replace('cvssMetricV30','cvssV3_0').replace('cvssMetricV2','cvssV2_0')]:value.cvssData}))));
 const serious=rows.filter(item=>(rated(item)?.value||0)>=9).length;
 return {tool:'flaw',subject:name,title:name,retrievedAt,
  summary:total?`${name}: ${total.toLocaleString('en-US')} published flaw${total===1?'':'s'} name${total===1?'s':''} it. ${rows.length<total?`The newest ${rows.length} are here`:'All are here'}${serious?`, ${serious} of them critical`:''}.`:`${name}: the US flaw database has no flaw that names it.`,
  sections:rows.length?[{id:'flaws',title:rows.length<total?'Newest flaws':'Flaws',note:'Choose a number to see whether it is used in attacks.',table:{columns:['Number','What it is','Severity','Published'],rows:rows.map(item=>{const value=rated(item);return {cells:[String(item.id),wholeSentences(english(item.descriptions),320),value?`${value.value}, ${value.word.toLowerCase()}`:'No score yet',isoDay(item.published)],url:page(String(item.id)),look:{tool:'flaw' as const,subject:String(item.id)},...(value&&value.value>=9?{warn:true}:{})};}),...(total>rows.length?{more:total-rows.length}:{})}}]:[],
  sources:[{name:'National Vulnerability Database',url:`https://nvd.nist.gov/vuln/search/results?${new URLSearchParams({query:name})}`,retrievedAt}],failed:[],
  entities:rows.slice(0,SHOWN).map(item=>({key:`vulnerability:${String(item.id).toLowerCase()}`,kind:'vulnerability' as const,label:String(item.id),detail:english(item.descriptions).slice(0,300),url:page(String(item.id))})),links:[],extra:null};
}
