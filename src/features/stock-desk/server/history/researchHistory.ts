import YahooFinance from 'yahoo-finance2';
import {marketBarsRequest,marketHistoryRequest,marketHistorySchema,type MarketBars,type MarketBarsRequest,type MarketHistoryRequest} from '../../contracts/researchHistory';
import {pricePeriods} from '../../shared/historyAdmission';

type ProviderResult={
  meta?:{symbol?:string;currency?:string;exchangeTimezoneName?:string;dataGranularity?:string;instrumentType?:string};
  quotes?:Array<{date:Date;close:number|null;volume?:number|null;open?:number|null;high?:number|null;low?:number|null}>;
  events?:{splits?:Array<{date:Date;numerator:number;denominator:number}>};
};
type Observation={day:string; time:number; prices:number[]; volume?:number};
const good=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>0;

/** Shared provider admission for both Ask tools. Keep the provider precision
 * through calculation. Calendar dates use the exchange's stated basis. */
function observations(request:MarketHistoryRequest,raw:ProviderResult,now:number,until:number,wide=false) {
  const {meta,quotes=[]}=raw;
  if(!Array.isArray(quotes)||quotes.length>5000)throw Error('The provider history exceeds 5,000 rows. Narrow the range.');
  if((meta?.symbol!=null&&meta.symbol.toUpperCase()!==request.symbol) ||
     (meta?.dataGranularity!=null&&meta.dataGranularity!==request.interval))
    throw Error('The provider returned a different instrument or interval.');
  const zone=meta?.exchangeTimezoneName||'UTC';
  const cutoff=Math.min(now,until);
  const sessionBasis:MarketBars['sessionBasis']=zone==='America/New_York'&&['EQUITY','ETF'].includes(meta?.instrumentType||'')
    ? 'ny_equity' : 'local_day';
  const {day,closed}=pricePeriods({...request,exchangeTimezone:zone,sessionBasis},cutoff);
  const unique=new Map<string,Observation>();
  let missing=0,unfinished=0;
  for(const quote of quotes) {
    const ms=quote?.date instanceof Date?quote.date.getTime():NaN;
    if(!Number.isFinite(ms)){missing++;continue;}
    const time=Math.floor(ms/1000), date=day(time);
    if(date<request.from||date>=request.to||ms>=cutoff)continue;
    if(!closed(date)){unfinished++;continue;}
    const prices=wide?[quote.open,quote.high,quote.low,quote.close]:[quote.close];
    if(!prices.every(good) || (wide&&(prices[1]<Math.max(prices[0],prices[3])||prices[2]>Math.min(prices[0],prices[3])))){
      missing++;continue;
    }
    const volume=typeof quote.volume==='number'&&Number.isFinite(quote.volume)&&quote.volume>=0?quote.volume:undefined;
    const prior=unique.get(date);
    if(prior&&(prior.prices.some((price,i)=>price!==prices[i])||
        (prior.volume!==undefined&&volume!==undefined&&prior.volume!==volume)))
      throw Error('The provider returned conflicting observations for '+date+'. No series was used.');
    unique.set(date,{day:date,time:Math.min(time,prior?.time??time),prices,volume:volume??prior?.volume});
  }
  const rows=[...unique.values()].sort((a,b)=>a.time-b.time);
  if(!rows.length)throw Error('No qualified historical observations were returned.');
  const note=[meta?.exchangeTimezoneName?'':'Exchange zone unavailable. Dates use UTC.',
    unfinished?unfinished+' unfinished period(s) withheld.':'',
    'Provider prices may reflect later corporate-action adjustments.'].filter(Boolean).join(' ');
  return {rows,missing,zone,day,cutoff,note,sessionBasis};
}

export function qualifiedHistory(value:MarketHistoryRequest,raw:ProviderResult,now=Date.now(),until=now){
  const request=marketHistoryRequest.parse(value);
  const {rows,zone,missing,note,sessionBasis}=observations(request,raw,now,until);
  if(rows.length>260)throw Error('History exceeds 260 observations. Narrow the range or choose weekly history. No prices were sampled.');
  const points=rows.map(({time,prices,volume})=>({time,close:prices[0],...(volume!==undefined?{volume}:{})}));
  return marketHistorySchema.parse({...request,source:'Yahoo Finance public history',currency:raw.meta?.currency||'Unknown',
    exchangeTimezone:zone,sessionBasis,capturedAt:now,basis:'provider_close',points,
    note:[note,missing?missing+' unusable rows omitted.':'','Timestamps identify provider periods, not closing trades.'].filter(Boolean).join(' ')});
}
function selectedSeries(request: MarketHistoryRequest, result:ProviderResult) {
  if (result.meta?.symbol?.toUpperCase() !== request.symbol || result.meta?.dataGranularity !== request.interval) {
    throw Error('The provider did not identify this symbol and interval. No series was used.');
  }
  return result;
}
export async function readMarketHistory(value:MarketHistoryRequest,signal:AbortSignal,until?:number){
  const request=marketHistoryRequest.parse(value);signal.throwIfAborted();
  const owner=AbortSignal.any([signal,AbortSignal.timeout(10000)]);
  const yahoo=new YahooFinance({suppressNotices:['yahooSurvey']});
  const result=await yahoo.chart(request.symbol,{period1:request.from,period2:request.to,interval:request.interval},{fetchOptions:{signal:owner}});
  owner.throwIfAborted();return qualifiedHistory(request,selectedSeries(request,result as ProviderResult),Date.now(),until);
}

export function qualifiedBars(value:MarketBarsRequest,raw:ProviderResult,now=Date.now(),until=now):MarketBars{
  const request=marketBarsRequest.parse(value),wide=request.fields!=='close',includeVolume=request.fields==='ohlcv';
  const {rows,missing,day,cutoff,note,zone,sessionBasis}=observations(request,raw,now,until,wide);
  const columns=['date',...(wide?['open','high','low']:[]),'close',...(includeVolume?['volume']:[])];
  const lines=rows.map(row=>[row.day,...row.prices,...(includeVolume?[row.volume??'']:[])].join(','));
  const events=raw.events?.splits||[];
  if(!Array.isArray(events)||events.length>256)throw Error('Check the provider split history before using this series.');
  const ratios=new Map<string,string>();
  const splits=events.flatMap(item=>{
    if(!(item?.date instanceof Date)||!Number.isFinite(item.date.getTime()))throw Error('The provider returned an undated split.');
    const date=day(item.date.getTime()/1000);
    if(date<request.from||date>=request.to||item.date.getTime()>=cutoff)return [];
    if(!good(item.numerator)||!good(item.denominator))throw Error('The provider returned an invalid split.');
    const ratio=item.numerator+':'+item.denominator;
    if(ratios.has(date)){
      if(ratios.get(date)!==ratio)throw Error('The provider returned conflicting split ratios.');
      return [];
    }
    ratios.set(date,ratio);
    return [{date,ratio}];
  });
  return {...request,source:'Yahoo Finance public history',currency:raw.meta?.currency||'Unknown',capturedAt:now,columns,
    exchangeTimezone:zone,sessionBasis,basis:'provider_close',
    rows:lines.join('\n'),count:rows.length,first:rows[0].day,last:rows.at(-1)!.day,missing,splits,
    note:note+' Missing counts unusable provider rows. No trading costs, slippage or tax included.'};
}
export async function readMarketBars(value:MarketBarsRequest,signal:AbortSignal,until?:number){
  const request=marketBarsRequest.parse(value);signal.throwIfAborted();
  const owner=AbortSignal.any([signal,AbortSignal.timeout(20000)]),yahoo=new YahooFinance({suppressNotices:['yahooSurvey']});
  const result=await yahoo.chart(request.symbol,{period1:request.from,period2:request.to,interval:request.interval,events:'split'},{fetchOptions:{signal:owner}});
  owner.throwIfAborted();return qualifiedBars(request,selectedSeries(request,result as ProviderResult),Date.now(),until);
}
