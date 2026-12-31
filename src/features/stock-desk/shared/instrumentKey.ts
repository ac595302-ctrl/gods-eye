import type {AlcoAssetClass} from '../../../types/alcoMarket';
import {inferAlcoMic} from '../ui/lib/canonicalMarket';

/** One typed instrument key, shared by the market store and anything that keeps work about an instrument.
 * A listing with a known MIC is identified by asset class, MIC, symbol and currency. Without a MIC, the provider
 * namespace stays in the key, so the same ticker from two providers is never assumed to be one instrument. */
export type InstrumentKeyParts={symbol:string;mic:string;assetClass:AlcoAssetClass;currency:string;providerNamespace?:string};
export const normalizeInstrumentSymbol=(value:string)=>value.trim().toUpperCase().replace(/\s+/g,'');
export function instrumentKey(parts:InstrumentKeyParts){
 const symbol=normalizeInstrumentSymbol(parts.symbol),mic=parts.mic.trim().toUpperCase(),currency=parts.currency.trim().toUpperCase();
 if(mic==='XXXX'){
  const namespace=String(parts.providerNamespace||'application:stock-desk').trim().toLowerCase();
  if(!/^[a-z0-9_.:-]{1,120}$/.test(namespace))throw new Error('An unresolved listing requires a valid provider namespace.');
  return ['unresolved',namespace,parts.assetClass,symbol,currency].join(':');
 }
 return [parts.assetClass,mic,symbol,currency].join(':');
}

const QUOTE_TYPES:Record<string,AlcoAssetClass>={EQUITY:'equity',ETF:'etf',MUTUALFUND:'fund',INDEX:'index',OPTION:'option',FUTURE:'future',CURRENCY:'forex',CRYPTOCURRENCY:'crypto',BOND:'bond'};
export type TypedInstrument=InstrumentKeyParts&{key:string;exchangeLabel:string};
/** The instrument a provider's quote describes. The company that issues it is a separate entity, never this key. */
export function instrumentFromQuote({symbol,exchange,quoteType,currency,providerNamespace}:{symbol:string;exchange?:string;quoteType?:string;currency?:string;providerNamespace:string}):TypedInstrument{
 const assetClass=QUOTE_TYPES[String(quoteType||'').toUpperCase()]||'other',mic=inferAlcoMic(exchange,symbol);
 const parts:InstrumentKeyParts={symbol:normalizeInstrumentSymbol(symbol),mic,assetClass,currency:(currency||'UNKNOWN').toUpperCase(),providerNamespace};
 return {...parts,key:instrumentKey(parts),exchangeLabel:String(exchange||'')};
}
