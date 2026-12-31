import fs from 'node:fs/promises';
import path from 'node:path';
import {godsEyeDataPath} from '../../../server/dataDirectory';
import {safeExternalFetch} from '../../../platform/network/server/safeExternalFetch';
import {keyScore,nameKey,type SanctionMatch} from '../contracts/investigate';
import {getText,type ToolFetch} from './toolFetch';

/** The US Treasury's Specially Designated Nationals list (public domain), kept for a day. Matching is by spelling only:
 * a result is a reason to read the entry, never a finding about a person or company. */
const BASE='https://sanctionslistservice.ofac.treas.gov/api/publicationpreview/exports/',DAY=86_400_000;
/** The parsed list (about 15 MB) is let go this long after its last use; the file on disk is read again when needed. */
const HOLD=3*60_000;
/** A turn of the event loop. The list is parsed and compared in short slices, so the server answers others meanwhile
 * (21 Dec 2026: the parse held it 200 to 470 ms, and a company with subsidiaries over a second). */
const turn=()=>new Promise<void>(resolve=>setImmediate(resolve)),SLICE_MS=12;
export interface SanctionEntry{uid:string;name:string;type:string;programs:string;remarks:string;aliases:string[];key:string;aliasKeys:string[]}
export interface SanctionsList{entries:SanctionEntry[];wallets:Map<string,SanctionEntry>;readAt:string}
/** Minimal CSV: the list uses quoted fields and "-0-" for an empty one. */
export const csvRows=(text:string):string[][]=>[...eachCsvRow(text)];
function* eachCsvRow(text:string):Generator<string[]>{
 let row:string[]=[],field='',quoted=false;
 for(let index=0;index<text.length;index++){
  const char=text[index];
  if(quoted){if(char==='"'){if(text[index+1]==='"'){field+='"';index++;}else quoted=false;}else field+=char;}
  else if(char==='"')quoted=true;
  else if(char===','){row.push(field);field='';}
  else if(char==='\n'){row.push(field.replace(/\r$/,''));yield row;row=[];field='';}
  else field+=char;
 }
 if(field||row.length){row.push(field);yield row;}
}
const clean=(value:string|undefined)=>{const text=(value||'').trim();return text==='-0-'?'':text;};
export async function buildSanctions(sdn:string,alt:string,readAt:string):Promise<SanctionsList>{
 const aliases=new Map<string,string[]>(),entries:SanctionEntry[]=[],wallets=new Map<string,SanctionEntry>();
 let since=performance.now();
 const slice=async()=>{if(performance.now()-since>SLICE_MS){await turn();since=performance.now();}};
 for(const row of eachCsvRow(alt)){
  const uid=(row[0]||'').trim(),name=clean(row[3]);
  if(row.length>=4&&name){const own=aliases.get(uid);if(own)own.push(name);else aliases.set(uid,[name]);}
  await slice();
 }
 for(const row of eachCsvRow(sdn)){
  const uid=(row[0]||'').trim(),name=clean(row[1]);
  if(!/^\d+$/.test(uid)||!name)continue;
  const own=aliases.get(uid)||[],entry:SanctionEntry={uid,name,type:clean(row[2])||'entity',programs:clean(row[3]).replace(/\]\s*\[/g,', '),remarks:clean(row[11]),aliases:own,key:nameKey(name),aliasKeys:own.map(nameKey)};
  entries.push(entry);
  for(const match of entry.remarks.matchAll(/Digital Currency Address - [A-Z0-9]{2,6} ([A-Za-z0-9]{20,100})/g))wallets.set(match[1].toLowerCase(),entry);
  await slice();
 }
 return {entries,wallets,readAt};
}
let loaded:{at:number;list:Promise<SanctionsList>}|null=null,release:ReturnType<typeof setTimeout>|undefined;
const hold=()=>{clearTimeout(release);release=setTimeout(()=>{loaded=null;},HOLD);release.unref?.();};
export function sanctionsList(fetchUrl:ToolFetch=safeExternalFetch,folder=godsEyeDataPath('tools')):Promise<SanctionsList>{
 hold();
 if(loaded&&Date.now()-loaded.at<DAY)return loaded.list;
 const read=async(name:string)=>{
  const file=path.join(folder,`ofac-${name}`),saved=await fs.stat(file).catch(()=>null);
  if(saved&&Date.now()-saved.mtimeMs<DAY)return {text:await fs.readFile(file,'utf8'),at:saved.mtime};
  try{
   const {text}=await getText(fetchUrl,BASE+name,AbortSignal.timeout(60_000),{limit:24*1024*1024,timeoutMs:55_000});
   if(text.length<50_000)throw Error('The sanctions list is incomplete.');
   await fs.mkdir(folder,{recursive:true});await fs.writeFile(file+'.partial',text,{mode:0o600});await fs.rename(file+'.partial',file);
   return {text,at:new Date()};
  }catch(error){if(saved)return {text:await fs.readFile(file,'utf8'),at:saved.mtime};throw error;}
 };
 const list=Promise.all([read('sdn.csv'),read('alt.csv')]).then(([sdn,alt])=>buildSanctions(sdn.text,alt.text,sdn.at.toISOString()));
 loaded={at:Date.now(),list};
 list.catch(()=>{if(loaded?.list===list)loaded=null;});
 return list;
}
export function sanctionMatch(entry:SanctionEntry,score:number,alias?:string):SanctionMatch{return {name:entry.name,uid:entry.uid,type:entry.type,programs:entry.programs,score,...(alias?{alias}:{}),remarks:entry.remarks.slice(0,400),url:`https://sanctionssearch.ofac.treas.gov/Details.aspx?id=${entry.uid}`};}
/** Entries whose name or alias is spelled alike, best first. */
export function screenName(list:SanctionsList,name:string,minimum=.86,limit=12):SanctionMatch[]{
 const found:SanctionMatch[]=[],key=nameKey(name),starts=nameStarts(key);
 if(key.length>=3)for(const entry of list.entries){const match=alike(entry,key,starts,minimum);if(match)found.push(match);}
 return best(found,limit);
}
/** The same for several names in one pass over the list, in slices: a company with many subsidiaries asks once. */
export async function screenNames(list:SanctionsList,names:Array<{name:string;minimum?:number;limit?:number}>,signal?:AbortSignal):Promise<SanctionMatch[][]>{
 const wanted=names.map(item=>{const key=nameKey(item.name);return {key,starts:nameStarts(key),minimum:item.minimum??.86,limit:item.limit??12,found:[] as SanctionMatch[]};});
 let since=performance.now();
 for(const entry of list.entries){
  for(const item of wanted){if(item.key.length<3)continue;const match=alike(entry,item.key,item.starts,item.minimum);if(match)item.found.push(match);}
  if(performance.now()-since>SLICE_MS){await turn();signal?.throwIfAborted();since=performance.now();}
 }
 return wanted.map(item=>best(item.found,item.limit));
}
const best=(found:SanctionMatch[],limit:number)=>found.sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name)).slice(0,limit);
const nameStarts=(key:string)=>[...new Set(key.split(' ').map(word=>word.slice(0,3)))];
function alike(entry:SanctionEntry,key:string,starts:string[],minimum:number):SanctionMatch|null{
 let best=0,via:string|undefined;
 for(let index=-1;index<entry.aliasKeys.length;index++){
  const value=index<0?entry.key:entry.aliasKeys[index];
  // The first letters of a word somewhere in the name spare the full comparison for almost every entry.
  if(!value||!starts.some(start=>value.includes(start)))continue;
  const score=keyScore(key,value);
  if(score>best){best=score;via=index<0?undefined:entry.aliases[index];}
 }
 return best>=minimum?sanctionMatch(entry,best,via):null;
}
