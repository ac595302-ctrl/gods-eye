import {z} from 'zod';
import crypto from 'node:crypto';
import type {IntelRuntimeStore} from '../../../platform/memory/server/intelRuntimeStore';
import {BoundedRetentionCache} from '../../../platform/cache/server/boundedRetentionCache';
import {closedPriceBars,closePassed,type HistoryPacket} from '../../stock-desk/shared/candleEvidence';
import {sessionClose,sessionDay} from '../../stock-desk/shared/chartIndicators';
import {isTradingDay,onOrBeforeTradingDay} from '../../stock-desk/shared/marketCalendar';
import type {HistoryRequest} from '../../stock-desk/server/quotes/historyOwner';
import {priceHistory,priceHistoryText,type PricePreview} from '../../../shared/priceHistory';
import {retain,type ListingDecisions} from './predictionEngine';
import {priceReceiptId,priceReceiptWitness} from './requiredPriceProof';
import {inferAlcoMic} from '../../stock-desk/ui/lib/canonicalMarket';

const selection=z.object({
 symbol:z.string().trim().toUpperCase().regex(/^[A-Z0-9.^=-]{1,24}$/).regex(/[A-Z0-9]/),
 currency:z.string().regex(/^[A-Z]{3}$/)
}).strict();
const commit=selection.extend({edition:z.string().regex(/^[0-9a-f]{64}$/),level:z.number().finite().positive(),
 horizon:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(day=>Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day)}).strict();
const fail=(message:string,statusCode=400)=>Object.assign(Error(message),{statusCode});
const digest=(value:unknown)=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const MINUTE=60_000,DAY=86_400_000;
export type PredictionHistoryReader=(query:HistoryRequest,signal:AbortSignal)=>Promise<HistoryPacket>;

function lastSession(at:number,symbol:string){
 const day=sessionDay(at/1000);
 const target=sessionClose(at/1000,symbol)*1000<=at?day:new Date(Date.parse(day)-DAY).toISOString().slice(0,10);
 return onOrBeforeTradingDay(target);
}

/** The renderer selects a level. Only a completed public chart read may supply
 * observations. Keep the exact closes briefly for commit without another read. */
export class PredictionPriceReceipts {
 private readonly previews:BoundedRetentionCache<PricePreview>;
 constructor(private readonly read?:PredictionHistoryReader,private readonly now:()=>number=Date.now){
  this.previews=new BoundedRetentionCache<PricePreview>({maxEntries:16,maxBytes:512*1024},entry=>entry.expiresAt,now);
 }
 async preview(raw:unknown,signal:AbortSignal):Promise<PricePreview>{
  const selected=selection.safeParse(raw);
  if(!selected.success)throw fail('Choose a symbol and its quoted currency.');
  if(!this.read)throw fail('Daily closes are unavailable.',503);
  const {symbol,currency}=selected.data,to=Math.floor(this.now()/MINUTE)*60,from=Math.floor((to-3*365*86400)/86400)*86400;
  const packet=await this.read({symbol,from,to,resolution:'D'},signal);
  signal.throwIfAborted();
  const at=this.now(),retrieved=Date.parse(packet.retrievedAt||'');
  if(packet.symbol!==symbol||packet.providerSymbol!==symbol||packet.providerInterval!=='1d'||packet.currency!==currency||packet.resolution!=='D'||packet.requestedFrom!==from||packet.requestedTo!==to||
     packet.exchangeTimezone!=='America/New_York'||!['EQUITY','ETF'].includes(packet.instrumentType||'')||
     !packet.source?.trim()||!Number.isFinite(retrieved)||retrieved>at||at-retrieved>5*MINUTE)
    throw fail('A matching daily price edition with a supported trading calendar is unavailable.',422);
  const mic=inferAlcoMic(packet.exchange,symbol);
  if(!['XNAS','XNYS','ARCX','XASE','XCBO','BATS'].includes(mic)||/-USD$/.test(symbol))
    throw fail('A named US equity listing could not be confirmed.',422);
  const bars=closedPriceBars(packet,symbol,true,at);
  const latest=bars.at(-1);
  if(!latest||bars.length>2000||sessionDay(latest.time)!==lastSession(at,symbol)||
    bars.some(row=>sessionDay(row.time)!==new Date(row.time*1000).toISOString().slice(0,10)))
    throw fail('The latest completed session could not be verified.',422);
  const data={symbol,currency,source:packet.source,retrievedAt:packet.retrievedAt!,exchange:packet.exchange,zone:packet.exchangeTimezone,calendar:'us-equity' as const,mic,
    adjustment:packet.adjustment,from,to,times:bars.map(row=>row.time),closes:bars.map(row=>row.close)};
  const closeToday=sessionClose(at/1000,symbol)*1000;
  const expiresAt=isTradingDay(sessionDay(at/1000))&&at<closeToday?Math.min(retrieved+5*MINUTE,closeToday):retrieved+5*MINUTE;
  const edition=digest(data),value={...data,edition,expiresAt};
  this.previews.set(edition,value);
  if(!this.previews.get(edition))throw fail('The price edition is no longer active.',409);
  return value;
 }
 keep(store:IntelRuntimeStore,raw:unknown,listings?:ListingDecisions){
  const parsed=commit.safeParse(raw);
  if(!parsed.success)throw fail('Select an exact price edition, level and settle date.');
  const {symbol,currency,edition,level,horizon}=parsed.data,proof=this.previews.get(edition),at=this.now();
  if(!proof||proof.symbol!==symbol||proof.currency!==currency||proof.expiresAt<=at||
     closePassed(symbol,Date.parse(proof.retrievedAt),at)||lastSession(at,symbol)!==sessionDay(proof.times.at(-1)!))
    throw fail('Refresh the daily closes before using them.',409);
  const measured=priceHistory({...proof,level,horizon});
  if(!measured||Date.parse(horizon)+DAY<=at||!Number.isFinite(measured.neededMove)||!Number.isFinite(measured.yearlyVolatility))
    throw fail('The measured history does not support that level or settle date.',422);
  const listing=listings?.(symbol);
  if(listing?.status!=='reviewed'||listing.mic!==proof.mic||listing.currency!==currency)
    throw fail('Review the matching listing in Stock Desk before using this calculation.',409);
  const id=priceReceiptId(parsed.data),text=priceHistoryText(measured);
  const saved=retain(store,{id,type:'price_history',record:'calculation_receipt',
   title:'Price history of '+symbol+' for a close above '+level+' '+currency+' by '+horizon,
   data:{kind:'price_history',summary:text,measured,edition,requested:{from:proof.from,to:proof.to,resolution:'D'},
     exchange:proof.exchange,zone:proof.zone,mic:proof.mic,adjustment:proof.adjustment,basis:'operator-selected threshold, provider closes'},
   parents:[],labels:['Predictions','Price history',symbol],timestamp:Date.parse(proof.retrievedAt),modelsMayRead:true});
  if(!saved.objectId)throw fail('No calculation receipt was committed.',409);
  const receipt=priceReceiptWitness(store,saved.objectId,parsed.data,new Date(at),listings).proof;
  return {recordId:saved.objectId,edition,text,measured,receipt};
 }
}
