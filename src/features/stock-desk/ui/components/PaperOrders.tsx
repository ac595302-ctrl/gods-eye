import { useState, type FormEvent } from 'react';
import { SectionHead } from '../../../../shared/ui/hubParts';
import type { PaperAccount } from '../../shared/paperLedger';
import { money, shares } from '../lib/portfolioWords';

export interface PaperTicket { symbol: string; side: 'buy' | 'sell'; quantity: string; fee: string }
/** The paper account's order form, its orders and a fresh start. Nothing here reaches a broker or a market. */
export function PaperOrders({ account, ticket, placing, onTicket, onPlace, onCancel, onNew }: {
  account: PaperAccount; ticket: PaperTicket; placing: boolean; onTicket(next: PaperTicket): void; onPlace(event: FormEvent): void; onCancel(id: string): void; onNew(cash: string): boolean;
}) {
  const [fresh, setFresh] = useState(false), [cash, setCash] = useState('');
  const [page, setPage] = useState(0);
  const [waiting,setWaiting] = useState(false);
  const orders = waiting ? account.trades.filter(item => item.status === 'pending') : account.trades;
  const size=30, current=Math.min(page,Math.max(0,Math.ceil(orders.length/size)-1));
  const end = orders.length-current*size;
  return <section aria-label="Paper orders">
    <SectionHead title="Paper orders">
      {!fresh && <button type="button" className="ge-btn ge-btn-small" onClick={() => setFresh(true)}>New account</button>}</SectionHead>
    <div className="ge-card desk-orders">
      {fresh && <form className="desk-order-form" aria-label="New paper account" onSubmit={(event) => { event.preventDefault(); if (onNew(cash)) { setFresh(false); setCash(''); } }}>
        <label>Starting cash for the new account<span className="ge-field"><input placeholder="100,000" inputMode="decimal" value={cash} onChange={(event) => setCash(event.target.value)} /></span></label>
        <button type="submit" className="ge-btn ge-btn-danger">Start new account</button><button type="button" className="ge-btn" onClick={() => setFresh(false)}>Keep this account</button>
        <p>A new account replaces {account.trades.length === 1 ? 'the order' : `the ${account.trades.length} orders`} of this one.</p></form>}
      <form className="desk-order-form" aria-label="Paper order" onSubmit={onPlace}>
        <span className="desk-sides" role="radiogroup" aria-label="Side">{(['buy', 'sell'] as const).map((side) => <button key={side} type="button" role="radio" className="ge-tab" aria-checked={ticket.side === side} aria-pressed={ticket.side === side} data-side={side} tabIndex={ticket.side === side ? 0 : -1} onClick={() => onTicket({ ...ticket, side })}
          onKeyDown={(event) => { if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); const next = ticket.side === 'buy' ? 'sell' : 'buy'; onTicket({ ...ticket, side: next }); (event.currentTarget.parentElement?.querySelector(`[data-side=${next}]`) as HTMLElement | null)?.focus(); } }}>{side === 'buy' ? 'Buy' : 'Sell'}</button>)}</span>
        <label>Ticker<span className="ge-field"><input value={ticket.symbol} maxLength={24} autoComplete="off" spellCheck={false} onChange={(event) => onTicket({ ...ticket, symbol: event.target.value.toUpperCase() })} /></span></label>
        <label>Shares<span className="ge-field"><input inputMode="decimal" value={ticket.quantity} onChange={(event) => onTicket({ ...ticket, quantity: event.target.value })} /></span></label>
        <label>Fee, in dollars<span className="ge-field"><input inputMode="decimal" value={ticket.fee} onChange={(event) => onTicket({ ...ticket, fee: event.target.value })} /></span></label>
        <button type="submit" className="ge-btn ge-btn-primary" disabled={placing}>{placing ? 'Reading the price…' : 'Place paper order'}</button>
      </form>
      <p>Simulated: no order is sent to any broker or market. A fill uses the real-time last price that the desk read at that moment, with no slippage.</p>
      {(account.trades.length > size || waiting) && <div className="desk-list-page">
        <button type="button" className="ge-btn" aria-pressed={waiting} onClick={()=>{setWaiting(!waiting);setPage(0);}}>Pending only</button>
        <button type="button" className="ge-btn" aria-label="Newer orders" disabled={!current} onClick={()=>setPage(current-1)}>‹</button>
        <span>{orders.length ? `${current*size+1}–${Math.min((current+1)*size,orders.length)} of ${orders.length}` : 'No matches'}</span>
        <button type="button" className="ge-btn" aria-label="Older orders" disabled={end<=size} onClick={()=>setPage(current+1)}>›</button>
      </div>}
      {orders.length ? <ul className="desk-order-list" aria-label="Orders">{orders.slice(Math.max(0,end-size),end).reverse().map((trade) => <li key={trade.id} data-status={trade.status}>
        <span><strong>{trade.side === 'buy' ? 'Buy' : 'Sell'} {shares(trade.quantity)} of {trade.symbol}</strong><small>{new Date(trade.placedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{trade.fee ? `, fee ${money(trade.fee)}` : ''}{trade.reason ? `, ${trade.reason}` : ''}</small></span>
        <span><strong>{trade.status === 'filled' ? 'Filled' : trade.status === 'pending' ? 'Pending' : 'Cancelled'}</strong>{trade.fill && <small>{money(trade.fill.price)} at {new Date(trade.fill.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}, {trade.fill.source}</small>}</span>
        {trade.status === 'pending' && <button type="button" className="ge-btn ge-btn-small" onClick={() => onCancel(trade.id)}>Cancel</button>}</li>)}</ul> : <p>{waiting ? 'No pending orders.' : 'No paper orders yet.'}</p>}
    </div>
  </section>;
}
