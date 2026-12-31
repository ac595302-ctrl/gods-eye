import {useAppStore} from '../../../store/useAppStore';
import {answerLine} from '../../tactical-tools/ui/investigate/answer';
import {detectLookup,TAIL,type QuickLookupTool} from '../../tactical-tools/ui/investigate/detectLookup';
import {lookUp,saveRun,useInvestigations,type ToolRun} from '../../tactical-tools/ui/investigate/session';
import {LENS_SAVED_FOLLOW_UPS,type LensFollowUp,type LensPicture,type LensReading,type LensTextLine} from '../contracts/lens';
import {getLens,setLens} from './lensSession';

/** The look-ups of Tactical Tools, started from what a picture holds (owner, 23 Dec 2026: "embed it into Lens"): the
 * websites, names, addresses and codes that can be read in it, and the address that it came from. The look-up runs in
 * Tactical Tools' own session, so its result is the same in both; Lens keeps the answer with the finding. Nothing is
 * looked up before a press. */
export type LeadTool=Exclude<QuickLookupTool,'directory'>;
export interface LensLead{tool:LeadTool;subject:string;from:string;options?:Record<string,string>}
export const LEAD_WORDS:Record<LeadTool,string>={domain:'See who runs it',host:'See who holds it',history:'Find older copies',username:'Find profiles',company:'Check the registers',wallet:'See its payments',spending:'See government money',nonprofit:'Read its tax returns',aircraft:'See what it is',flaw:'See how serious it is'};
/** Endings that a misread word seldom has. */
const SITE=/^(?:https?:\/\/)?(?:[a-z0-9-]{2,}\.)+(?:com|org|net|gov|edu|info|news|int|mil|io|co|app|tv|[a-z]{2})(?:\/\S*)?$/i,MAIL=/^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/,HANDLE=/^@[\w.]{3,30}$/,NUMBERS=/^(?:\d{1,3}\.){3}\d{1,3}$/;
const read=(value:string,from:string):LensLead[]=>{
 const guess=detectLookup(value);
 return guess&&guess.tool!=='mail'&&guess.tool!=='shadow'&&guess.tool!=='directory'?[{tool:guess.tool,subject:guess.subject,from,...(guess.options?{options:guess.options as Record<string,string>}:{})}]:[];
};
const once=(leads:LensLead[])=>leads.filter((lead,index)=>leads.findIndex(other=>other.tool===lead.tool&&other.subject.toLowerCase()===lead.subject.toLowerCase())===index).slice(0,8);
export function pictureLeads(picture:Pick<LensPicture,'codes'>,text:LensTextLine[]|null,reading:LensReading|null):LensLead[]{
 const words=(text||[]).filter(line=>line.confidence>=.3).flatMap(line=>line.text.split(/[\s,;()[\]|]+/)).map(word=>word.replace(/^[^\w@]+|[^\w/]+$/g,'')).filter(word=>MAIL.test(word)||HANDLE.test(word)||NUMBERS.test(word)||TAIL.test(word)&&/[-\d]/.test(word)||SITE.test(word)&&word.length>5);
 return once([...picture.codes.filter(code=>!/\s/.test(code.value)&&/[.:]/.test(code.value)).flatMap(code=>read(code.value,'A code in the picture')),...words.flatMap(word=>read(word,'Written in the picture')),
  ...(reading?.subjects||[]).filter(item=>item.kind==='logo').flatMap((item):LensLead[]=>[{tool:'company',subject:item.label.replace(/\s+logo$/i,''),from:'A mark that the model read'}])]);
}
export function fileLeads(picture:Pick<LensPicture,'sourceUrl'|'file'>):LensLead[]{
 const from='Where the picture was opened from',site=(url:string)=>{try{return new URL(url).hostname;}catch{return '';}};
 const own=picture.sourceUrl&&site(picture.sourceUrl)?[{tool:'history' as const,subject:picture.sourceUrl,from},...read(site(picture.sourceUrl),from)]:[];
 return once([...own,...(picture.file?.fields||[]).flatMap(field=>[...field.value.matchAll(/https?:\/\/[^\s"'<>]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)].slice(0,2).map(item=>({name:field.name,value:item[0]}))).filter(item=>!/(?:adobe|w3|iptc|purl|xmp|microsoft)\.(?:com|org)/i.test(item.value)).flatMap(item=>read(item.value.startsWith('http')?site(item.value):item.value,`In the file, under “${item.name}”`))]);
}
/** What was asked from the open picture; a look-up made elsewhere on the same subject does not join its finding. */
let asked:{imageId:string;keys:Map<string,boolean>}={imageId:'',keys:new Map()};
const keyOf=(lead:{tool:string;subject:string})=>`${lead.tool}:${lead.subject.toLowerCase()}`;
export function startLead(lead:LensLead){
 const imageId=getLens().picture?.imageId;if(!imageId||getLens().picture?.localOnly)return;
 if(asked.imageId!==imageId)asked={imageId,keys:new Map()};
 const key=keyOf(lead);
 asked.keys.delete(key);
 asked.keys.set(key,true);
 if(asked.keys.size>LENS_SAVED_FOLLOW_UPS)asked.keys.delete(asked.keys.keys().next().value!);
 lookUp(lead.tool,lead.subject,lead.options||{},'lens');
}
const runOf=(runs:ToolRun[],lead:{tool:string;subject:string})=>runs.find(run=>!run.fromMemory&&keyOf(run)===keyOf(lead));
export const useLeadRuns=()=>useInvestigations(state=>state.runs);
export const leadRun=(runs:ToolRun[],lead:{tool:string;subject:string})=>asked.imageId===getLens().picture?.imageId&&asked.keys.has(keyOf(lead))?runOf(runs,lead):undefined;
const shareable=(tool:string)=>Object.hasOwn(LEAD_WORDS,tool)&&tool!=='username';
export const LOOKUP_REFUSAL='Lens could not share a lookup. Leave it out to save the picture. Your edits are still here.';
/** Results stay readable in Tools. Only new public answers requested in Lens
 * join the draft. A Tools save is never a grant for the open picture. */
export function keepAnswers(runs:ToolRun[]){
 if(getLens().picture?.localOnly)return;
 const added=runs.filter(run=>run.state==='done'&&run.result&&run.askedIn==='lens'&&!run.saved&&shareable(run.tool)&&
  run.result.tool===run.tool&&run.subject===run.result.subject&&run.subject.length<=400&&run.result.title.length<=400&&
  asked.keys.get(keyOf(run))&&leadRun(runs,run)===run&&
  !getLens().followUps.some(item=>keyOf(item)===keyOf(run)&&item.at===run.result!.retrievedAt));
 if(added.length)setLens(current=>({followUps:[...added.map(run=>({tool:run.tool,subject:run.subject,title:run.result!.title,answer:answerLine(run.result!).slice(0,1800),at:run.result!.retrievedAt})),...current.followUps.filter(item=>!added.some(run=>keyOf(run)===keyOf(item)))].slice(0,LENS_SAVED_FOLLOW_UPS)}));
}
/** Drop only unlinked answers. Keep the Tools view and suppress automatic
 * reattachment when a different result arrives or the panel remounts. */
export function excludeLookups(only?:LensFollowUp){
 const {saving,followUps,saveNote}=getLens();
 if(saving)return;
 const keep=followUps.filter(item=>{
  if(item.recordId||only&&item!==only)return true;
  if(asked.keys.has(keyOf(item)))asked.keys.set(keyOf(item),false);
  return false;
 });
 if(keep.length!==followUps.length)setLens({followUps:keep,...(saveNote===LOOKUP_REFUSAL?{saveNote:''}:{})});
}
/** Before the finding is saved: each full result becomes its own record, and the finding names it. */
export async function saveFollowUps(runs:ToolRun[],signal:AbortSignal){
 const imageId=getLens().picture?.imageId;
 if(!imageId)return;
 for(const item of getLens().followUps){
  signal.throwIfAborted();
  if(getLens().picture?.imageId!==imageId)return;
  if(item.recordId)continue;
  const run=leadRun(runs,item);
  // A separate Tools save may have completed after this answer was added.
  if(!shareable(item.tool)||run?.saved){
   setLens(current=>({followUps:current.followUps.filter(other=>other!==item)}));
   continue;
  }
  if(!run?.result||run.askedIn!=='lens'||run.result.tool!==item.tool||run.result.subject!==item.subject||run.result.retrievedAt!==item.at)throw Error(LOOKUP_REFUSAL);
  const recordId=await saveRun(run,{imageId,signal});
  signal.throwIfAborted();
  if(!recordId)throw Error(LOOKUP_REFUSAL);
  if(getLens().picture?.imageId!==imageId)return;
  setLens(current=>({followUps:current.followUps.map(other=>other===item?{...other,recordId}:other)}));
 }
}
export const openInTools=(tool:string)=>useAppStore.getState().openWindow('tools','Tactical Tools',{toolsPane:tool,at:Date.now()},{width:1180,height:780});
