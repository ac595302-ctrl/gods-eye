import {z} from 'zod';
export function validNewsTimeZone(zone:string){try{new Intl.DateTimeFormat('en',{timeZone:zone}).format(0);return true;}catch{return false;}}
export const newsTimeZone=z.string().min(1).max(80).refine(validNewsTimeZone,'Choose a valid time zone.');
const calendarDay=/^\d{4}-\d{2}-\d{2}$/;
function localMidnight(wall:number,zone:string){
 const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 let instant=wall;for(let i=0;i<4;i++){const p=Object.fromEntries(formatter.formatToParts(instant).map(item=>[item.type,item.value]));const displayed=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second);instant+=wall-displayed;}return instant;
}
/** Publication-day boundaries, including DST. Neither arrival time nor the
 * operator's word "today" is a keyword or proof of when an event happened. */
export function feedTodayRange(now:number,zone:string){
 const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 const parts=(at:number)=>Object.fromEntries(formatter.formatToParts(at).map(item=>[item.type,item.value]));
 const current=parts(now),day=`${current.year}-${current.month}-${current.day}`;
 const wall=Date.UTC(+current.year,+current.month-1,+current.day);
 return {from:localMidnight(wall,zone),to:localMidnight(wall+86400000,zone),day,timeZone:zone};
}
/** Calendar bounds use the operator's zone. Timestamp bounds remain exact instants. */
export function feedPublicationRange(input:{from?:string;to?:string},now:number,zone:string){
 const today=feedTodayRange(now,zone);
 if(Boolean(input.from)!==Boolean(input.to))throw Error('Supply both publication bounds; the end is exclusive.');
 const boundary=(value:string)=>calendarDay.test(value)?localMidnight(Date.parse(value+'T00:00:00Z'),zone):Date.parse(value);
 const from=input.from?boundary(input.from):today.from,to=input.to?boundary(input.to):today.to;
 const duration=input.from&&input.to&&calendarDay.test(input.from)&&calendarDay.test(input.to)?Date.parse(input.to)-Date.parse(input.from):to-from;
 if(!Number.isFinite(from)||!Number.isFinite(to)||from>=to||duration>31*86400000)throw Error('Supply an ordered publication range of at most 31 days; the end is exclusive.');
 return {from,to};
}
export function wantsFeedOverview(question:string){
 if(/\b(?:only|exclusively|just)\s+(?:the\s+)?(?:web|internet)|\b(?:do not|don't|avoid)\s+(?:use\s+)?(?:the\s+)?(?:feed|database)/i.test(question))return false;
 if(/\b(?:19|20)\d{2}\b|\b(?:yesterday|last year|last month)\b/i.test(question)&&!/\btoday\b/i.test(question))return false;
 return /\b(?:news|headlines|roundup|round-up|stories|developments)\b/i.test(question)&&/\b(?:today|latest|top|important|biggest|roundup|round-up)\b/i.test(question);
}
const publicationBound=z.union([z.string().datetime({offset:true}),z.string().date()]);
export const feedSearchInput=z.object({query:z.string().trim().min(2).max(200).optional(),broaden:z.boolean().optional(),overview:z.boolean().optional(),from:publicationBound.optional(),to:publicationBound.optional(),offset:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional()}).strict().superRefine((v,c)=>{
 const range=Boolean(v.from||v.to);
 if(!v.overview&&!v.query&&!range)c.addIssue({code:'custom',message:'Use a focused query or request a publication-date overview.'});
 if(!v.overview&&!range&&v.offset!==undefined)c.addIssue({code:'custom',message:'Offset needs an overview or explicit publication range.'});
 const comparable=v.from&&v.to&&calendarDay.test(v.from)===calendarDay.test(v.to);
 if(Boolean(v.from)!==Boolean(v.to)||comparable&&(Date.parse(v.from!)>=Date.parse(v.to!)||Date.parse(v.to!)-Date.parse(v.from!)>31*86400000))c.addIssue({code:'custom',message:'Supply both bounds in an ordered publication range of at most 31 days.'});
}).transform(v=>({...v,overview:Boolean(v.overview||v.from||v.to)}));
