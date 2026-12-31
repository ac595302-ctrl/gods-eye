import {countryName} from '../runtime/countryName';
import {Resolver} from 'node:dns/promises';
import {isPublicExternalAddress,safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {normalizeDomain,type ToolEntity,type ToolLink,type ToolResult,type ToolSection} from '../contracts/investigate';
import {gather,getJson,getText,nothingAnswered,plainReason,toolError,type ToolFetch} from './toolFetch';

type Json=Record<string,any>;
const list=(value:unknown):any[]=>Array.isArray(value)?value:[];
const PORTS:Record<number,string>={21:'FTP',22:'SSH',23:'Telnet',25:'Mail (SMTP)',53:'DNS',80:'Web',110:'POP3',143:'IMAP',161:'SNMP',389:'LDAP',443:'Secure web',445:'Windows file sharing',465:'Mail (SMTPS)',587:'Mail submission',993:'IMAPS',995:'POP3S',1433:'SQL Server',1521:'Oracle database',1883:'MQTT',2083:'cPanel',2087:'WHM',3306:'MySQL',3389:'Remote desktop',5060:'SIP telephony',5432:'PostgreSQL',5601:'Kibana',5900:'VNC screen sharing',6379:'Redis',7547:'Router management',8080:'Web (alternate)',8443:'Secure web (alternate)',9200:'Elasticsearch',11211:'Memcached',27017:'MongoDB'};
const OPEN_BY_MISTAKE=new Set([21,23,161,389,445,1433,1521,3306,3389,5432,5601,5900,6379,7547,9200,11211,27017]);
export function readNetwork(body:Json){
 const label=(entity:Json|undefined)=>{const value=list(entity?.vcardArray?.[1]).find(item=>item[0]==='fn')?.[3];return typeof value==='string'?value:'';};
 // The registrant is who holds the range; a technical or abuse contact is not.
 const holder=label(list(body.entities).find(entity=>list(entity.roles).includes('registrant')))||list(body.remarks).filter(item=>/description/i.test(String(item.title||''))).map(item=>list(item.description).map(String).join(', ')).find(Boolean)||'';
 const abuse=list(body.entities).flatMap(entity=>[entity,...list(entity.entities)]).find(entity=>list(entity.roles).includes('abuse')),mail=list(abuse?.vcardArray?.[1]).find(item=>item[0]==='email')?.[3];
 return {name:String(body.name||''),handle:String(body.handle||''),range:[body.startAddress,body.endAddress].filter(Boolean).join(' to '),country:countryName(String(body.country||'')),holder:holder.slice(0,160),abuse:typeof mail==='string'?mail:'',type:String(body.type||'')};
}
/** What is already known about a public host. Nothing is scanned: the ports come from an existing public index. */
export async function hostExposure(input:string,options:{signal:AbortSignal;fetchUrl?:ToolFetch;resolve?:(name:string)=>Promise<string[]>;reverse?:(ip:string)=>Promise<string[]>;now?:Date}):Promise<ToolResult<{ip:string;ports:number[];vulns:string[]}>>{
 const text=input.trim(),{signal}=options,fetchUrl=options.fetchUrl||safeExternalFetch,retrievedAt=(options.now||new Date()).toISOString(),resolver=new Resolver({timeout:4000,tries:2});
 let ip=text,domain='';
 if(!isPublicExternalAddress(text)){
  const name=normalizeDomain(text);
  if(!name)throw toolError(/^[\d.:a-f]+$/i.test(text)?'That is a private or reserved address, or not a valid one. Enter a public one.':'Enter a public IP address or a domain.');
  domain=name;
  const found=await (options.resolve||(async value=>resolver.resolve4(value)))(name).catch(error=>{if(['ENOTFOUND','ENODATA'].includes(error?.code))return [] as string[];throw nothingAnswered([{reason:plainReason(error)}],`The address of ${name} could not be looked up. ${plainReason(error)}`);});
  ip=found.find(isPublicExternalAddress)||'';
  if(!ip)throw toolError(`${name} has no public server address. Check the spelling.`,404);
 }
 const {values,failed}=await gather({
  'Shodan InternetDB':async()=>{const answer=await getText(fetchUrl,`https://internetdb.shodan.io/${encodeURIComponent(ip)}`,signal,{accept:'application/json',allowStatus:[404]});return answer.status===404?null:JSON.parse(answer.text) as Json;},
  'Network (RDAP)':async()=>readNetwork(await getJson(fetchUrl,`https://rdap.org/ip/${encodeURIComponent(ip)}`,signal)),
  'Reverse DNS':async()=>(options.reverse||(value=>resolver.reverse(value)))(ip).catch(error=>{if(['ENOTFOUND','ENODATA'].includes(error.code))return [] as string[];throw error;}),
 },signal);
 if(failed.length===3)throw nothingAnswered(failed,'No public source answered for this address. Try again.');
 const index=values['Shodan InternetDB'] as Json|null|undefined,network=values['Network (RDAP)'] as ReturnType<typeof readNetwork>|undefined,reverse=values['Reverse DNS'] as string[]|undefined;
 const ports=list(index?.ports).filter(Number.isInteger).sort((a,b)=>a-b) as number[],vulns=list(index?.vulns).map(String).filter(value=>/^CVE-\d{4}-\d{4,7}$/.test(value)).sort().reverse(),names=[...new Set([...(reverse||[]),...list(index?.hostnames).map(String)])].slice(0,40);
 const sections:ToolSection[]=[];
 if(network)sections.push({id:'network',title:'Network',facts:([['Held by',network.holder],['Network name',[network.name,network.handle].filter(Boolean).join(' · ')],['Range',network.range],['Country on file',network.country],['Report abuse to',network.abuse]] as const).filter(([,value])=>value).map(([label,value])=>({label,value,...(label==='Country on file'?{note:'Where the range is registered, not where the machine is.'}:{})}))});
 if(index===null)sections.push({id:'ports',title:'Open services',note:'The public index has no record of open services on this address.'});
 else if(index)sections.push({id:'ports',title:'Open services',table:{columns:['Port','Usual service'],rows:ports.map(port=>({cells:[String(port),PORTS[port]||'Not a standard service'],warn:OPEN_BY_MISTAKE.has(port)}))},tags:list(index.tags).map(String).slice(0,8),note:ports.some(port=>OPEN_BY_MISTAKE.has(port))?'Marked services are rarely meant to be reachable from the internet.':undefined});
 if(vulns.length)sections.push({id:'vulns',title:'Possible weaknesses',table:{columns:['Reference'],rows:vulns.slice(0,60).map(id=>({cells:[id],url:`https://nvd.nist.gov/vuln/detail/${id}`,warn:true,look:{tool:'flaw' as const,subject:id}})),...(vulns.length>60?{more:vulns.length-60}:{})},note:'Guessed by the index from software versions. A patched system can still be listed.'});
 if(list(index?.cpes).length)sections.push({id:'software',title:'Software seen',tags:list(index!.cpes).map(String).map(value=>value.replace(/^cpe:\/[aoh]:/,'').split(':').filter((part,at,parts)=>part!==parts[at-1]).join(' ')).slice(0,24)});
 if(names.length)sections.push({id:'names',title:'Names',table:{columns:['Host name'],rows:names.map(name=>({cells:[name]}))}});
 const entities:ToolEntity[]=[{key:`ip-address:${ip}`,kind:'ip-address',label:ip,detail:network?.holder}],links:ToolLink[]=[];
 for(const name of [domain,...names].filter(Boolean).slice(0,10)){const key=`domain:${name.toLowerCase()}`;if(entities.some(item=>item.key===key))continue;entities.push({key,kind:'domain',label:name.toLowerCase()});links.push({from:key,to:`ip-address:${ip}`,relation:'linked_to',text:`${name} is recorded for ${ip}.`,source:name===domain||reverse?.includes(name)?'DNS':'Shodan InternetDB'});}
 const sources=[['Shodan InternetDB',`https://www.shodan.io/host/${ip}`],['Network (RDAP)',`https://rdap.org/ip/${ip}`]].filter(([name])=>(values as Json)[name]!==undefined).map(([name,url])=>({name,url,retrievedAt}));
 return {tool:'host',subject:domain||ip,title:domain?`${domain} (${ip})`:ip,summary:`${ip}${network?.holder?`, held by ${network.holder}`:''}: ${index===null?'no open services in the public index':index?`${ports.length} open service${ports.length===1?'':'s'}${vulns.length?`, ${vulns.length} possible weakness${vulns.length===1?'':'es'}`:''}`:'open services not read'}.`,retrievedAt,sections,sources,failed,entities,links,extra:{ip,ports,vulns}};
}
