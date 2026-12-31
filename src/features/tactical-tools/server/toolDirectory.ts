import fs from 'node:fs/promises';
import path from 'node:path';
import {godsEyeDataPath} from '../../../server/dataDirectory';
import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {getText,nothingAnswered,plainReason,type ToolFetch} from './toolFetch';

/** The OSINT Framework's public directory of outside tools (MIT licence), kept for a week. It is a list of links: each
 * opens in the browser, and nothing here runs inside the app. */
const URL_='https://raw.githubusercontent.com/lockfale/OSINT-Framework/master/public/arf.json',WEEK=7*86_400_000;
export interface DirectoryTool{name:string;url:string;path:string[];description:string;bestFor:string;input:string;output:string;pricing:string;status:string;opsec:string;opsecNote:string;account:boolean;local:boolean}
const text=(value:unknown,max=400)=>typeof value==='string'?value.replace(/\s+/g,' ').trim().slice(0,max):'';
export function readDirectory(root:any):DirectoryTool[]{
 const out:DirectoryTool[]=[];
 const walk=(node:any,trail:string[],depth:number)=>{
  if(!node||typeof node!=='object'||depth>8||out.length>=4000)return;
  if(node.type==='url'&&typeof node.url==='string'&&/^https?:\/\//.test(node.url)&&text(node.name))out.push({name:text(node.name,120),url:node.url.slice(0,1000),path:trail,description:text(node.description),bestFor:text(node.bestFor),input:text(node.input,160),output:text(node.output,200),pricing:text(node.pricing,30),status:text(node.status,30),opsec:text(node.opsec,30),opsecNote:text(node.opsecNote,300),account:node.registration===true,local:node.localInstall===true});
  for(const child of Array.isArray(node.children)?node.children:[])walk(child,node.name===root.name?trail:[...trail,text(node.name,80)],depth+1);
 };
 walk(root,[],0);
 const seen=new Set<string>();
 return out.filter(tool=>{const key=tool.url.replace(/\/$/,'')+tool.path[0];if(seen.has(key))return false;seen.add(key);return true;});
}
/** The parsed list is let go this long after its last use; the file on disk is read again when needed. */
const HOLD=3*60_000;
let held:{at:number;tools:Promise<DirectoryTool[]>}|null=null,release:ReturnType<typeof setTimeout>|undefined;
export function toolDirectory(fetchUrl:ToolFetch=safeExternalFetch,file=godsEyeDataPath('tools/osint-framework.json')):Promise<DirectoryTool[]>{
 clearTimeout(release);release=setTimeout(()=>{held=null;},HOLD);release.unref?.();
 if(held&&Date.now()-held.at<WEEK)return held.tools;
 const tools=(async()=>{
  const saved=await fs.stat(file).catch(()=>null),read=async()=>readDirectory(JSON.parse(await fs.readFile(file,'utf8')));
  if(saved&&Date.now()-saved.mtimeMs<WEEK)return read();
  try{
   const {text:body}=await getText(fetchUrl,URL_,AbortSignal.timeout(30_000),{limit:6*1024*1024,timeoutMs:25_000}),parsed=readDirectory(JSON.parse(body));
   if(parsed.length<200)throw Error('The directory is incomplete.');
   await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file+'.partial',body,{mode:0o600});await fs.rename(file+'.partial',file);
   return parsed;
  }catch(error){if(saved)return read();const reason=plainReason(error);throw nothingAnswered([{reason}],`The directory could not be read. ${reason}`);}
 })();
 held={at:Date.now(),tools};
 tools.catch(()=>{if(held?.tools===tools)held=null;});
 return tools;
}
/** The tools that fit, best first. `all` and the count of each kind are for the same words and limits in every kind, so a
 * number says how many tools stand behind it. */
export function searchDirectory(tools:DirectoryTool[],query:{q?:string;category?:string;free?:boolean;passive?:boolean},limit=60){
 const words=(query.q||'').toLowerCase().split(/\s+/).filter(Boolean);
 const kind=(tool:DirectoryTool)=>tool.path[0]||'Other',counts=new Map(tools.map(tool=>[kind(tool),0]));
 const fitting=tools.filter(tool=>(!query.free||/^free$/i.test(tool.pricing))&&(!query.passive||tool.opsec==='passive')).map(tool=>{
  const name=tool.name.toLowerCase(),rest=`${tool.path.join(' ')} ${tool.description} ${tool.bestFor} ${tool.input} ${tool.output}`.toLowerCase();
  let score=0;
  for(const word of words){if(name.includes(word))score+=6;else if(rest.includes(word))score+=1;else return null;}
  return {tool,score:score+(tool.status==='live'?.5:0)};
 }).filter((item):item is {tool:DirectoryTool;score:number}=>Boolean(item)).sort((a,b)=>b.score-a.score||a.tool.name.localeCompare(b.tool.name));
 for(const {tool} of fitting)counts.set(kind(tool),counts.get(kind(tool))!+1);
 const matches=query.category?fitting.filter(item=>kind(item.tool)===query.category):fitting;
 return {total:matches.length,all:fitting.length,categories:[...counts].filter(([name,count])=>count>0||name===query.category),tools:matches.slice(0,limit).map(item=>item.tool)};
}
