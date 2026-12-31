import {z} from 'zod';

/** Lens: look up any picture. Contracts shared by the browser and the server; no I/O here.
 * A box is [x, y, width, height] as fractions of the picture, from its top-left corner. */
export type LensBox=[number,number,number,number];
export const WHOLE_PICTURE:LensBox=[0,0,1,1];

export interface LensSubject{box:LensBox;kind:'subject'|'animal'|'area';confidence:number;instance?:number}
export interface LensTextLine{text:string;confidence:number;box:LensBox}
export interface LensCode{value:string;box:LensBox}
export interface LensGps{lat:number;lng:number;altitude?:number;heading?:number;date?:string;time?:string}
/** What the file says about itself. Anyone can edit these fields, so they are claims, not proof. */
export interface LensMetadata{type?:string;frames?:number;width?:number;height?:number;profile?:string;taken?:string;takenOffset?:string;digitized?:string;changed?:string;make?:string;model?:string;software?:string;artist?:string;copyright?:string;lens?:string;exposure?:number|string;aperture?:number|string;iso?:number|string;focal?:number|string;focal35?:number|string;caption?:string;credit?:string;byline?:string;city?:string;country?:string;gps?:LensGps}
/** What the file says about itself in full (server/pictureFileFacts.ts): plain findings, every field, its edit history. */
export interface LensFileField{group:string;name:string;value:string}
export interface LensFileFinding{kind:'made'|'edited'|'time'|'origin'|'hidden';title:string;detail?:string}
export interface LensFileFacts{fields:LensFileField[];findings:LensFileFinding[];history?:Array<{action:string;when?:string;software?:string}>;/** The small preview inside the file, when it has one. */preview?:{width:number;height:number}}
/** One picture staged for this visit, with what this Mac read from it (no network, no model call). */
export interface LensPicture{
 imageId:string;name:string;mimeType:string;bytes:number;sha256:string;width:number;height:number;
 /** 64-bit difference hash (hex): nearly equal for the same picture resized or recompressed. */
 hash:string;metadata:LensMetadata;labels:Array<{label:string;confidence:number}>;subjects:LensSubject[];codes:LensCode[];
 /** People in view. Counted only; Lens never names a person from how they look. */
 people:number;
 /** False where the operating system's picture reader is not available (the picture still opens). */
 reader:boolean;
 /** Everything the file says about itself, read on this computer on every system. */
 file?:LensFileFacts;
 originalId?:string;sourceUrl?:string;sourceTitle?:string;recordId?:string;localOnly?:boolean;
}

export const LENS_PLACE_KINDS=new Set(['landmark','building','landscape','street','place']);
export const LENS_SUBJECT_KINDS=['landmark','building','street','landscape','product','vehicle','aircraft','ship','weapon','animal','plant','artwork','logo','flag','document','map','screen','text','food','clothing','person','event','other'] as const;
export const LENS_CERTAINTIES=['sure','likely','possible'] as const;
export type LensCertainty=typeof LENS_CERTAINTIES[number];
const fraction=z.number().min(0).max(1);
export const lensBoxSchema=z.array(fraction).length(4).refine(([x,y,w,h])=>w>=0.01&&h>=0.01&&x+w<=1.0001&&y+h<=1.0001,'Choose a region inside the picture.').transform(value=>value as unknown as LensBox);

const certainty=z.enum(LENS_CERTAINTIES).catch('possible');
const short=(max:number)=>z.string().trim().max(max*3).transform(value=>value.slice(0,max));
/** The model's reading of the picture. Boxes come back loose, so an unusable one becomes the whole picture. */
export const lensReadingSchema=z.object({
 summary:short(600),
 subjects:z.array(z.object({
  box:lensBoxSchema.catch(WHOLE_PICTURE),label:short(120).refine(Boolean),kind:z.enum(LENS_SUBJECT_KINDS).catch('other'),certainty,
  why:short(500).catch(''),alternatives:z.array(short(120)).max(6).catch([]),queries:z.array(short(160)).max(6).catch([]),
 }).strip()).max(16).transform(items=>items.slice(0,8)),
 text:z.array(z.object({text:short(400),language:short(40).catch(''),meaning:short(400).catch('')}).strip()).max(40).catch([]),
 place:z.object({
  candidates:z.array(z.object({name:short(160).refine(Boolean),lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180),radiusKm:z.number().positive().max(20_000).catch(200),certainty,evidence:z.array(short(260)).max(8).catch([])}).strip()).max(8).transform(items=>items.slice(0,5)),
  cues:z.array(short(260)).max(16).catch([]),
 }).strip().nullish().transform(value=>value||null),
 when:z.object({estimate:short(160),evidence:short(400).catch('')}).strip().nullish().transform(value=>value||null),
 caution:short(400).nullish().transform(value=>value||''),
}).strip();
export type LensReading=z.infer<typeof lensReadingSchema>;
export type LensReadSubject=LensReading['subjects'][number];
export type LensReadPlace=NonNullable<LensReading['place']>['candidates'][number];

export const LENS_RELATIONS=['same picture','same subject','similar','background'] as const;
export const lensWebAnswerSchema=z.object({
 answer:short(1600).catch(''),
 matches:z.array(z.object({title:short(240).refine(Boolean),url:z.string().trim().url().max(2000),why:short(400).catch(''),relation:z.enum(LENS_RELATIONS).catch('background'),date:short(40).catch(''),subject:z.number().int().min(0).max(15).nullish()}).strip()).max(40).transform(items=>items.slice(0,16)),
}).strip();
export type LensWebAnswer=z.infer<typeof lensWebAnswerSchema>;

/** Where a candidate picture came from. */
export type LensMatchSource='memory'|'news'|'wikipedia'|'commons'|'openverse'|'inaturalist'|'brave'|'web-detection'|'ai-search';
export const LENS_SOURCE_LABELS:Record<LensMatchSource,string>={memory:'Your Memory',news:'News you have',wikipedia:'Wikipedia',commons:'Commons',openverse:'Openverse',inaturalist:'iNaturalist',brave:'Brave Images','web-detection':'Google Web Detection','ai-search':'AI web search'};
/** A picture (or a page with a picture) that may show the same thing. */
/** Where the one picture stands in the other. `whole`: both show all of it; `cut`: the kept picture is a smaller cut, and
 * the box is its place in yours; `part`: yours is the smaller cut, and the box is its place in the kept one. `colors` is
 * what happened to the kept picture's colors, against yours. */
export interface LensAlignment{kind:'whole'|'cut'|'part';box:LensBox;colors?:'removed'|'added'|'changed'}
/** One use of a picture that is kept in Memory: a story that carried it, or a file that was saved. */
export interface LensUse{kind:'story'|'saved';title:string;by?:string;date?:string;url?:string;recordId?:string;originalId?:string}
export interface LensMatch{
 id:string;source:LensMatchSource;title:string;detail?:string;url?:string;imageUrl?:string;thumb?:string;
 /** Measured distance between the two pictures on this Mac: 0 is the same picture; missing means not measured. */
 distance?:number;hashDistance?:number;
 licence?:string;author?:string;date?:string;lat?:number;lng?:number;metres?:number;
 recordId?:string;originalId?:string;
 /** Wikidata item of the thing, when the source names one. */
 qid?:string;relation?:string;label?:string;
 alignment?:LensAlignment;uses?:LensUse[];
 /** When the operator said that this is not it. */
 ruledOutAt?:string;
}
export type LensCloseness='same'|'very close'|'close'|'loose'|'different'|'unmeasured';
/** Words for a measured distance (28 public sample pairs, 30 Nov 2026: one tower photographed twice 0.46–0.66,
 * two animals of one kind 0.89, unrelated pictures 1.0–1.3). */
export function lensCloseness(match:{distance?:number;hashDistance?:number;alignment?:LensAlignment}):LensCloseness{
 if(match.alignment)return 'same';
 if(match.hashDistance!==undefined&&match.hashDistance<=5&&(match.distance===undefined||match.distance<0.5))return 'same';
 const distance=match.distance;
 if(distance===undefined)return 'unmeasured';
 if(distance<=0.16)return 'same';
 if(distance<=0.5)return 'very close';
 if(distance<=0.75)return 'close';
 return distance<=0.97?'loose':'different';
}
export const LENS_CLOSENESS_LABELS:Record<LensCloseness,string>={same:'Same picture','very close':'Very close',close:'Close',loose:'Loosely similar',different:'Different',unmeasured:'Not compared'};

/** Differing bits of two 64-bit hashes. */
export function hashDistance(a:string|undefined,b:string|undefined){
 if(!a||!b||!/^[0-9a-f]{16}$/i.test(a)||!/^[0-9a-f]{16}$/i.test(b))return undefined;
 let difference=BigInt('0x'+a)^BigInt('0x'+b),count=0;
 while(difference){count+=Number(difference&1n);difference>>=1n;}
 return count;
}
/** Nearest first; unmeasured after measured; one entry per picture address. */
export function sortMatches(matches:LensMatch[]){
 const seen=new Map<string,LensMatch>();
 for(const match of matches){
  const key=(match.imageUrl||match.url||match.id).replace(/^https?:\/\//,'').replace(/[?#].*$/,'');
  const prior=seen.get(key);
  if(!prior||(match.distance??9)<(prior.distance??9))seen.set(key,prior?{...prior,...match,recordId:match.recordId||prior.recordId}:match);
 }
 return [...seen.values()].sort((a,b)=>(a.distance??9)-(b.distance??9));
}

export function boxArea([,,w,h]:LensBox){return w*h;}
export function boxOverlap(a:LensBox,b:LensBox){
 const width=Math.min(a[0]+a[2],b[0]+b[2])-Math.max(a[0],b[0]),height=Math.min(a[1]+a[3],b[1]+b[3])-Math.max(a[1],b[1]);
 if(width<=0||height<=0)return 0;
 const shared=width*height;
 return shared/(boxArea(a)+boxArea(b)-shared);
}
/** A model's box is approximate. Where this Mac lifted the same subject, its measured edges are used instead. */
export function snapBox(box:LensBox,subjects:Array<{box:LensBox}>,minimum=0.35):LensBox{
 let best:LensBox|null=null,score=minimum;
 for(const subject of subjects){const value=boxOverlap(box,subject.box);if(value>score){score=value;best=subject.box;}}
 return best||box;
}
/** A region dragged by hand, kept inside the picture and large enough to search. */
export function clampBox([x,y,w,h]:LensBox,minimum=0.03):LensBox{
 const left=Math.min(Math.max(0,x),1-minimum),top=Math.min(Math.max(0,y),1-minimum);
 const round=(value:number)=>Math.round(value*10_000)/10_000;
 return [round(left),round(top),round(Math.min(1-left,Math.max(minimum,w))),round(Math.min(1-top,Math.max(minimum,h)))];
}
export const sameBox=(a:LensBox,b:LensBox)=>a.every((value,index)=>Math.abs(value-b[index])<0.002);
export const isWhole=(box:LensBox)=>sameBox(box,WHOLE_PICTURE);

export function distanceMetres(a:{lat:number;lng:number},b:{lat:number;lng:number}){
 const radians=(value:number)=>value*Math.PI/180,dLat=radians(b.lat-a.lat),dLng=radians(b.lng-a.lng);
 const h=Math.sin(dLat/2)**2+Math.cos(radians(a.lat))*Math.cos(radians(b.lat))*Math.sin(dLng/2)**2;
 return Math.round(2*6_371_000*Math.asin(Math.min(1,Math.sqrt(h))));
}

/** A place this picture may show, with who says so. Never a pin presented as fact. */
export interface LensPlace{id:string;name:string;lat:number;lng:number;radiusKm:number;basis:'file'|'match'|'likeness'|'ai'|'operator';certainty:LensCertainty;evidence:string[]}
/** Places from the file's own GPS, from a match the operator chose, from close-looking photographs that record where they
 * were taken, and from the model. Candidates that fall together are joined, with all their reasons. */
export function lensPlaces(picture:Pick<LensPicture,'metadata'>|null,chosen:LensMatch[],reading:LensReading|null,matches:LensMatch[]=[]):LensPlace[]{
 const places:LensPlace[]=[];
 const add=(place:LensPlace)=>{
  const near=places.find(item=>distanceMetres(item,place)<Math.max(1500,Math.min(item.radiusKm,place.radiusKm)*500));
  if(near){near.evidence=[...new Set([...near.evidence,...place.evidence])].slice(0,10);if(LENS_CERTAINTIES.indexOf(place.certainty)<LENS_CERTAINTIES.indexOf(near.certainty))near.certainty=place.certainty;
   // A position without a name of its own takes the name that the model read for the same spot; the position stays.
   if(place.basis==='ai'&&(near.basis==='file'||near.basis==='likeness'))near.name=place.name;return;}
  places.push(place);
 };
 const gps=picture?.metadata.gps;
 if(gps)add({id:'file',name:'Position written in the file',lat:gps.lat,lng:gps.lng,radiusKm:0.1,basis:'file',certainty:'likely',evidence:['The file carries GPS coordinates. They can be edited, so check them against the picture.']});
 for(const match of chosen)if(match.lat!==undefined&&match.lng!==undefined)add({id:'match:'+match.id,name:match.title,lat:match.lat,lng:match.lng,radiusKm:0.5,basis:'match',certainty:'likely',evidence:[`You chose “${match.title}” from ${LENS_SOURCE_LABELS[match.source]}, which records this position.`]});
 const groups:Array<{lat:number;lng:number;items:LensMatch[]}>=[];
 for(const match of sortMatches(matches)){
  if(match.lat===undefined||match.lng===undefined||match.distance===undefined||match.distance>.75)continue;
  const point={lat:match.lat,lng:match.lng},group=groups.find(item=>distanceMetres(item,point)<2000);
  if(group)group.items.push(match);else groups.push({...point,items:[match]});
 }
 groups.sort((a,b)=>b.items.length-a.items.length||a.items[0].distance!-b.items[0].distance!).slice(0,3).forEach((group,index)=>add({id:'likeness:'+index,name:`Near “${group.items[0].title}”`,lat:group.lat,lng:group.lng,radiusKm:2,basis:'likeness',
  certainty:group.items.length>1||group.items[0].distance!<=.5?'likely':'possible',evidence:group.items.slice(0,4).map(item=>`“${item.title}” (${LENS_SOURCE_LABELS[item.source]}) was taken here and looks ${LENS_CLOSENESS_LABELS[lensCloseness(item)].toLowerCase()}.`)}));
 (reading?.place?.candidates||[]).forEach((item,index)=>add({id:'ai:'+index,name:item.name,lat:item.lat,lng:item.lng,radiusKm:item.radiusKm,basis:'ai',certainty:item.certainty,evidence:item.evidence.length?item.evidence.map(text=>`The model sees: ${text.charAt(0).toLowerCase()}${text.slice(1)}`):['The model gave no visible reason.']}));
 return places;
}

/** The operator's decisions about a picture, as kept in Unified Memory. Version 2 (18 Dec 2026) adds the match identity
 * of each ruled-out picture, the chosen place's identity and certainty, and the latest look-up as the model returned it,
 * so a saved picture reopens with its decisions and a re-save keeps them. A record without a version is version 1.
 * Version 3 (18 Dec 2026) adds the cut-outs kept from the picture, each by its own original, so they are linked to the
 * finding. A build that reads only version 2 reports a version 3 record and does not save over it.
 * Version 4 (23 Dec 2026) adds what the file says about itself, the sun check and the look-ups made from the picture. */
export const LENS_FINDING_VERSION=4;
/** A cut-out kept in Unified Files as its own file, linked to the finding by that file's original. */
export interface LensCutout{box:LensBox;originalId:string;sha256:string;bytes:number;name:string;at:string}
export const LENS_SAVED_CUTOUTS=40;
export interface LensRejected{title:string;source:string;url?:string;id?:string;kind?:LensMatchSource;/** When the operator said no. */at?:string}
export interface LensFinding{
 version?:typeof LENS_FINDING_VERSION;
 pictureName:string;imageSha256:string;hash?:string;width:number;height:number;summary?:string;
 subjects:Array<{box:LensBox;label:string;basis:'match'|'operator'|'ai';match?:LensMatch;rejected:LensRejected[]}>;
 place?:{name:string;lat:number;lng:number;radiusKm:number;basis:LensPlace['basis'];evidence:string[];id?:string;certainty?:LensCertainty};
 text:string[];codes:string[];metadata:LensMetadata;sourceUrl?:string;model?:string;
 lookUp?:LensSavedLookUp;
 cutouts?:LensCutout[];
 file?:LensFileFacts;sun?:LensSunCheck;followUps?:LensFollowUp[];
}
/** The sun at a place and time, and the times at which a measured shadow fits (Tactical Tools' shadow clock). */
export interface LensSunCheck{place:string;lat:number;lng:number;date:string;/** Minutes ahead of UTC. */offsetMinutes:number;time?:string;height?:number;shadow?:number;bearing?:number;/** The answer in one sentence. */answer:string}
/** A look-up in public records that began at something in this picture; the full result is its own record. */
export interface LensFollowUp{tool:string;subject:string;title:string;answer:string;at:string;recordId?:string}
export const LENS_SAVED_FIELDS=160,LENS_SAVED_FIELD_CHARS=600,LENS_SAVED_FOLLOW_UPS=24;
/** The latest look-up, kept with the finding. Bounded: the reading by its schema (at most about 70 KB), the web answer to
 * 1,600 characters, at most 16 pages and 40 searches of 300 characters: about 130 KB in all. */
export interface LensSavedLookUp{box:LensBox;model:string;at?:string;reading:LensReading;answer?:string;pages?:LensMatch[];searches?:string[]}
export const LENS_SAVED_PAGES=16,LENS_SAVED_SEARCHES=40,LENS_SAVED_SEARCH_CHARS=300,LENS_SAVED_ANSWER_CHARS=1600;

const SOURCES=Object.keys(LENS_SOURCE_LABELS) as [LensMatchSource,...LensMatchSource[]];
const savedBox=z.array(z.number().min(0).max(1)).length(4).transform(value=>value as unknown as LensBox);
const savedMatch=z.object({id:z.string().min(1).max(4000),source:z.enum(SOURCES),title:z.string().max(2000)}).passthrough().transform(value=>value as unknown as LensMatch);
const savedRejected=z.object({title:z.string().max(2000),source:z.string().max(80),url:z.string().max(4000).optional(),id:z.string().min(1).max(4000).optional(),kind:z.enum(SOURCES).optional(),at:z.string().max(40).optional()}).strip()
 // A version 1 entry names its source by its label only. The label table is unchanged since Lens began; an unknown label
 // fails the read, so a re-save never rewrites a ruled-out picture under the wrong source.
 .refine(item=>item.kind!==undefined||SOURCES.some(key=>LENS_SOURCE_LABELS[key]===item.source),'Unknown source label.');
const savedFindingSchema=z.object({
 version:z.union([z.literal(1),z.literal(2),z.literal(3),z.literal(LENS_FINDING_VERSION)]).optional(),
 pictureName:z.string().max(1000),imageSha256:z.string().regex(/^[a-f0-9]{64}$/),hash:z.string().max(64).optional(),width:z.number(),height:z.number(),summary:z.string().max(4000).optional(),
 subjects:z.array(z.object({box:savedBox,label:z.string().max(1000),basis:z.enum(['match','operator','ai']),match:savedMatch.optional(),rejected:z.array(savedRejected).max(200)}).strip()).max(200),
 place:z.object({name:z.string().max(1000),lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180),radiusKm:z.number(),basis:z.enum(['file','match','likeness','ai','operator']),evidence:z.array(z.string().max(4000)).max(40),id:z.string().max(4000).optional(),certainty:z.enum(LENS_CERTAINTIES).optional()}).strip().optional(),
 text:z.array(z.string()).max(400),codes:z.array(z.string()).max(400),metadata:z.record(z.string(),z.unknown()).transform(value=>value as LensMetadata),sourceUrl:z.string().max(4000).optional(),model:z.string().max(400).optional(),
 lookUp:z.object({box:savedBox,model:z.string().max(400),at:z.string().max(40).optional(),reading:lensReadingSchema,answer:z.string().max(LENS_SAVED_ANSWER_CHARS*3).optional(),pages:z.array(savedMatch).max(64).optional(),searches:z.array(z.string().max(4000)).max(200).optional()}).strip().optional(),
 cutouts:z.array(z.object({box:savedBox,originalId:z.string().min(1).max(200),sha256:z.string().regex(/^[a-f0-9]{64}$/),bytes:z.number().int().nonnegative(),name:z.string().max(400),at:z.string().max(40)}).strip()).max(LENS_SAVED_CUTOUTS).optional(),
 file:z.object({fields:z.array(z.object({group:z.string().max(80),name:z.string().max(200),value:z.string().max(4000)}).strip()).max(400),findings:z.array(z.object({kind:z.enum(['made','edited','time','origin','hidden']),title:z.string().max(400),detail:z.string().max(1000).optional()}).strip()).max(40),
  history:z.array(z.object({action:z.string().max(400),when:z.string().max(80).optional(),software:z.string().max(400).optional()}).strip()).max(100).optional(),preview:z.object({width:z.number(),height:z.number()}).strip().optional()}).strip().optional(),
 sun:z.object({place:z.string().max(1000),lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180),date:z.string().max(20),offsetMinutes:z.number(),time:z.string().max(20).optional(),height:z.number().optional(),shadow:z.number().optional(),bearing:z.number().optional(),answer:z.string().max(1000)}).strip().optional(),
 followUps:z.array(z.object({tool:z.string().max(40),subject:z.string().max(1000),title:z.string().max(1000),answer:z.string().max(2000),at:z.string().max(40),recordId:z.string().max(400).optional()}).strip()).max(LENS_SAVED_FOLLOW_UPS).optional()
}).strip();
/** Reads a kept finding. A finding from a newer build, or one this build cannot read faithfully, answers null: it is
 * reported, never coerced, so a re-save cannot drop what this build does not understand. */
export function decodeLensFinding(value:unknown):LensFinding|null{
 const parsed=savedFindingSchema.safeParse(value);
 return parsed.success?parsed.data as LensFinding:null;
}
/** The match source of a ruled-out picture: its own field (version 2) or its label (version 1). */
export const rejectedSource=(item:LensRejected):LensMatchSource=>item.kind||SOURCES.find(key=>LENS_SOURCE_LABELS[key]===item.source)!;
