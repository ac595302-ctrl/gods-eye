import {z} from 'zod';
import {researchMarketSymbol} from '../../../shared/researchMarket';
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value=>{const time=Date.parse(value+'T00:00:00Z');return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;});
export const marketHistoryRequest=z.object({symbol:researchMarketSymbol,from:day,to:day,interval:z.enum(['1d','1wk']).default('1wk')}).strict().refine(value=>{
  const span=Date.parse(value.to)-Date.parse(value.from);return span>0&&span<=5*366*86400000&&(value.interval!=='1d'||span<=366*86400000);
},{message:'Use a positive range up to five years; daily history is limited to one year.'});
export type MarketHistoryRequest=z.infer<typeof marketHistoryRequest>;
export const marketHistorySchema=z.object({symbol:researchMarketSymbol,citationId:z.string().max(256).optional(),from:day,to:day,interval:z.enum(['1d','1wk']),source:z.string().max(200),currency:z.string().max(12),exchangeTimezone:z.string().min(1).max(80).optional(),sessionBasis:z.enum(['ny_equity','local_day']).optional(),capturedAt:z.number().finite(),basis:z.enum(['provider_close','unadjusted_close']),points:z.array(z.object({time:z.number().int().positive(),close:z.number().finite().positive(),volume:z.number().finite().nonnegative().optional()}).strict()).min(1).max(260),note:z.string().max(600)}).strict();
export type MarketHistory=z.infer<typeof marketHistorySchema>;

/** Long price history for measurements (a back-test, a volatility, a drawdown): up to twelve years of daily bars with open,
 * high and low. The chart history above stays one year of closes, the size a drawing needs. Before 26 Dec 2026 a multi-year
 * test had to be put together from one-year reads and ran out of the text budget. */
export const marketBarsRequest=z.object({symbol:researchMarketSymbol,from:day,to:day,interval:z.enum(['1d','1wk']).default('1d'),fields:z.enum(['close','ohlc','ohlcv']).default('ohlc')}).strict().refine(value=>{
  const span=Date.parse(value.to)-Date.parse(value.from);return span>0&&span<=12*366*86400000;
},{message:'Use a positive range up to twelve years.'});
export type MarketBarsRequest=z.infer<typeof marketBarsRequest>;
export interface MarketBars extends MarketBarsRequest {
  source:string;currency:string;capturedAt:number;columns:string[];
  exchangeTimezone:string;sessionBasis:'ny_equity'|'local_day';basis:MarketHistory['basis'];
  /** One line for each session, oldest first, in the order of `columns`. */ rows:string;
  count:number;first:string;last:string;/** Sessions the provider listed without a price. They are left out, not filled. */ missing:number;
  splits:Array<{date:string;ratio:string}>;note:string;
}
