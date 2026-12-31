import {hasMove} from '../lib/marketBreadth';
import React from 'react';
import type {Quote} from '../lib/api';
import {formatQuoteMove,QUOTE_MOVE_TONE_CLASS} from '../lib/quoteStatus';
import AssetIdentity from './AssetIdentity';

/** Reuses visible quotes; no timers, requests or inferred portfolio exposure. */
export default function MarketPulse({symbols,quotes,activeSymbol,onSelect}:{symbols:string[];quotes:Record<string,Quote>;activeSymbol:string;onSelect(symbol:string):void}){
  const rows=[...new Set(symbols)].slice(0,18).flatMap(symbol=>hasMove(quotes[symbol])?[{symbol,quote:quotes[symbol]}]:[]);
  const up=rows.filter(row=>row.quote.dp>0).length,down=rows.filter(row=>row.quote.dp<0).length,flat=rows.length-up-down;
  const scale=Math.max(1,...rows.map(row=>Math.abs(row.quote.dp)));
  return <section className="stock-surface stock-market-pulse" aria-label="Watchlist market pulse">
    <header><h3>Your watchlist today</h3></header>
    {rows.length?<><div className="stock-breadth-track" role="img" aria-label={`${up} advancing, ${down} declining, ${flat} unchanged`}><i data-tone="up" style={{flex:up}}/><i data-tone="neutral" style={{flex:flat}}/><i data-tone="down" style={{flex:down}}/></div><div className="stock-breadth-labels"><span>{up} advancing</span><span>{down} declining</span></div>
      <div className="stock-pulse-rows">{rows.slice().sort((a,b)=>b.quote.dp-a.quote.dp).map(({symbol,quote})=><button type="button" key={symbol} aria-label={`Chart ${symbol} from watchlist pulse`} aria-pressed={symbol===activeSymbol} onClick={()=>onSelect(symbol)}><AssetIdentity symbol={symbol}/><strong>{symbol}</strong><span className="stock-pulse-bar"><i data-tone={quote.dp>=0?'up':'down'} style={{width:`${Math.abs(quote.dp)/scale*100}%`}}/></span><b className={QUOTE_MOVE_TONE_CLASS[formatQuoteMove(quote.dp).tone]}>{formatQuoteMove(quote.dp).label}</b></button>)}</div></>:<p className="stock-empty">Add instruments to your watchlist to compare their daily moves.</p>}
    <footer>Daily changes in your selection, not the whole market.</footer>
  </section>;
}
