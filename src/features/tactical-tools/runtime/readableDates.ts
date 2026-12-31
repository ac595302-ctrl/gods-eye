/**
 * Dates as a person reads them on screen (22 Dec 2026): "14 Aug 1995", and "30 Nov 2026, 12:00 (UTC−6)" in the person's
 * own zone where the time matters. Results keep the form the source gave, so the copied text, Unified Memory and Intel
 * Search get the original.
 */
export const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export const utcName=(minutes:number)=>`UTC${minutes<0?'−':'+'}${Math.floor(Math.abs(minutes)/60)}${Math.abs(minutes)%60?`:${String(Math.abs(minutes)%60).padStart(2,'0')}`:''}`;
const two=(value:number)=>String(value).padStart(2,'0');
/** A calendar day that a source wrote in UTC, or without a zone. */
export const dayText=(time:number)=>{const date=new Date(time);return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;};
/** A moment, on the person's own clock. */
export const momentText=(time:number,seconds=false)=>{const date=new Date(time);return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${two(date.getHours())}:${two(date.getMinutes())}${seconds?`:${two(date.getSeconds())}`:''} (${utcName(-date.getTimezoneOffset())})`;};

// "2015-02-14", with or without a time; not a part of an address, a file name or a number.
const DATE=String.raw`(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))(?:[ T](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?( UTC|Z)?)?`;
const INSIDE=new RegExp(String.raw`(?<![\w/.-])${DATE}(?![\w-]|\.\w)`,'g'),WHOLE=new RegExp(`^${DATE}$`);
const MAIL=/^(?:[A-Z][a-z]{2}, )?\d{1,2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}(?::\d{2})? (?:[+-]\d{4}|[A-Z]{2,4})(?: \([^)]*\))?$/;
const written=(all:string,day:string,clock?:string,zone?:string)=>{const time=Date.parse(clock&&zone?`${day}T${clock}Z`:`${day}T00:00Z`);return Number.isNaN(time)?all:clock&&zone?momentText(time):dayText(time);};
/** Every date in a sentence that the app wrote. */
export const readableDates=(text:string)=>text.replace(INSIDE,written);
/** One value of a result: changed only when all of it is a date, because the rest are other people's words. `utc`: the
 * column says that its times are in UTC. */
export function readableValue(text:string,utc=false):string{
 const own=WHOLE.exec(text);
 if(own)return utc&&own[2]?momentText(Date.parse(`${own[1]}T${own[2]}Z`),own[2].length>5):written(text,own[1],own[2],own[3]);
 const time=MAIL.test(text)?Date.parse(text):NaN;
 return Number.isNaN(time)?text:momentText(time);
}
/** Archived copies by day. Two of one day also show the time, in UTC as in the archive's own addresses. */
export function captureNames(stamps:readonly string[]):Map<string,string>{
 const days=new Map<string,number>();for(const stamp of stamps)days.set(stamp.slice(0,8),(days.get(stamp.slice(0,8))||0)+1);
 return new Map(stamps.map(stamp=>{const day=dayText(Date.UTC(Number(stamp.slice(0,4)),Number(stamp.slice(4,6))-1,Number(stamp.slice(6,8))));return [stamp,days.get(stamp.slice(0,8))!>1?`${day}, ${stamp.slice(8,10)}:${stamp.slice(10,12)} UTC`:day];}));
}
