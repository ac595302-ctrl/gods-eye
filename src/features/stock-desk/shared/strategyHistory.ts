import {technicalHistory, type HistoryPacket} from './candleEvidence';
import {sessionClose,sessionDay} from './chartIndicators';
import {isTradingDay} from './marketCalendar';
import {requireStrategySessions} from './strategySessions';
import type {SimulationResult} from './strategySimulation';

import {matches,type StrategySource} from './strategyReceipt';
const DAY=86_400;
const iso=(at:number)=>new Date(at*1000).toISOString().slice(0,10);
/** Daily requests use UTC date boundaries enclosing the corresponding NY
 * opens. End is exclusive. A pre-close read cannot include today's candle. */
export function strategyWindow(months:number, warmup:number, now=Date.now()){
  if(!Number.isFinite(now)||now<=0||!Number.isSafeInteger(months)||months<1||months>60||!Number.isSafeInteger(warmup)||warmup<1||warmup>301)
    throw Error('Check the history and warm-up periods before running.');
  const today=sessionDay(now/1000);
  const to=Date.parse(today)/1000+(isTradingDay(today)&&sessionClose(now/1000,'')*1000<=now?DAY:0);
  const end=new Date(to*1000), year=end.getUTCFullYear(), month=end.getUTCMonth()-months;
  const start=Date.UTC(year,month,Math.min(end.getUTCDate(),new Date(Date.UTC(year,month+1,0)).getUTCDate()))/1000;
  let from=start, left=warmup;
  while(left && start-from<650*DAY){
    from-=DAY;
    if(isTradingDay(iso(from)))left--;
  }
  if(left)throw Error('Unable to establish a complete warm-up.');
  // The simulation owners cap each input at 1,500 rows, including warm-up.
  if((to-from)/DAY>1500){
    let count=warmup;
    for(let at=start;at<to;at+=DAY)if(isTradingDay(iso(at))&&++count>1500)
      throw Error('History plus warm-up exceeds 1,500 trading sessions. Choose a shorter period or lookback.');
  }
  return {from,start,to};
}

export function strategyHistory(raw:HistoryPacket,symbol:string,range:ReturnType<typeof strategyWindow>,now=Date.now()){
  if(raw.requestedFrom!==range.from||raw.requestedTo!==range.to || !raw.instrumentType || !raw.source ||
    !raw.retrievedAt || !raw.currency || !raw.adjustment || !raw.exchangeTimezone || !raw.resolution ||
    !raw.providerSymbol || !raw.providerInterval || raw.symbol!==symbol)
    throw Error('The source did not confirm this instrument, interval and history window.');
  const rows=technicalHistory(raw);
  if(raw.t?.length!==rows.length||rows.some((row,index)=>raw.t?.[index]!==row.time))
    throw Error('Repeated or out-of-order daily observations cannot be measured.');
  const evidence:StrategySource={...range,symbol,providerSymbol:raw.providerSymbol,providerInterval:raw.providerInterval,
    source:raw.source,instrumentType:raw.instrumentType,adjustment:raw.adjustment,resolution:raw.resolution,
    retrievedAt:raw.retrievedAt,currency:raw.currency,exchangeTimezone:raw.exchangeTimezone,count:rows.length};
  if(!matches(evidence,symbol)||Date.parse(evidence.retrievedAt)>now)
    throw Error('Choose a confirmed US stock or ETF with daily USD prices and a New York session calendar.');
  requireStrategySessions(rows,evidence,symbol,Math.min(now,Date.parse(evidence.retrievedAt)),
    {from:iso(range.from),to:iso(range.to)});
  return {rows,evidence};
}

/** A simulation cannot silently move its window to fit a short history. */
export function verifyMeasurement(value:SimulationResult,rows:readonly {time:number}[],start:number){
  const first=rows.findIndex(row=>row.time>=start);
  if(first<0 || value.startTime!==rows[first].time || value.endTime!==rows.at(-1)?.time ||
    value.observations!==rows.length-first || value.curve.length!==value.observations ||
    value.curve.some((p,i)=>p.time!==rows[first+i].time||!Number.isFinite(p.equity)||!Number.isFinite(p.benchmark)) ||
    ![value.returnPct,value.benchmarkPct,value.costs,value.maxDrawdownPct].every(Number.isFinite) ||
    value.trades.some(t=>![t.entryPrice,t.exitPrice,t.netPnl].every(Number.isFinite)))
    throw Error('This experiment did not produce a complete, finite result over the selected sessions.');
}
