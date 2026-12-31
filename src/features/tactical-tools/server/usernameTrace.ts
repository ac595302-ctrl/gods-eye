import fs from 'node:fs/promises';
import path from 'node:path';
import {godsEyeDataPath} from '../../../server/dataDirectory';
import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {normalizeUsername,type ToolResult,type UsernameExtra,type UsernameHit} from '../contracts/investigate';
import {getText,nothingAnswered,plainReason,readBounded,TOOL_USER_AGENT,toolError,type ToolFetch} from './toolFetch';

/** Public profile pages for one handle, using the community WhatsMyName site list (CC BY-SA 4.0). A page existing means
 * the handle is taken there, not that one person holds them all. Sites that need a disguise, a sign-in or a form post are
 * left out: the app asks under its own name. */
const LIST_URL='https://raw.githubusercontent.com/WebBreacher/WhatsMyName/main/wmn-data.json',WEEK=7*86_400_000,CONCURRENCY=14,SITE_TIMEOUT=9_000;
export interface SiteRule{name:string;uri_check:string;uri_pretty?:string;e_code:number;e_string:string;m_code?:number;m_string?:string;cat:string;post_body?:string;headers?:unknown;protection?:string[];valid?:boolean;strip_bad_char?:string}
const ADULT='xx NSFW xx';
export function usableSites(sites:SiteRule[],categories?:string[]){
 return sites.filter(site=>site&&typeof site.uri_check==='string'&&/^https:\/\//.test(site.uri_check)&&site.uri_check.includes('{account}')&&!site.post_body&&!site.headers&&!(site.protection?.length)&&site.valid!==false&&site.cat!==ADULT&&typeof site.e_string==='string'&&site.e_string&&(!categories?.length||categories.includes(site.cat)));
}
export async function siteRules(signal:AbortSignal,fetchUrl:ToolFetch=safeExternalFetch,file=godsEyeDataPath('tools/whatsmyname.json')):Promise<SiteRule[]>{
 const saved=await fs.stat(file).catch(()=>null);
 const read=async()=>JSON.parse(await fs.readFile(file,'utf8')).sites as SiteRule[];
 if(saved&&Date.now()-saved.mtimeMs<WEEK)return read();
 try{
  const {text}=await getText(fetchUrl,LIST_URL,signal,{limit:4*1024*1024,timeoutMs:20_000}),sites=JSON.parse(text).sites as SiteRule[];
  if(!Array.isArray(sites)||sites.length<100)throw Error('The site list is incomplete.');
  await fs.mkdir(path.dirname(file),{recursive:true});
  await fs.writeFile(file+'.partial',text,{mode:0o600});await fs.rename(file+'.partial',file);
  return sites;
 }catch(error){signal.throwIfAborted();if(saved)return read();const reason=plainReason(error);throw nothingAnswered([{reason}],`The list of sites could not be read. ${reason}`);}
}
export async function checkSite(site:SiteRule,username:string,signal:AbortSignal,fetchUrl:ToolFetch=safeExternalFetch):Promise<UsernameHit>{
 const account=encodeURIComponent(site.strip_bad_char?username.split('').filter(char=>!site.strip_bad_char!.includes(char)).join(''):username),url=site.uri_check.replaceAll('{account}',account),shown=(site.uri_pretty||site.uri_check).replaceAll('{account}',account);
 try{
  const {response}=await fetchUrl(url,{headers:{Accept:'text/html,application/json;q=.9,*/*;q=.5','User-Agent':TOOL_USER_AGENT}},{timeoutMs:SITE_TIMEOUT,maxRedirects:3,signal});
  const body=await readBounded(response,400_000);
  const state=response.status===site.e_code&&body.includes(site.e_string)?'found':[401,403,429,503].includes(response.status)?'refused':response.status===site.m_code||(site.m_string&&body.includes(site.m_string))||response.status===404||response.status===410?'not found':'unclear';
  return {site:site.name,category:site.cat,url:shown,state};
 }catch{signal.throwIfAborted();return {site:site.name,category:site.cat,url:shown,state:'unclear'};}
}
export async function usernameTrace(input:string,options:{categories?:string[];signal:AbortSignal;fetchUrl?:ToolFetch;rules?:SiteRule[];onProgress?(checked:number,total:number,hit?:UsernameHit):void;now?:Date}):Promise<ToolResult<UsernameExtra>>{
 const username=normalizeUsername(input);
 if(!username)throw toolError('Enter a user name of 2 to 39 letters, digits, dots, dashes or underscores.');
 const all=usableSites(options.rules||await siteRules(options.signal,options.fetchUrl)),sites=usableSites(all,options.categories),retrievedAt=(options.now||new Date()).toISOString();
 if(!sites.length)throw toolError('Choose at least one kind of site.');
 const hits:UsernameHit[]=[];
 let next=0,checked=0;
 await Promise.all(Array.from({length:Math.min(CONCURRENCY,sites.length)},async()=>{
  while(next<sites.length){
   options.signal.throwIfAborted();
   const hit=await checkSite(sites[next++],username,options.signal,options.fetchUrl);
   hits.push(hit);checked++;
   options.onProgress?.(checked,sites.length,hit.state==='found'?hit:undefined);
  }
 }));
 // Without a connection every site is "unclear"; "0 pages found" would then be untrue.
 if(!hits.some(hit=>hit.state==='found'||hit.state==='not found'))throw toolError(`None of the ${hits.length} sites answered, so nothing is known about this name. Check the connection, then try again.`,503);
 const order={found:0,refused:1,unclear:2,'not found':3} as const;
 hits.sort((a,b)=>order[a.state]-order[b.state]||a.category.localeCompare(b.category)||a.site.localeCompare(b.site));
 const found=hits.filter(hit=>hit.state==='found'),counts=new Map<string,number>();
 for(const site of all)counts.set(site.cat,(counts.get(site.cat)||0)+1);
 const by=(state:string)=>hits.filter(hit=>hit.state===state).length;
 return {tool:'username',subject:username,title:`@${username}`,retrievedAt,
  summary:`${found.length} of ${hits.length} sites have a public page for “${username}”. The same name can belong to different people.`,
  sections:[{id:'totals',title:'What was checked',facts:[{label:'Pages found',value:String(found.length)},{label:'Not found',value:String(by('not found'))},{label:'Refused or unclear',value:String(by('refused')+by('unclear')),note:'The site blocked the request or answered in an unexpected way; it may or may not have the name.'}]},...(found.length?[{id:'found',title:'Public pages',table:{columns:['Site','Kind'],rows:found.map(hit=>({cells:[hit.site,hit.category],url:hit.url}))}}]:[])],
  sources:[{name:'WhatsMyName site list (CC BY-SA 4.0)',url:'https://github.com/WebBreacher/WhatsMyName',retrievedAt}],failed:[],
  entities:found.slice(0,60).map(hit=>({key:`account:${hit.site.toLowerCase()}:${username.toLowerCase()}`,kind:'account' as const,label:`${username} on ${hit.site}`,url:hit.url})),links:[],extra:{checked:hits.length,total:sites.length,hits,categories:[...counts].sort((a,b)=>b[1]-a[1])}};
}
