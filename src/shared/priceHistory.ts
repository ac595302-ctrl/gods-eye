/** How often a price moved as far as a question asks, counted from daily closes (1 December 2026). A count of the past with
 * its source, span and units: it is a starting rate for a forecast, never a forecast. Nothing is filled in: a day without a
 * close is left out, and too short a history gives no count. */
import {sessionDay,sessionClose} from "../features/stock-desk/shared/chartIndicators";
import {isTradingDay,onOrBeforeTradingDay} from "../features/stock-desk/shared/marketCalendar";
export interface PriceHistoryInput{symbol:string;name?:string;currency?:string;level:number;/** Settle date, YYYY-MM-DD. */horizon:string;times:number[];closes:number[];source:string;retrievedAt:string;calendar?:"us-equity"}
export type PricePreview=Pick<PriceHistoryInput,'symbol'|'times'|'closes'|'source'|'retrievedAt'>&{
 currency:string;edition:string;expiresAt:number;from:number;to:number;exchange?:string;zone:string;adjustment?:string;calendar:"us-equity";mic:string;
};
export type PriceSelection={symbol:string;currency:string;level:number;horizon:string;edition:string};
export interface PriceHistory{symbol:string;name?:string;currency:string;level:number;horizon:string;source:string;retrievedAt:string;days:number;from:string;to:string;lastClose:number;tradingDays:number;calendar?:"us-equity";finalSession?:string;
 neededMove:number;spans:number;above:number;share:number;separateSpans:number;middleMove:number;low:number;high:number;recentMove:number|null;yearlyVolatility:number}
const DAY=86_400_000,MIN_DAYS=120,MIN_SPANS=60,MAX_SPAN=126,MAX_CALENDAR_DAYS=200;
const iso=(seconds:number)=>new Date(seconds*1000).toISOString().slice(0,10);
/** Weekdays after one date up to another: market holidays are not known here, so this is "about". */
export function weekdaysBetween(from:string,to:string){
 const start=Date.parse(from+'T12:00:00Z'),end=Date.parse(to+'T12:00:00Z');
 const days=Math.max(0,Math.floor((end-start)/DAY));
 if(!Number.isFinite(days))return 0;
 let count=Math.floor(days/7)*5;
 for(let i=1;i<=days%7;i++){const day=new Date(start+i*DAY).getUTCDay();if(day>0&&day<6)count++;}
 return count;
}

function consistentSessions(times:number[],closes:number[]){
 if(!Array.isArray(times)||!Array.isArray(closes)||times.length>2000||!times.length||times.length!==closes.length)return false;
 let prior=0;
 for(let i=0;i<times.length;i++){
  const time=times[i],close=closes[i];
  if(!Number.isSafeInteger(time)||time<=0||time>253402300799||!Number.isFinite(close)||close<=0)return false;
  const day=iso(time),date=Date.parse(day);
  if(!isTradingDay(day)||day!==sessionDay(time))return false;
  if(i>0){
   if(date<=prior||date-prior>7*DAY)return false;
   for(let gap=prior+DAY;gap<date;gap+=DAY)if(isTradingDay(iso(gap/1000)))return false;
  }
  prior=date;
 }
 return true;
}

/** Recheck the renderer boundary. A historical chart can never stand in for
 * the reviewed, short-lived edition owned by the prediction service. */
export function matchesPricePreview(value:PricePreview,symbol:string,currency:string,now:number){
 if(!value||value.symbol!==symbol||value.currency!==currency||value.zone!=='America/New_York'||
   value.calendar!=='us-equity'||!['XNAS','XNYS','ARCX','XASE','XCBO','BATS'].includes(value.mic)||
   typeof value.source!=='string'||!value.source.trim()||typeof value.edition!=='string'||!/^[0-9a-f]{64}$/.test(value.edition)||
   !Number.isSafeInteger(value.from)||!Number.isSafeInteger(value.to)||!Number.isSafeInteger(value.expiresAt)||
   typeof value.retrievedAt!=='string'||!consistentSessions(value.times,value.closes))return false;
 const stamp=Date.parse(value.retrievedAt),last=value.times[value.times.length-1];
 if(!Number.isFinite(stamp)||stamp>now||value.expiresAt<=now||value.expiresAt-stamp>300000||
    value.from>value.times[0]||last>value.to||value.to>now/1000||sessionClose(last,symbol)>stamp/1000)return false;
 const day=sessionDay(now/1000);
 const completed=sessionClose(now/1000,symbol)<=now/1000?day:iso((Date.parse(day)-DAY)/1000);
 return iso(last)===onOrBeforeTradingDay(completed);
}
const quantile=(sorted:number[],q:number)=>sorted[Math.min(sorted.length-1,Math.max(0,Math.round(q*(sorted.length-1))))];

export function priceHistory(input:PriceHistoryInput):PriceHistory|null{
 if(!Array.isArray(input.times)||!Array.isArray(input.closes)||input.times.length>5000||input.closes.length>5000||
    !Number.isFinite(input.level)||input.times.some(time=>!Number.isSafeInteger(time)||time<=0||time>253402300799))return null;
 if(input.calendar!==undefined&&(input.calendar!=='us-equity'||!consistentSessions(input.times,input.closes)))return null;
 const rows=input.times.map((time,index)=>({time,close:input.closes[index]})).filter(row=>Number.isFinite(row.time)&&Number.isFinite(row.close)&&row.close>0).sort((a,b)=>a.time-b.time)
  .filter((row,index,all)=>!index||iso(row.time)!==iso(all[index-1].time));
 if(rows.length<MIN_DAYS||!(input.level>0)||!/^\d{4}-\d{2}-\d{2}$/.test(input.horizon))return null;
 const last=rows[rows.length-1],lastDay=iso(last.time),end=Date.parse(input.horizon),start=Date.parse(lastDay);
 if(!Number.isFinite(end)||new Date(end).toISOString().slice(0,10)!==input.horizon||end<=start||end-start>MAX_CALENDAR_DAYS*DAY)return null;
 const finalSession=input.calendar==='us-equity'?onOrBeforeTradingDay(input.horizon):undefined;
 let tradingDays=0;
 if(finalSession){
  for(let at=start+DAY;at<=Date.parse(finalSession);at+=DAY)if(isTradingDay(new Date(at).toISOString().slice(0,10)))tradingDays++;
 }else tradingDays=weekdaysBetween(lastDay,input.horizon);
 if(tradingDays<1||tradingDays>MAX_SPAN||rows.length-tradingDays<MIN_SPANS)return null;
 const moves:number[]=[];for(let start=0;start+tradingDays<rows.length;start++)moves.push(rows[start+tradingDays].close/rows[start].close-1);
 const neededMove=input.level/last.close-1,above=moves.filter(move=>move>neededMove).length,sorted=[...moves].sort((a,b)=>a-b);
 const daily=rows.slice(1).map((row,index)=>Math.log(row.close/rows[index].close)),mean=daily.reduce((sum,value)=>sum+value,0)/daily.length;
 const volatility=Math.sqrt(daily.reduce((sum,value)=>sum+(value-mean)**2,0)/Math.max(1,daily.length-1))*Math.sqrt(252);
 const recent=rows.length>63?last.close/rows[rows.length-64].close-1:null;
 if(![neededMove,volatility,...moves].every(value=>Number.isFinite(value*1000))||(recent!==null&&!Number.isFinite(recent)))return null;
 return {symbol:input.symbol,...(input.name?{name:input.name}:{}),currency:input.currency||'USD',level:input.level,horizon:input.horizon,source:input.source,retrievedAt:input.retrievedAt,days:rows.length,from:iso(rows[0].time),to:iso(last.time),lastClose:last.close,
  tradingDays,...(finalSession?{calendar:input.calendar,finalSession}:{}),neededMove,spans:moves.length,above,share:above/moves.length,separateSpans:Math.floor((rows.length-1)/tradingDays),middleMove:quantile(sorted,.5),low:quantile(sorted,.1),high:quantile(sorted,.9),recentMove:recent,yearlyVolatility:volatility};
}
export const movePercent=(value:number)=>`${value>=0?'+':'−'}${Math.abs(value*100).toFixed(1)}%`;
/** The same facts in words, as they are kept and as a model reads them. */
export function priceHistoryText(h:PriceHistory):string{
 return [`Measured price history of ${h.symbol}${h.name?` (${h.name})`:''}. Source: ${h.source}, read ${h.retrievedAt}. ${h.days} daily closes in ${h.currency}, ${h.from} to ${h.to}; last close ${h.lastClose}.`,
  `The question sets a threshold for a close above ${h.level} on ${h.horizon}${h.finalSession?`, using the last eligible close on ${h.finalSession} (${h.tradingDays} scheduled US equity trading sessions after the last observed close)`:`, about ${h.tradingDays} trading days after the last close (weekdays, holidays not removed)`}: a move of more than ${movePercent(h.neededMove)}.`,
  `Of ${h.spans} past spans of ${h.tradingDays} trading days, ${h.above} (${Math.round(h.share*100)}%) ended with a larger move. The spans overlap; about ${h.separateSpans} are separate. Middle move ${movePercent(h.middleMove)}; 8 of 10 spans between ${movePercent(h.low)} and ${movePercent(h.high)}.`,
  `${h.recentMove===null?'':`Last 63 trading days: ${movePercent(h.recentMove)}. `}Volatility of daily closes: ${Math.round(h.yearlyVolatility*100)}% a year. This is a count of the past, not a forecast.`].join(' ');
}
