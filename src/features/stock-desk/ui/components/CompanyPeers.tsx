import { noJson } from '../../../../shared/noJson';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Target, X } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { useStockListMemory } from '../lib/stockListsMemory';
import { retainMarketRead } from '../lib/retainMarketReads';
import './stockAnalysis.css';

type PeerQuote = { symbol: string; name: string; currency?: string; exchange?: string; price?: number; changePercent?: number; marketCap?: number; trailingPE?: number; forwardPE?: number; priceToBook?: number };
type Peers = { symbol: string; related: string[]; added: string[]; rows: PeerQuote[]; missing: string[]; profile: { industry?: string; sector?: string; officers: Array<{ name: string; title: string }> } | null; source: string; retrievedAt: string };
type PeerList = { symbol: string; peers: string[] };
const STORAGE_KEY = 'alco_peer_lists', SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/, MAX_PEERS = 12;

const readLists = (): PeerList[] => { try { const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); return Array.isArray(value) ? value : []; } catch { return []; } };
const number = (value: number | undefined, digits = 2) => value === undefined ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });
const price = (row: PeerQuote) => row.price === undefined ? '—' : `${number(row.price)}${row.currency ? ' ' + row.currency : ''}`;
const cap = (row: PeerQuote) => row.marketCap === undefined ? '—' : `${new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(row.marketCap)}${row.currency ? ' ' + row.currency : ''}`;
const change = (value: number | undefined) => value === undefined ? '—' : `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;

/** A company's peers beside its own figures (F-331): the symbols the provider relates to it, plus peers the operator
 * adds (kept in Unified Memory as a Stock Desk list). Every value is the provider's quote in its own currency; nothing
 * is converted or ranked. Missing values stay missing. The provider's officers list, which comes in the same answer, is
 * a card of its own in `officersHost`: with the peers it made one side of the page end far below the other. */
export default function CompanyPeers({ symbol, officersHost, onSelectAsset, onSendToStrategies }: { symbol: string; officersHost: HTMLElement; onSelectAsset?(symbol: string): void; onSendToStrategies?(symbols: string[]): void }) {
  const [lists, setLists] = useState<PeerList[]>(readLists), [data, setData] = useState<Peers | null>(null), [problem, setProblem] = useState(''), [draft, setDraft] = useState(''), [loading, setLoading] = useState(true);
  useStockListMemory('peer-lists', lists, items => { const next = items as PeerList[]; try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* shown from Memory */ } setLists(next); }, STORAGE_KEY);
  const added = useMemo(() => lists.find(item => item.symbol === symbol)?.peers || [], [lists, symbol]);
  const addedKey = added.join(',');
  useEffect(() => {
    const owner = new AbortController();
    setLoading(true); setProblem('');
    const query = addedKey ? '?with=' + encodeURIComponent(addedKey) : '';
    fetch('/api/stock-desk/peers/' + encodeURIComponent(symbol) + query, { signal: owner.signal, credentials: 'same-origin' })
      .then(async response => { const value = await response.json().catch(noJson); if (!response.ok || !Array.isArray(value.rows)) throw Error(value.error || 'Peer quotes are unavailable. Retry to check.'); return value as Peers; })
      .then(value => {
        if (owner.signal.aborted) return;
        setData(value);
        // The peer quotes are kept in Unified Memory as they came, by the market-read owner; no further provider call.
        retainMarketRead('/stock-desk/peers/' + symbol + (addedKey ? '?with=' + addedKey : ''), value);
      })
      .catch(reason => { if (!owner.signal.aborted) { setData(null); setProblem(reason instanceof Error ? reason.message : 'Peer quotes are unavailable.'); } })
      .finally(() => { if (!owner.signal.aborted) setLoading(false); });
    return () => owner.abort();
  }, [symbol, addedKey]);
  const save = (peers: string[]) => {
    const next = [...lists.filter(item => item.symbol !== symbol), ...(peers.length ? [{ symbol, peers }] : [])].slice(-200);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* Memory keeps the list */ }
    setLists(next);
  };
  const add = () => {
    const peer = draft.trim().toUpperCase();
    if (!SYMBOL.test(peer)) { setProblem('Enter a valid market symbol.'); return; }
    if (peer === symbol || added.includes(peer) || data?.related.includes(peer)) { setDraft(''); return; }
    if (added.length >= MAX_PEERS) { setProblem(`A peer table keeps ${MAX_PEERS} added peers.`); return; }
    save([...added, peer]); setDraft('');
  };
  const rows = data?.rows || [], kind = (row: PeerQuote) => row.symbol === symbol ? 'This company' : added.includes(row.symbol) ? 'Added by you' : 'Related';
  const officers = data?.profile?.officers || [];
  return <><Card className="liquid-glass stock-peers overflow-hidden rounded-3xl" aria-label="Peers">
    <CardHeader className="stock-analysis-head">
      <CardTitle>Peers</CardTitle>
      <small>{data ? `${data.source} · ${new Date(data.retrievedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : 'Yahoo Finance'}</small>
    </CardHeader>
    <CardContent className="space-y-3 p-4">
      <p className="stock-analysis-line">{data?.profile?.industry ? `${data.profile.industry}${data.profile.sector ? ', in ' + data.profile.sector : ''}. ` : ''}Related symbols are the ones the provider links to {symbol}; they are not a checked industry list. Add the peers you compare against.</p>
      {loading && !data && <p className="stock-analysis-note" role="status">Reading peer quotes…</p>}
      {problem && <p className="stock-analysis-note" role="alert">{problem}</p>}
      {rows.length > 0 && <div className="stock-peers-scroll" role="region" aria-label="Peer figures" tabIndex={0}><table className="stock-analysis-table stock-peers-table" role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col">Company</th><th scope="col">Price</th><th scope="col">Day</th><th scope="col">Market value</th><th scope="col">P/E trailing</th><th scope="col">P/E forward</th><th scope="col">Price to book</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody role="rowgroup">{rows.map(row => <tr key={row.symbol} role="row" data-subject={row.symbol === symbol || undefined}>
          <th scope="row" role="rowheader">{row.symbol === symbol || !onSelectAsset ? <strong>{row.symbol}</strong> : <button type="button" className="stock-peers-open" onClick={() => onSelectAsset(row.symbol)}>{row.symbol}</button>}<span>{row.name}</span><small>{kind(row)}{row.exchange ? ' · ' + row.exchange : ''}</small></th>
          <td role="cell" data-label="Price">{price(row)}</td>
          <td role="cell" data-label="Day" data-tone={row.changePercent === undefined ? undefined : row.changePercent >= 0 ? 'up' : 'down'}>{change(row.changePercent)}</td>
          <td role="cell" data-label="Market value">{cap(row)}</td><td role="cell" data-label="P/E trailing">{number(row.trailingPE, 1)}</td><td role="cell" data-label="P/E forward">{number(row.forwardPE, 1)}</td><td role="cell" data-label="Price to book">{number(row.priceToBook, 1)}</td>
          <td role="cell">{added.includes(row.symbol) && <button type="button" className="stock-peers-remove" aria-label={`Remove ${row.symbol} from peers`} onClick={() => save(added.filter(item => item !== row.symbol))}><X size={13} aria-hidden="true"/></button>}</td>
        </tr>)}</tbody>
      </table></div>}
      {data && data.missing.length > 0 && <p className="stock-analysis-note">No quote from the provider for {data.missing.join(', ')}.{data.missing.some(item => added.includes(item)) ? ' Check the symbol, or remove it.' : ''}</p>}
      {data && added.filter(item => data.missing.includes(item)).map(item => <button key={item} type="button" className="stock-peers-chip" onClick={() => save(added.filter(peer => peer !== item))}><X size={12} aria-hidden="true"/>Remove {item}</button>)}
      <p className="stock-analysis-note">Values are each company's own quote and currency; they are not converted. A missing value is shown as —.</p>
      <div className="stock-peers-actions">
        <form className="stock-inline-form" onSubmit={event => { event.preventDefault(); add(); }}>
          <input aria-label="Add a peer symbol" placeholder="Add a peer" value={draft} maxLength={24} autoCapitalize="characters" spellCheck={false} onChange={event => setDraft(event.target.value)}/>
          <button type="submit" className="stock-action" disabled={!draft.trim()}><Plus size={14} aria-hidden="true"/>Add</button>
        </form>
        {onSendToStrategies && rows.length > 1 && <button type="button" className="stock-action" onClick={() => onSendToStrategies(rows.map(row => row.symbol).slice(0, 8))}><Target size={14} aria-hidden="true"/>Test these in Strategies</button>}
      </div>
    </CardContent>
  </Card>
  {officers.length > 0 && createPortal(<Card className="liquid-glass stock-analysis overflow-hidden rounded-3xl" aria-label={`Who runs ${symbol}`}>
    <CardHeader className="stock-analysis-head"><CardTitle>Who runs it</CardTitle><small>As the provider lists</small></CardHeader>
    <CardContent className="stock-peers-officers p-4"><ul>{officers.map(officer => <li key={officer.name + officer.title}><strong>{officer.name}</strong><span>{officer.title}</span></li>)}</ul></CardContent>
  </Card>, officersHost)}</>;
}
