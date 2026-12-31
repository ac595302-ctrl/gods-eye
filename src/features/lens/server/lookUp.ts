import fs from 'node:fs/promises';
import type {ResearchAttachmentContent,ResearchEngine} from '../../../shared/externalResearch';
import {extractJsonObject,validateSelection} from '../../predictions/server/askAiPredictionModel';
import {readPublisherSource} from '../../ask-ai/server/research/feedSources';
import {boxArea,isWhole,lensReadingSchema,lensWebAnswerSchema,snapBox,WHOLE_PICTURE,type LensBox,type LensMatch,type LensPicture,type LensReading,type LensTextLine} from '../contracts/lens';
import type {LensPictures} from './lensPictures';

/** The model part of Lens, started only by the operator. Two isolated turns on the shared Codex engine: the first reads
 * the picture (no web, no tools); the second, if the operator left web search on, looks for pages about it. The host
 * keeps every write; the model only returns JSON, and every page it names is checked again here. */
const READING=`Read the picture. The first image is the whole picture; a second image, if any, is the region the operator chose, and it is the main subject.
Return only one JSON object: {"summary":"one or two plain sentences on what the picture shows","subjects":[{"box":[x,y,width,height],"label":"the most specific name the visible evidence supports","kind":"landmark|building|street|landscape|product|vehicle|aircraft|ship|weapon|animal|plant|artwork|logo|flag|document|map|screen|text|food|clothing|person|event|other","certainty":"sure|likely|possible","why":"the visible evidence, briefly","alternatives":["other possible names"],"queries":["short search phrases that would find this exact thing"]}],"text":[{"text":"words printed in the picture","language":"language","meaning":"English meaning if it is not English"}],"place":{"candidates":[{"name":"place, most specific first","lat":0,"lng":0,"radiusKm":1,"certainty":"sure|likely|possible","evidence":["one visible clue each"]}],"cues":["what would confirm or rule out a place"]},"when":{"estimate":"period or date","evidence":"visible reason"},"caution":"what the picture cannot show"}.
Boxes are fractions of the whole picture from its top-left corner. Give one to six subjects, the main one first, each with a box that contains all of it and little else. Say "sure" only when a distinctive feature or printed text settles it. Use a general name with "possible" rather than a wrong specific one.
Place: work like a careful geolocator. Use scripts and languages, road markings and signs, plates, poles, plugs, architecture, shopfronts, vegetation, soil, sun direction, vehicles and driving side. Give up to four candidates with honest radii, in order of likelihood; set place to null when nothing outdoors or place-bound is visible. Do not use file metadata for the place.
Set "when" to null when nothing dates the picture.`;
const WEB=(today:string)=>`Find public pages that show or explain what is in this picture. Today is ${today}. Use several focused searches and open the useful results. Prefer, in order: pages with this same picture, pages about exactly this subject, then close matches that help decide between alternatives. Check the place and date against what is visible.
Return only one JSON object: {"answer":"what the searches established and what stays open, in a few sentences; every sentence that states a fact from a page ends with that page's URL in brackets","matches":[{"title":"page title","url":"the exact URL you opened or saw in results","why":"what on the page matches the picture","relation":"same picture|same subject|similar|background","date":"page date if shown","subject":0}]}.
"subject" is the index of the subject in the reading, or null. Give at most twelve matches. Never list a URL you did not see. An empty list is a valid answer.`;

export type LensLookUpEvent=
 |{type:'stage';stage:'reading'|'searching'|'comparing';detail?:string}
 |{type:'reading';reading:LensReading;model:string}
 |{type:'search';query:string}
 |{type:'web';answer:string;matches:LensMatch[]}
 |{type:'problem';message:string};
export interface LensLookUpInput{imageId:string;box:LensBox;model:string;effort?:string;web:boolean;note:string}

const measured=(picture:LensPicture,text:LensTextLine[])=>({
 size:[picture.width,picture.height],
 subjectsMeasuredOnThisMac:picture.subjects.map(item=>item.box),
 generalLabels:picture.labels.map(item=>item.label),
 printedText:text.slice(0,60).map(line=>line.text.slice(0,160)),
 codes:picture.codes.map(item=>item.value.slice(0,200)),
 peopleInView:picture.people,
 takenAccordingToFile:picture.metadata.taken||null,
});

export function readingFrom(answer:string,picture:LensPicture,box:LensBox):LensReading{
 let reading:LensReading;
 try{reading=lensReadingSchema.parse(JSON.parse(extractJsonObject(answer)));}
 catch{throw Object.assign(Error('The model did not return a usable reading. Nothing was changed; try again.'),{statusCode:422});}
 if(!reading.subjects.length&&!reading.summary)throw Object.assign(Error('The model returned an empty reading. Try again, or draw a region first.'),{statusCode:422});
 return {...reading,subjects:reading.subjects.map((subject,index)=>({...subject,box:index===0&&!isWhole(box)?box:boxArea(subject.box)>.8?WHOLE_PICTURE:snapBox(subject.box,picture.subjects),queries:subject.queries.length?subject.queries:[subject.label]}))};
}

/** Public web pages only; an address that was not a complete public link is dropped. */
export function publicPage(raw:string){
 try{
  const url=new URL(raw),host=url.hostname.toLowerCase();
  if(!/^https?:$/.test(url.protocol)||url.username||url.password||!host.includes('.')||/^(localhost|.*\.local|.*\.localhost|\d{1,3}(\.\d{1,3}){3}|\[.*\])$/.test(host))return null;
  url.hash='';
  return url;
 }catch{return null;}
}
export function webMatches(answer:string){
 let parsed;
 try{parsed=lensWebAnswerSchema.parse(JSON.parse(extractJsonObject(answer)));}catch{return null;}
 const seen=new Set<string>();
 const matches:LensMatch[]=parsed.matches.flatMap((item,index)=>{
  const url=publicPage(item.url);
  if(!url||seen.has(url.href))return [];
  seen.add(url.href);
  return [{id:`ai:${index}:${url.href}`,source:'ai-search' as const,title:item.title,url:url.href,detail:item.why||url.hostname.replace(/^www\./,''),relation:item.relation,...(item.date?{date:item.date}:{})}];
 });
 return {answer:parsed.answer,matches};
}

async function attachment(pictures:LensPictures,imageId:string,box:LensBox,edge:number,name:string):Promise<ResearchAttachmentContent>{
 const region=await pictures.region(imageId,box,{edge,pad:0.06,pixelsOnly:pictures.get(imageId).picture.localOnly});
 try{
  let data=await fs.readFile(region.file),mime=region.type;
  if(data.length>6*1024*1024||mime==='image/gif')throw Object.assign(Error('This picture is too large to send. Draw a smaller region.'),{statusCode:413});
  return {id:`${imageId}:${name}`,name,size:data.length,mime,kind:'image',data:new Uint8Array(data)} as ResearchAttachmentContent;
 }finally{if(region.temporary)await fs.rm(region.file,{force:true});}
}

export async function lookUp(input:LensLookUpInput,deps:{pictures:LensPictures;engine:ResearchEngine;authorize?():void;emit(event:LensLookUpEvent):void;signal:AbortSignal;page?:typeof readPublisherSource;now?:Date}){
 const {pictures,engine,emit,signal}=deps,picture=await pictures.look(input.imageId).catch(()=>pictures.get(input.imageId).picture);
 signal.throwIfAborted();deps.authorize?.();
 const model=validateSelection(await engine.status(signal),{model:input.model,...(input.effort?{effort:input.effort}:{})});
 signal.throwIfAborted();
 emit({type:'stage',stage:'reading'});
 const text=await pictures.text(input.imageId).catch(()=>[] as LensTextLine[]);
 const files=[await attachment(pictures,input.imageId,WHOLE_PICTURE,1600,'Whole picture'),...(isWhole(input.box)?[]:[await attachment(pictures,input.imageId,input.box,1280,'Chosen region')])];
 const common={capabilityProfile:'image-lookup' as const,model:input.model,...(input.effort?{effort:input.effort}:{}),signal,allowNativeExperts:false,allowNativeImageGeneration:false,tools:[],callTool:async()=>{throw Error('Picture lookup has no tools.');},onText:()=>{},attachments:files};
 const prompt={note:input.note||undefined,chosenRegion:isWhole(input.box)?undefined:input.box,measuredOnThisMac:picture.localOnly?undefined:measured(picture,text)};
 signal.throwIfAborted();deps.authorize?.();
 const reading=readingFrom(await engine.run({...common,developerInstructions:READING,prompt:JSON.stringify(prompt)}),picture,input.box);
 signal.throwIfAborted();
 emit({type:'reading',reading,model:model.name||input.model});
 if(!input.web)return;
 emit({type:'stage',stage:'searching'});
 const reported=new Set<string>();
 signal.throwIfAborted();deps.authorize?.();
 const answer=await engine.run({...common,allowNativeWebSearch:true,developerInstructions:WEB((deps.now||new Date()).toISOString().slice(0,10)),
  onNativeWebSearch:trace=>{if(trace.state!=='completed'||reported.has(trace.id))return;reported.add(trace.id);emit({type:'search',query:trace.summary.slice(0,200)});},
  prompt:JSON.stringify({...prompt,reading:{summary:reading.summary,subjects:reading.subjects.map(({label,kind,certainty,alternatives,queries})=>({label,kind,certainty,alternatives,queries})),place:reading.place?.candidates.map(({name,certainty})=>({name,certainty})),text:reading.text.map(item=>item.text)}})});
 signal.throwIfAborted();
 const web=webMatches(answer);
 if(!web){emit({type:'problem',message:'The web search finished without a usable list of pages. The reading above is complete.'});return;}
 emit({type:'stage',stage:'comparing',detail:`${web.matches.length} pages`});
 // Each page's own lead picture, read from the page: the model does not supply picture addresses.
 const withPictures=await Promise.all(web.matches.map(async match=>{
  signal.throwIfAborted();deps.authorize?.();
  const page=await (deps.page||readPublisherSource)({id:match.id,title:match.title,publisher:new URL(match.url!).hostname,url:match.url!,date:match.date||'',summary:''},signal).catch(()=>null);
  return page?.image?{...match,imageUrl:page.image}:match;
 }));
 signal.throwIfAborted();
 deps.authorize?.();
 emit({type:'web',answer:web.answer,matches:await pictures.measure(input.imageId,input.box,withPictures,signal)});
}
