import {hasMove} from '../lib/marketBreadth';
import React,{useMemo} from 'react';
import type {Quote} from '../lib/api';
import {marketHeatmap} from '../lib/marketHeatmap';
import {formatQuoteMove,getQuoteDisplayStatus} from '../lib/quoteStatus';
export default function MarketHeatmap({rows,onSelect}:{rows:{symbol:string;quote?:Quote}[];onSelect(symbol:string):void}){
 const layout=useMemo(()=>marketHeatmap(rows.map(row=>({symbol:row.symbol,volume:hasMove(row.quote)?row.quote.v:undefined}))),[rows]);
 const bySymbol=new Map(rows.map(row=>[row.symbol,row.quote]));
 return <div className="stock-heatmap-wrap"><div className="stock-heatmap-caption"><span>{layout.weighted?'Size: reported volume':'Size: equal · volume incomplete'}</span><span>Color: daily change</span></div><div className="stock-heatmap" role="group" aria-label="Market movers heatmap">{layout.cells.map(cell=>{const quote=bySymbol.get(cell.symbol),move=formatQuoteMove(hasMove(quote)?quote.dp:undefined),status=getQuoteDisplayStatus(quote);return <button type="button" key={cell.symbol} aria-label={`Chart ${cell.symbol}, ${move.label}`} onClick={()=>onSelect(cell.symbol)} data-tone={move.tone} title={`${cell.symbol} · ${quote?.name||'Quote pending'} · ${move.label} · ${status.label}`} style={{left:cell.x+'%',top:cell.y+'%',width:cell.width+'%',height:cell.height+'%',opacity:move.value===null?.55:.72+Math.min(Math.abs(move.value),5)*.056}}><strong>{cell.symbol}</strong><span>{move.label}</span></button>;})}</div><p className="stock-heatmap-note">{rows.length} instruments in this selection. Select a tile to inspect its chart.</p></div>;
}
