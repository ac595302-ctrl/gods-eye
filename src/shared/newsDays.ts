/** News across many days (F-194): group by the reader's local publication day, label days plainly,
 * and offer recent windows as explicit filters. A missing or invalid date stays "Date not recorded";
 * nothing is moved to another day or guessed. */
export const RECENT_WINDOWS=[{id:'today',label:'Today',days:1},{id:'3d',label:'Last 3 days',days:3},{id:'7d',label:'Last 7 days',days:7},{id:'30d',label:'Last 30 days',days:30}] as const;
const pad=(value:number)=>String(value).padStart(2,'0');
/** Local calendar day as YYYY-MM-DD, or null when the date is missing or invalid. */
export function localDayKey(value:unknown){
 const time=typeof value==='number'?value:typeof value==='string'&&value.trim()?Date.parse(value):NaN;
 if(!Number.isFinite(time))return null;
 const date=new Date(time);return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`;
}
export function dayLabel(key:string|null,now=new Date()){
 if(!key)return 'Date not recorded';
 const today=localDayKey(now.getTime()),yesterday=localDayKey(now.getTime()-86400_000);
 if(key===today)return 'Today';
 if(key===yesterday)return 'Yesterday';
 const [year,month,day]=key.split('-').map(Number),date=new Date(year,month-1,day);
 return date.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric',...(year!==now.getFullYear()?{year:'numeric'}:{})});
}
export interface DayGroup<T>{key:string|null;label:string;items:T[]}
/** Days covered by a list, newest first, with counts (for a summary when the list is not in date order). */
export function daySpan<T>(items:readonly T[],dateOf:(item:T)=>unknown){
 const counts=new Map<string|null,number>();for(const item of items){const key=localDayKey(dateOf(item));counts.set(key,(counts.get(key)||0)+1);}
 const days=[...counts.keys()].filter((key):key is string=>Boolean(key)).sort().reverse();
 return {days,undated:counts.get(null)||0,count:(key:string)=>counts.get(key)||0};
}
/** Consecutive day groups in the list's own order. Returns null when the list is not in date order
 * (a ranked list), so a caller never splits one day into several headed blocks. */
export function groupByDay<T>(items:readonly T[],dateOf:(item:T)=>unknown,now=new Date()):DayGroup<T>[]|null{
 const groups:DayGroup<T>[]=[];const seen=new Set<string|null>();
 for(const item of items){
  const key=localDayKey(dateOf(item)),last=groups.at(-1);
  if(last&&last.key===key){last.items.push(item);continue;}
  if(seen.has(key))return null;
  seen.add(key);groups.push({key,label:dayLabel(key,now),items:[item]});
 }
 return groups;
}
/** A recent window as published-from/through dates (UTC calendar days, as the Neural Map filter uses). */
export function recentWindowRange(days:number,now=new Date()){
 const iso=(time:number)=>new Date(time).toISOString().slice(0,10);
 return {publishedFrom:iso(now.getTime()-(Math.max(1,days)-1)*86400_000),publishedTo:iso(now.getTime())};
}
/** Feed day window (owner, 11 Nov): a stepped choice of local calendar days. `null` days means any date.
 * The default is two days (owner, 26 Nov 2026, at 12:13 a.m.: one day "blocks" yesterday's news just after midnight),
 * labelled for what it shows: today and yesterday. */
export const DAY_WINDOW_STOPS=[{days:1,label:'Today'},{days:2,label:'Today and yesterday'},{days:3,label:'Last 3 days'},{days:5,label:'Last 5 days'},{days:7,label:'Last 7 days'},{days:14,label:'Last 14 days'},{days:30,label:'Last 30 days'},{days:null,label:'Any date'}] as const;
export type DayWindow=number|null;
export const DEFAULT_DAY_WINDOW:DayWindow=2;
export function dayWindowLabel(days:DayWindow){return DAY_WINDOW_STOPS.find(stop=>stop.days===days)?.label||(days===null?'Any date':`Last ${days} days`);}
/** Normalize a stored value to one of the stops; anything unknown becomes the default. */
export function normalizeDayWindow(value:unknown):DayWindow{
 if(value===null||value==='any')return null;
 const days=Number(value);return DAY_WINDOW_STOPS.some(stop=>stop.days===days)?days:DEFAULT_DAY_WINDOW;
}
/** The first local calendar day inside the window (YYYY-MM-DD), or null for any date. */
export function dayWindowStart(days:DayWindow,now=new Date()){
 if(days===null)return null;
 const start=new Date(now.getFullYear(),now.getMonth(),now.getDate()-(Math.max(1,days)-1));
 return localDayKey(start.getTime());
}
/** Split a list by the window without reordering it. Undated items are kept and counted, never
 * hidden as old: their age is unknown. `oldestNeeded` is the smallest stop that would show the newest hidden item. */
export function applyDayWindow<T>(items:readonly T[],dateOf:(item:T)=>unknown,days:DayWindow,now=new Date()){
 const start=dayWindowStart(days,now);
 if(!start)return {shown:[...items],hidden:0,undated:items.filter(item=>!localDayKey(dateOf(item))).length,widerStop:null as DayWindow|undefined};
 const shown:T[]=[];let hidden=0,undated=0,newestHidden:string|null=null;
 for(const item of items){
  const key=localDayKey(dateOf(item));
  if(!key){undated++;shown.push(item);continue;}
  if(key>=start){shown.push(item);continue;}
  hidden++;if(!newestHidden||key>newestHidden)newestHidden=key;
 }
 let widerStop:DayWindow|undefined;
 if(newestHidden){
  const [year,month,day]=newestHidden.split('-').map(Number);
  const today=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
  const age=Math.round((today-new Date(year,month-1,day).getTime())/86400_000)+1;
  widerStop=DAY_WINDOW_STOPS.find(stop=>stop.days!==null&&stop.days>=age)?.days??null;
 }
 return {shown,hidden,undated,widerStop};
}
