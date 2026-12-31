import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {dollars,isoDay,nameScore,wholeSentences,type ToolResult,type YearsExtra} from '../contracts/investigate';
import {gather,getJson,nothingAnswered,toolError,type ToolFetch} from './toolFetch';

/** Money from the US government to one recipient: contracts and grants by year, who paid, and the largest contracts
 * (owner, 23 Dec 2026). USAspending.gov is the government's own public record; it needs no key. */
const API='https://api.usaspending.gov/api/v2/',SITE='https://www.usaspending.gov/',YEARS=10;
type Json=Record<string,any>;
const list=(value:unknown):Json[]=>Array.isArray(value)?value.filter(item=>item&&typeof item==='object'):[];
const amount=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?value:0;
/** Register names stand in capitals: "LOCKHEED MARTIN CORP" reads as "Lockheed Martin Corp". */
export const plainName=(value:unknown)=>{const name=String(value??'').replace(/\s+/g,' ').trim().slice(0,200);return /[a-z]/.test(name)?name:name.toLowerCase().replace(/(^|[^\p{L}'’])(\p{L})/gu,(_all,before,letter)=>before+letter.toUpperCase()).replace(/\b(Llc|Lp|Llp|Usa|Us|Ii|Iii|Iv|Nv|Plc|Gmbh)\b/g,word=>word.toUpperCase()).replace(/\b(Of|And|The|For|In|At)\b(?!^)/g,(word,_w,at)=>at?word.toLowerCase():word);};

/** Old records hold a row of codes in place of words ("200204!008532!1700!AF600"): that says nothing to a person. */
const told=(value:unknown)=>{const text=String(value||'').replace(/\s+/g,' ').trim();return !text||/^IGF::\S+$/.test(text)||(text.match(/!/g)||[]).length>3?'Not described':wholeSentences(text,300);};

export async function governmentSpending(input:string,options:{signal:AbortSignal;fetchUrl?:ToolFetch;now?:Date}):Promise<ToolResult<YearsExtra>>{
 const {signal}=options,fetchUrl=options.fetchUrl||safeExternalFetch,now=options.now||new Date(),retrievedAt=now.toISOString(),name=input.replace(/\s+/g,' ').trim();
 if(name.length<3)throw toolError('Enter the name of a company or an organization.');
 const read=(path:string,ask:unknown)=>getJson<Json>(fetchUrl,API+path,signal,{ask,timeoutMs:30_000});
 const found=list((await read('recipient/',{keyword:name,limit:20,page:1,order:'desc',sort:'amount',award_type:'all'}).catch(error=>{signal.throwIfAborted();throw nothingAnswered([{reason:String(error?.message||'')}],'USAspending.gov did not answer. Try again.');})).results).filter(row=>typeof row.id==='string'&&row.name);
 const source={name:'USAspending.gov',url:SITE+'recipient',retrievedAt};
 // The group a company belongs to (level P) holds the whole sum; then the closest name, then the largest amount.
 const ranked=found.map(row=>({row,score:name.toUpperCase()===row.uei?2:Math.round(nameScore(name,String(row.name))*20)/20})).sort((a,b)=>b.score-a.score||Number(b.row.recipient_level==='P')-Number(a.row.recipient_level==='P')||amount(b.row.amount)-amount(a.row.amount));
 const best=ranked[0]?.score>=.6?ranked[0].row:null;
 const others=(rows:Json[])=>rows.length?[{id:'candidates',title:best?'Other recipients with a name like this':'Recipients with a name like this',note:'One company can stand in the record more than once, each with its own number. Choose one to read it.',table:{columns:['Name','Number','Last 12 months'],rows:[...rows].sort((a,b)=>amount(b.amount)-amount(a.amount)).slice(0,12).map(row=>({cells:[plainName(row.name),String(row.uei||''),dollars(amount(row.amount))],url:`${SITE}recipient/${encodeURIComponent(row.id)}/latest`,look:{tool:'spending' as const,subject:String(row.uei||row.name)}})),...(rows.length>12?{more:rows.length-12}:{})}}]:[];
 if(!best)return {tool:'spending',subject:name,title:name,retrievedAt,summary:found.length?`No recipient of US government money has exactly this name. ${found.length} have a name like it.`:`USAspending.gov lists no recipient of US government money with the name ${name}.`,sections:others(found),sources:[source],failed:[],entities:[],links:[],extra:{years:null}};
 const thisYear=now.getUTCFullYear()+(now.getUTCMonth()>=9?1:0),period=[{start_date:`${thisYear-YEARS}-10-01`,end_date:now.toISOString().slice(0,10)}],filters={recipient_id:best.id,time_period:period};
 const {values,failed}=await gather({
  'Recipient profile':()=>getJson<Json>(fetchUrl,`${API}recipient/${encodeURIComponent(best.id)}/?year=latest`,signal,{timeoutMs:30_000}),
  'Amounts by year':()=>read('search/spending_over_time/',{group:'fiscal_year',filters}),
  'Who paid':()=>read('search/spending_by_category/awarding_agency/',{filters,limit:8,page:1}),
  'Largest contracts':()=>read('search/spending_by_award/',{filters:{...filters,award_type_codes:['A','B','C','D']},fields:['Award ID','Recipient Name','Award Amount','Awarding Agency','Description','Start Date','generated_internal_id'],sort:'Award Amount',order:'desc',limit:20,page:1}),
 },signal);
 const profile=(values['Recipient profile']||{}) as Json,title=plainName(profile.name||best.name),place=(profile.location||{}) as Json,page=`${SITE}recipient/${encodeURIComponent(best.id)}/latest`,names=[String(best.name),...(Array.isArray(profile.alternate_names)?profile.alternate_names.map(String):[])];
 const rows=list((values['Amounts by year'] as Json)?.results).map(row=>({year:Number(row.time_period?.fiscal_year),values:[amount(row.Contract_Obligations)+amount(row.Idv_Obligations),amount(row.Grant_Obligations)+amount(row.Direct_Obligations)+amount(row.Other_Obligations)],all:amount(row.aggregated_amount)})).filter(row=>Number.isInteger(row.year)).sort((a,b)=>a.year-b.year);
 const total=rows.reduce((sum,row)=>sum+row.all,0),agencies=list((values['Who paid'] as Json)?.results).filter(row=>row.name&&amount(row.amount)>0);
 // The source also returns contracts of companies that it joined to this group by number only. Those are counted, not shown.
 const contracts=list((values['Largest contracts'] as Json)?.results),own=contracts.filter(row=>names.some(item=>nameScore(item,String(row['Recipient Name']||''))>=.85)),others2=rows.reduce((sum,row)=>sum+row.values[1],0),grants=others2>total*.01;
 return {tool:'spending',subject:name,title,retrievedAt,
  summary:rows.length?`${title}: ${dollars(total)} from the US government in the fiscal years ${rows[0].year} to ${rows.at(-1)!.year}${agencies[0]?`, most of it from the ${agencies[0].name}`:''}.`:`${title}: a recipient of US government money. The amounts by year did not arrive.`,
  sections:[{id:'recipient',title:'Recipient',facts:[{label:'Name in the record',value:String(profile.name||best.name),url:page},...(place.city_name||place.state_code?[{label:'Office',value:[plainName(place.city_name),place.state_code,place.country_code==='USA'?'United States':plainName(place.country_name)].filter(Boolean).join(', ')}]:[]),...(profile.uei?[{label:'Government number (UEI)',value:String(profile.uei)}]:[]),...(profile.parent_name&&profile.parent_name!==profile.name?[{label:'Part of',value:plainName(profile.parent_name)}]:[]),{label:'Last 12 months',value:dollars(amount(best.amount))}]},
   ...(agencies.length?[{id:'agencies',title:'Who paid',table:{columns:['Department or agency','Amount','Share'],rows:agencies.map(row=>({cells:[String(row.name),dollars(amount(row.amount)),total>0?amount(row.amount)/total<.01?'Under 1%':`${Math.round(amount(row.amount)/total*100)}%`:'']}))}}]:[]),
   ...(rows.length?[{id:'years',title:'Amounts by year',table:{columns:['Fiscal year','Contracts','Grants and other'],rows:[...rows].reverse().map(row=>({cells:[String(row.year),dollars(row.values[0]),dollars(row.values[1])]}))}}]:[]),
   ...others(ranked.map(item=>item.row).filter(row=>row!==best)),
   ...(own.length?[{id:'awards',title:'Largest contracts',...(contracts.length>own.length?{note:`${contracts.length-own.length} of the first ${contracts.length} contracts stand under another company’s name and are left out.`}:{}),table:{columns:['Contract','For what','Paid by','Began','Amount'],rows:own.slice(0,10).map(row=>({cells:[String(row['Award ID']||''),told(row.Description),String(row['Awarding Agency']||''),isoDay(row['Start Date']),dollars(amount(row['Award Amount']))],...(row.generated_internal_id?{url:`${SITE}award/${encodeURIComponent(row.generated_internal_id)}`}:{})}))}}]:[])],
  sources:[{...source,url:page}],failed,
  entities:[{key:`recipient:uei:${profile.uei||best.uei||best.id}`,kind:'organization',label:title,url:page},...agencies.slice(0,5).map(row=>({key:`us-agency:${String(row.code||row.name).toLowerCase()}`,kind:'organization' as const,label:String(row.name)}))],
  links:agencies.slice(0,5).map(row=>({from:`us-agency:${String(row.code||row.name).toLowerCase()}`,to:`recipient:uei:${profile.uei||best.uei||best.id}`,relation:'linked_to' as const,text:`${row.name} paid ${title} ${dollars(amount(row.amount))} in the fiscal years ${rows[0]?.year??thisYear-YEARS+1} to ${rows.at(-1)?.year??thisYear}.`,source:'USAspending.gov'})),
  extra:{years:rows.length?{heading:'Money by fiscal year',kinds:grants?['Contracts','Grants and other']:['Money'],rows:rows.map(row=>({year:row.year,values:grants?row.values:[row.values[0]+row.values[1]]})),note:`${grants?'':'Almost all of it is contracts. '}A fiscal year ends on 30 September. ${thisYear} is not complete.`}:null}};
}
