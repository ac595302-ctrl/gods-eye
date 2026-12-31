import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {isoDay,type CompanyExtra,type CompanyNode,type ToolEntity,type ToolLink,type ToolResult,type ToolSection} from '../contracts/investigate';
import {gather,getJson,nothingAnswered,toolError,type ToolFetch} from './toolFetch';
import {sanctionsList,screenNames,type SanctionsList} from './sanctionsList';

type Json=Record<string,any>;
const list=(value:unknown):Json[]=>Array.isArray(value)?value:[];
const API='https://api.gleif.org/api/v1/lei-records';
const address=(value:Json|undefined)=>[...list(value?.addressLines).map(String),value?.city,value?.region,value?.postalCode,value?.country].filter(Boolean).join(', ');
const sentence=(value:string)=>value.charAt(0).toUpperCase()+value.slice(1).toLowerCase().replaceAll('_',' ');
const node=(record:Json,level:CompanyNode['level']):CompanyNode=>({lei:record.attributes.lei,name:record.attributes.entity?.legalName?.name||record.attributes.lei,country:record.attributes.entity?.legalAddress?.country,status:record.attributes.entity?.status,level});
const candidate=(record:Json)=>{const entity=record.attributes?.entity||{};return {lei:String(record.attributes?.lei||record.id),name:String(entity.legalName?.name||''),country:String(entity.legalAddress?.country||''),city:String(entity.legalAddress?.city||''),status:String(entity.status||''),registeredAs:entity.registeredAs?String(entity.registeredAs):undefined};};

/** Registered companies with a name like this, then who owns whom as the companies themselves reported it, and the US
 * sanctions list compared by spelling. A name match is a lead to check, not a finding. */
export async function companyCheck(input:{name?:string;lei?:string},options:{signal:AbortSignal;fetchUrl?:ToolFetch;sanctions?:()=>Promise<SanctionsList>;now?:Date}):Promise<ToolResult<CompanyExtra>>{
 const {signal}=options,fetchUrl=options.fetchUrl||safeExternalFetch,retrievedAt=(options.now||new Date()).toISOString(),lei=(input.lei||'').trim().toUpperCase(),name=(input.name||'').replace(/\s+/g,' ').trim().slice(0,160);
 if(lei&&!/^[A-Z0-9]{18}\d{2}$/.test(lei))throw toolError('That is not a legal entity identifier.');
 if(!lei&&name.length<2)throw toolError('Enter a company or person’s name.');
 const query=(parameters:Record<string,string>)=>`${API}?${new URLSearchParams(parameters)}`;
 const missing=(error:unknown)=>{if(error instanceof Error&&/No record/.test(error.message))return null;throw error;};
 const {values,failed}=await gather({
  'GLEIF register':async()=>lei?{record:(await getJson<Json>(fetchUrl,`${API}/${lei}`,signal)).data as Json,candidates:[] as Json[]}
   :{record:null as Json|null,candidates:list((await getJson<Json>(fetchUrl,query({'filter[fulltext]':name,'page[size]':'20'}),signal)).data)},
  ...(lei?{'Direct parent':async()=>(await getJson<Json>(fetchUrl,`${API}/${lei}/direct-parent`,signal).catch(missing))?.data as Json|undefined,
   'Ultimate parent':async()=>(await getJson<Json>(fetchUrl,`${API}/${lei}/ultimate-parent`,signal).catch(missing))?.data as Json|undefined,
   'Subsidiaries':async()=>{const body=await getJson<Json>(fetchUrl,`${API}/${lei}/direct-children?${new URLSearchParams({'page[size]':'50'})}`,signal).catch(missing);return {rows:list(body?.data),total:Number(body?.meta?.pagination?.total)||list(body?.data).length};}}:{}),
  'OFAC sanctions list':()=>(options.sanctions||(()=>sanctionsList(fetchUrl)))(),
 },signal);
 const register=values['GLEIF register'] as {record:Json|null;candidates:Json[]}|undefined,sanctions=values['OFAC sanctions list'] as SanctionsList|undefined;
 if(!register&&!sanctions)throw nothingAnswered(failed,'Neither register answered. Try again.');
 const record=register?.record||null,entity=record?.attributes?.entity as Json|undefined,subject=entity?.legalName?.name||name||lei;
 const direct=(values as Json)['Direct parent'] as Json|undefined,ultimate=(values as Json)['Ultimate parent'] as Json|undefined,children=(values as Json).Subsidiaries as {rows:Json[];total:number}|undefined;
 const tree:CompanyNode[]=[];
 if(record){if(ultimate&&ultimate.id!==direct?.id)tree.push(node(ultimate,'ultimate parent'));if(direct)tree.push(node(direct,ultimate?.id===direct.id?'ultimate parent':'direct parent'));tree.push(node(record,'company'));for(const child of children?.rows||[])tree.push(node(child,'child'));}
 const related=tree.filter(item=>item.level!=='company'),[screened=[],...others]=sanctions?await screenNames(sanctions,[{name:subject},...related.map(item=>({name:item.name,minimum:.94,limit:2}))],signal):[];
 const owners=others.flatMap((matches,index)=>matches.map(match=>({...match,alias:`screened for ${related[index].name}`})));
 const matches=[...new Map([...screened,...owners].map(match=>[match.uid,match])).values()];
 const sections:ToolSection[]=[];
 if(entity){
  const other=list(entity.otherNames).map(item=>String(item.name||'')).filter(Boolean);
  sections.push({id:'company',title:'Register entry',facts:([['Legal name',entity.legalName?.name],['Also known as',other.slice(0,6).join(' · ')],['Legal entity identifier',record!.attributes.lei],['Register number',entity.registeredAs],['Registered at',entity.jurisdiction],['Legal form',entity.legalForm?.other],['Registered office',address(entity.legalAddress)],['Head office',address(entity.headquartersAddress)],['Created',isoDay(entity.creationDate)],['Status',entity.status&&sentence(String(entity.status))]] as Array<[string,string|undefined]>).filter(([,value])=>value).map(([label,value])=>({label,value:String(value),...(label==='Status'&&value!=='Active'?{warn:true}:{}),...(label==='Legal entity identifier'?{url:`https://search.gleif.org/#/record/${value}`}:{})}))});
 }else if(register?.candidates.length)sections.push({id:'candidates',title:'Registered companies with a name like this',note:'Choose one to see who owns it.'});
 else if(register&&!lei)sections.push({id:'candidates',title:'Registered companies',note:'No company with a legal entity identifier has a name like this. Most small companies do not have one.'});
 sections.push(sanctions?{id:'sanctions',title:'US sanctions list',...(matches.length?{table:{columns:['Listed name','Alike','Type','Listed for','Why shown'],rows:matches.map(match=>({cells:[match.name,`${Math.round(match.score*100)}%`,match.type,match.programs,match.alias?match.alias.startsWith('screened')?match.alias:`Also listed as ${match.alias}`:'Name'],url:match.url,warn:match.score>=.97}))},note:'Alike means spelled alike. Read the entry and compare addresses, dates and identifiers before you draw a conclusion.'}:{note:`No listed name is spelled like “${subject}”.`})}:{id:'sanctions',title:'US sanctions list',note:'The list could not be read just now, so nothing was screened.'});
 const entities:ToolEntity[]=tree.slice(0,40).map(item=>({key:`organization:lei:${item.lei}`,kind:'organization',label:item.name,detail:item.country,url:`https://search.gleif.org/#/record/${item.lei}`}));
 const links:ToolLink[]=[];
 if(record){const me=`organization:lei:${record.attributes.lei}`;
  if(direct)links.push({from:me,to:`organization:lei:${direct.id}`,relation:'subsidiary_of',text:`${subject} reported ${direct.attributes.entity?.legalName?.name} as its direct parent.`,source:'GLEIF'});
  if(ultimate&&ultimate.id!==direct?.id)links.push({from:me,to:`organization:lei:${ultimate.id}`,relation:'subsidiary_of',text:`${subject} reported ${ultimate.attributes.entity?.legalName?.name} as its ultimate parent.`,source:'GLEIF'});
  for(const child of (children?.rows||[]).slice(0,36))links.push({from:`organization:lei:${child.id}`,to:me,relation:'subsidiary_of',text:`${child.attributes.entity?.legalName?.name} reported ${subject} as its direct parent.`,source:'GLEIF'});}
 const parents=tree.filter(item=>item.level!=='company'&&item.level!=='child');
 return {tool:'company',subject:lei||name,title:subject,retrievedAt,
  summary:record?`${subject}${entity?.legalAddress?.country?` (${entity.legalAddress.country})`:''}: ${parents.length?`owned by ${parents.map(item=>item.name).join(', then ')}`:'no parent reported'}; ${children?`${children.total} direct ${children.total===1?'subsidiary':'subsidiaries'}`:'subsidiaries not read'}; ${matches.length?`${matches.length} similar name${matches.length===1?'':'s'} on the US sanctions list`:sanctions?'no similar name on the US sanctions list':'sanctions not screened'}.`
   :`${register?.candidates.length||0} registered compan${register?.candidates.length===1?'y':'ies'} named like “${subject}”; ${matches.length?`${matches.length} similar name${matches.length===1?'':'s'} on the US sanctions list`:sanctions?'no similar name on the US sanctions list':'sanctions not screened'}.`,
  sections,sources:[...(register?[{name:'GLEIF LEI register (CC0)',url:lei?`https://search.gleif.org/#/record/${lei}`:'https://search.gleif.org/',retrievedAt}]:[]),...(sanctions?[{name:'US Treasury OFAC SDN list',url:'https://sanctionssearch.ofac.treas.gov/',retrievedAt:sanctions.readAt}]:[])],failed,entities,links,
  extra:{candidates:(register?.candidates||[]).map(candidate).filter(item=>item.name),tree,childrenTotal:children?.total||0,sanctions:matches,listDate:sanctions?.readAt}};
}
