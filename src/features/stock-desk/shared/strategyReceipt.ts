import type {SimulationResult} from './strategySimulation';

const iso=(at:number)=>new Date(at*1000).toISOString().slice(0,10);
export const strategyProvider='Yahoo Finance daily price history';
const basis='Provider close · adjustment unconfirmed';

export type StrategySource={
  symbol:string; instrumentType:string; source:string; adjustment:string; retrievedAt:string;
  currency:string; exchangeTimezone:string; resolution:string; providerSymbol:string; providerInterval:string;
  from:number; start:number; to:number; count:number;
};
const fields=new Set(['symbol','instrumentType','source','adjustment','retrievedAt','currency','exchangeTimezone',
  'resolution','providerSymbol','providerInterval','from','start','to','count']);
export function matches(row:StrategySource,symbol:string){
  if(!row||typeof row!=='object'||Object.keys(row).some(key=>!fields.has(key)))return false;
  return row.symbol===symbol && row.providerSymbol===symbol && row.providerInterval==='1d' &&
    row.source===strategyProvider && row.adjustment===basis && row.resolution==='D' &&
    row.exchangeTimezone==='America/New_York' && row.currency==='USD' &&
    (row.instrumentType==='ETF'||row.instrumentType==='EQUITY') &&
    typeof row.retrievedAt==='string' && row.retrievedAt.length<=40 && Number.isFinite(Date.parse(row.retrievedAt));
}
/** A saved measurement is historical. Never acquire live candles to fill in
 * an old record or claim an exchange listing on the strength of a ticker. */
export function consistentSources(history:unknown,symbols:string[],result:SimulationResult,createdAt:number){
  if(!Array.isArray(history)||history.length!==symbols.length)return false;
  return history.every((r,i)=>r && matches(r,symbols[i]) && Date.parse(r.retrievedAt)<=createdAt &&
    [r.from,r.start,r.to,r.count].every(Number.isSafeInteger) && r.count>result.observations && r.count<=1500 &&
    r.from>0 && r.to<=253402300799 && r.from<r.start && r.start<=result.startTime && result.endTime<r.to &&
    r.from===history[0].from && r.start===history[0].start && r.to===history[0].to && r.count===history[0].count);
}
export function historyLabel(history?:StrategySource[]){
  if(!history?.length)return 'This older run has no per-instrument session receipt.';
  const first=history[0];
  return 'Daily USD · New York sessions · '+first.adjustment+'. Window '+iso(first.start)+' to '+iso(first.to)+
    ' (exclusive), warm-up from '+iso(first.from)+'. '+history.map(r=>r.symbol+' '+r.instrumentType+' · '+r.count+
    ' bars · retrieved '+r.retrievedAt).join(' · ');
}
