export type TimingBars={times:number[];closes:number[];barSeconds:number};
export type InstrumentIdentity={symbol:string;exchange?:string;currency?:string};
export type TimingWindowId='event-to-publication'|'publication-to-event'|'first-close'|'to-latest';
export type TimingWindow={id:TimingWindowId;label:string;from:number;to:number|'next'|'latest'};
export type TimingMove={fromTime:number;toTime:number;fromClose:number;toClose:number;pct:number};
export type TimingRow={window:TimingWindow;target:TimingMove|null;benchmark:TimingMove|null;relativePoints:number|null;calendarsDiffer:boolean};
export type Comparability={comparable:true;note?:string}|{comparable:false;reason:string};

export const instrumentKey=({symbol,exchange}:InstrumentIdentity)=>`${exchange?.trim().toUpperCase()||'?'}:${symbol.trim().toUpperCase()}`;
export const instrumentLabel=({symbol,exchange}:InstrumentIdentity)=>exchange?.trim()?`${symbol} · ${exchange.trim()}`:`${symbol} · exchange unknown`;

/** The two prices can only be set side by side in one currency, because no conversion is applied. */
export function priceComparability(target:InstrumentIdentity,benchmark:InstrumentIdentity):Comparability{
 if(!target.currency)return {comparable:false,reason:`${target.symbol}'s currency isn't known, so it isn't compared.`};
 if(!benchmark.currency)return {comparable:false,reason:`${benchmark.symbol}'s currency isn't known, so it isn't compared.`};
 if(target.currency.toUpperCase()!==benchmark.currency.toUpperCase())return {comparable:false,reason:`${target.symbol} is priced in ${target.currency} and ${benchmark.symbol} in ${benchmark.currency}. No conversion is applied, so they aren't compared.`};
 if(instrumentKey(target)===instrumentKey(benchmark))return {comparable:false,reason:'This is the same instrument, so there is nothing to compare.'};
 if(!target.exchange||!benchmark.exchange)return {comparable:true,note:'One exchange is unknown, so these may not be the listings you expect.'};
 return {comparable:true};
}

export function timingWindows(publishedAt:number,occurredAt?:number):TimingWindow[]{
 const windows:TimingWindow[]=[];
 if(occurredAt!==undefined&&occurredAt<publishedAt)windows.push({id:'event-to-publication',label:'Event to publication',from:occurredAt,to:publishedAt});
 if(occurredAt!==undefined&&occurredAt>publishedAt)windows.push({id:'publication-to-event',label:'Publication to event',from:publishedAt,to:occurredAt});
 windows.push({id:'first-close',label:'To the next close',from:publishedAt,to:'next'},{id:'to-latest',label:'To the latest close',from:publishedAt,to:'latest'});
 return windows;
}

/** The last bar that had fully closed by this time, so a window never starts from a later price. */
function closedBy({times,barSeconds}:TimingBars,time:number){
 let found=-1;
 for(let index=0;index<times.length&&times[index]+barSeconds<=time;index+=1)found=index;
 return found;
}

export function measureWindow(bars:TimingBars,window:TimingWindow):TimingMove|null{
 const from=closedBy(bars,window.from);
 if(from<0)return null;
 const to=window.to==='next'?from+1:window.to==='latest'?bars.times.length-1:closedBy(bars,window.to);
 if(to<=from||to>=bars.times.length)return null;
 const fromClose=bars.closes[from],toClose=bars.closes[to];
 if(!(fromClose>0)||!Number.isFinite(toClose))return null;
 return {fromTime:bars.times[from]+bars.barSeconds,toTime:bars.times[to]+bars.barSeconds,fromClose,toClose,pct:(toClose/fromClose-1)*100};
}

/** Differences are only given where both measures cover about the same time. */
export function timingRows({target,benchmark,windows,comparable}:{target:TimingBars;benchmark?:TimingBars|null;windows:TimingWindow[];comparable:boolean}):TimingRow[]{
 return windows.map(window=>{
  const own=measureWindow(target,window),other=comparable&&benchmark?measureWindow(benchmark,window):null;
  const tolerance=Math.max(target.barSeconds,benchmark?.barSeconds??0);
  const calendarsDiffer=Boolean(own&&other&&(Math.abs(own.fromTime-other.fromTime)>tolerance||Math.abs(own.toTime-other.toTime)>tolerance));
  return {window,target:own,benchmark:other,calendarsDiffer,relativePoints:own&&other&&!calendarsDiffer?own.pct-other.pct:null};
 });
}

export function timingBars(raw:{t?:number[];c?:number[]},barSeconds:number):TimingBars{
 const rows=(raw.t??[]).map((time,index)=>[time,raw.c?.[index]] as const).filter((row):row is readonly [number,number]=>Number.isFinite(row[0])&&typeof row[1]==='number'&&Number.isFinite(row[1])).sort((a,b)=>a[0]-b[0]);
 return {times:rows.map(row=>row[0]),closes:rows.map(row=>row[1]),barSeconds};
}
