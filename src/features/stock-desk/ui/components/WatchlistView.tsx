import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Bell, Download, ExternalLink, FileUp, Plus, SlidersHorizontal, Sparkles, Target, Trash2, Workflow, X } from 'lucide-react';
import { USE_IN_WORKFLOW, sendToWorkflow } from '../../../automation/runtime/flowEntry';
import { useKeptState } from '../../../../platform/keptState';
import AssetIdentity from './AssetIdentity';
import MarketChart from './MarketChart';
import { DeskPopover, MiniArea, OneField } from './DeskParts';
import { useQuoteMap } from './LiquidMarketWidgets';
import { ProvenanceChip } from './ProvenanceChip';
import { QuoteAlert } from './QuoteAlert';
import { getCompanyNews, getIssuerNews, getMarketAnalyses, mergeIssuerNews, noListingFound, type NewsArticle, type Quote } from '../lib/api';
import { downloadCsv } from '../lib/downloadCsv';
import { consensusLabel, type MarketAnalysisSnapshot } from '../lib/marketAnalysis';
import { priceText } from '../lib/marketNumbers';
import { marketResearchRequest, type MarketResearchRequest } from '../lib/marketResearchRequest';
import { quoteProvenance } from '../lib/provenance';
import { formatQuoteMove, getQuoteDisplayStatus, hasRealtimeQuote } from '../lib/quoteStatus';
import { useStockListMemory } from '../lib/stockListsMemory';
import { useDailyCloses } from '../lib/useDailyCloses';
import { normalizeWatchlistGroups, readWatchlistGroups, WATCHLIST_GROUPS_KEY, type WatchlistGroup } from '../lib/watchlistGroups';
import { readWatchCsv, sortWatch, startLayout, validWatchLayouts, watchCsv, watchRow, WATCH_COLUMN_IDS, WATCH_COLUMNS, WATCH_SORTS, type WatchColumn, type WatchLayout, type WatchRow, type WatchSort } from '../../shared/watchlistTable';

const LAYOUTS_KEY = 'stock_watchlist_columns_v1', MOST = 80, QUOTED = 64, SIX_MONTHS = 126;
const SYMBOL = /^[A-Z0-9.\-^=]{1,24}$/;
const readLayouts = (): WatchLayout[] => { try { return validWatchLayouts(JSON.parse(localStorage.getItem(LAYOUTS_KEY) || '[]')) || []; } catch { return []; } };
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const percent = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)}%`;

function quoteBasis(rows: Array<Quote | undefined>) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const label = getQuoteDisplayStatus(row).label;
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  if (counts.size === 1 && counts.has('Unavailable')) return 'No source gave a current price.';
  return Array.from(counts, ([label, count]) => `${label} ${count}`).join(' · ') + '.';
}
/** One chosen number of a row with its tone. A number that no source gave is a dash. */
function cell(row: WatchRow, column: Exclude<WatchColumn, 'line'>): { text: string; tone?: 'up' | 'down' } {
  const value = column === 'dayRange' ? undefined : row.numbers[column], { dayLow, dayHigh } = row.numbers;
  if (column === 'dayRange') return { text: dayLow !== undefined && dayHigh !== undefined ? `${priceText(dayLow)} to ${priceText(dayHigh)}` : '—' };
  if (value === undefined) return { text: '—' };
  if (column === 'volume') return { text: compact.format(value) };
  if (column === 'open' || column === 'prevClose') return { text: priceText(value) };
  if (column === 'belowHigh' || column === 'aboveLow') return { text: `${value.toFixed(1)}%` };
  return { text: percent(value), tone: value > 0 ? 'up' : value < 0 ? 'down' : undefined };
}

interface Facts { symbol: string; analysis?: MarketAnalysisSnapshot | null; stories?: NewsArticle[]; kept?: number; noStories?: boolean }
/** Analysts and stories of the open stock: source reads only, no model. */
function useFacts(symbol: string, name: string): Facts {
  const [facts, setFacts] = useKeptState<Facts>(`desk-facts:${symbol}`, { symbol });
  useEffect(() => {
    if (!symbol) return;
    const owner = new AbortController(), put = (part: Partial<Facts>) => { if (!owner.signal.aborted) setFacts((now) => now.symbol === symbol ? { ...now, ...part } : now); };
    void getMarketAnalyses([symbol]).then((rows) => put({ analysis: rows[symbol] || null })).catch(() => setFacts((now) => now.symbol === symbol && now.analysis === undefined ? { ...now, analysis: null } : now));
    const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
    void Promise.allSettled([getIssuerNews(symbol, name, owner.signal), getCompanyNews(symbol, day(7), day(0), owner.signal)]).then(([memory, feed]) => {
      const kept = memory.status === 'fulfilled' ? memory.value : undefined;
      // Neither could be read: what was seen here before stays.
      if (!kept && feed.status === 'rejected') { if (!owner.signal.aborted) setFacts((now) => now.symbol === symbol && !now.stories ? { ...now, stories: [], noStories: true } : now); return; }
      put({ kept: kept?.length, stories: mergeIssuerNews(kept || [], feed.status === 'fulfilled' ? feed.value : []).slice(0, 8), noStories: !kept && feed.status === 'rejected' });
    });
    return () => owner.abort();
  }, [symbol]); // eslint-disable-line react-hooks/exhaustive-deps -- the name only helps the first match
  return facts;
}

export function WatchlistView({ watchlist, onToggleWatchlist, onSelectAsset, onSendToStrategies, onResearch, onContext, linkedSymbol, onFocusSymbol }: {
  linkedSymbol?: string | null; onFocusSymbol?(symbol: string): void; watchlist: string[]; onToggleWatchlist(symbol: string): void; onSelectAsset(symbol: string): void; onSendToStrategies(symbols: string[]): void; onResearch(request: MarketResearchRequest): void; onContext?(request: MarketResearchRequest): void;
}) {
  const [groups, setGroups] = useState(readWatchlistGroups), [group, setGroup] = useState(''), [layouts, setLayouts] = useState(readLayouts), [filter, setFilter] = useState(''), [notice, setNotice] = useState<{ text: string; bad?: boolean; undo?(): void } | null>(null);
  const [active, setActive] = useState(linkedSymbol && watchlist.includes(linkedSymbol) ? linkedSymbol : watchlist[0] || ''), [found, setFound] = useState<{ symbols: string[]; unread: string[] } | null>(null), file = useRef<HTMLInputElement>(null);
  const listName = group || 'General', symbols = useMemo(() => group ? groups.find((item) => item.name === group)?.symbols || [] : watchlist, [watchlist, groups, group]);
  const layout = layouts.find((item) => item.list === group) || startLayout(group);

  // ---- The numbers: two requests of 32 at most for prices, daily closes a few at a time ----
  const firstSymbols = useMemo(() => symbols.slice(0, 32), [symbols]), moreSymbols = useMemo(() => symbols.slice(32, QUOTED), [symbols]);
  const first = useQuoteMap(firstSymbols, 90_000), more = useQuoteMap(moreSymbols, 90_000), quotes = useMemo<Record<string, Quote>>(() => ({ ...first.quotes, ...more.quotes }), [first.quotes, more.quotes]);
  const { closes, loading: linesLoading } = useDailyCloses(symbols);
  const rows = useMemo(() => sortWatch(symbols.map((symbol) => watchRow(symbol, quotes[symbol], closes[symbol])), layout.sortBy, layout.sortDir), [symbols, quotes, closes, layout.sortBy, layout.sortDir]);
  const wanted = filter.trim().toUpperCase(), shown = wanted ? rows.filter((row) => row.symbol.includes(wanted) || row.name.toUpperCase().includes(wanted)) : rows;
  const quote = quotes[active], facts = useFacts(active, quote?.name || '');

  useEffect(() => { if (active && !symbols.includes(active)) setActive(symbols[0] || ''); }, [symbols.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  // Linked workspace: a linked symbol on this list takes focus (a symbol not on it leaves the list as it is). Only the
  // operator's choice is reported back; a mirror effect looped linked desks without end (Fable review, 24 Nov 2026).
  useEffect(() => { if (linkedSymbol && symbols.includes(linkedSymbol)) setActive(linkedSymbol); }, [linkedSymbol]); // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (symbol: string) => { if (symbol === active) { setActive(''); return; } setActive(symbol); onFocusSymbol?.(symbol); };
  const openList = (name: string) => { setGroup(name); setFilter(''); setFound(null); setNotice(null); setActive((name ? groups.find((item) => item.name === name)?.symbols : watchlist)?.[0] || ''); };

  // ---- Saved on this device, kept in Memory ----
  useStockListMemory('watchlist-groups', groups, (items) => { const next = normalizeWatchlistGroups(items); try { localStorage.setItem(WATCHLIST_GROUPS_KEY, JSON.stringify(next)); } catch { /* shown from Memory */ } setGroups(next); }, WATCHLIST_GROUPS_KEY);
  useStockListMemory('watchlist-columns', layouts, (items) => { const next = validWatchLayouts(items); if (!next) return; try { localStorage.setItem(LAYOUTS_KEY, JSON.stringify(next)); } catch { /* shown from Memory */ } setLayouts(next); }, LAYOUTS_KEY);
  const changeGroups = (next: WatchlistGroup[]) => { const clean = normalizeWatchlistGroups(next); try { localStorage.setItem(WATCHLIST_GROUPS_KEY, JSON.stringify(clean)); setGroups(clean); return true; } catch { setNotice({ text: 'The lists could not be saved on this device.', bad: true }); return false; } };
  const changeLayout = (part: Partial<WatchLayout>) => keepLayouts([...layouts.filter((item) => item.list !== group), { ...layout, ...part }]);
  const add = (list: string[], words = true) => {
    const fresh = [...new Set(list)].filter((symbol) => !symbols.includes(symbol)), fit = fresh.slice(0, Math.max(0, MOST - symbols.length));
    if (fit.length) { if (group) { if (!changeGroups(groups.map((item) => item.name === group ? { ...item, symbols: [...item.symbols, ...fit] } : item))) return; } else fit.forEach(onToggleWatchlist); setActive(fit[0]); }
    if (words || fit.length < fresh.length) setNotice({ text: !fresh.length ? `${list.length === 1 ? `${list[0]} is` : 'All of them are'} already in ${listName}.` : `${fit.length === 1 ? fit[0] : fit.length ? `${fit.length} stocks` : 'Nothing'} added to ${listName}.${fit.length < fresh.length ? ` One list holds ${MOST}; ${fresh.length - fit.length} did not fit.` : ''}`, bad: fit.length < fresh.length });
  };
  // The add is instant; a ticker that the symbol search does not know is pointed out afterwards, with a way back.
  const general = useRef(watchlist); general.current = watchlist;
  const checkListed = async (names: string[]) => {
    const unknown: string[] = [];
    for (const symbol of names) if (await noListingFound(symbol)) unknown.push(symbol);
    if (!unknown.length) return;
    setNotice({ text: `No listing found for ${unknown.join(', ')}.`, bad: true, undo: () => {
      if (group) setGroups((now) => { const next = normalizeWatchlistGroups(now.map((item) => item.name === group ? { ...item, symbols: item.symbols.filter((value) => !unknown.includes(value)) } : item)); try { localStorage.setItem(WATCHLIST_GROUPS_KEY, JSON.stringify(next)); } catch { /* shown from Memory */ } return next; });
      else unknown.filter((symbol) => general.current.includes(symbol)).forEach(onToggleWatchlist);
      setNotice(null);
    } });
  };
  const remove = (symbol: string) => {
    const at = symbols.indexOf(symbol), undo = () => { if (group) setGroups((now) => { const next = normalizeWatchlistGroups(now.map((item) => item.name === group ? { ...item, symbols: [...item.symbols.slice(0, at), symbol, ...item.symbols.slice(at)] } : item)); localStorage.setItem(WATCHLIST_GROUPS_KEY, JSON.stringify(next)); return next; }); else onToggleWatchlist(symbol); setNotice(null); };
    if (group) changeGroups(groups.map((item) => item.name === group ? { ...item, symbols: item.symbols.filter((value) => value !== symbol) } : item)); else onToggleWatchlist(symbol);
    setNotice({ text: `${symbol} is no longer in ${listName}.`, undo });
  };
  const keepLayouts = (next: WatchLayout[]) => { try { localStorage.setItem(LAYOUTS_KEY, JSON.stringify(next)); } catch { /* kept for this view */ } setLayouts(next); };
  const removeGroup = () => {
    const gone = group, before = groups, looks = layouts;
    if (!changeGroups(groups.filter((item) => item.name !== gone))) return;
    keepLayouts(layouts.filter((item) => item.list !== gone)); openList('');
    setNotice({ text: `The group “${gone}” is removed. Other lists keep their stocks.`, undo: () => { changeGroups(before); keepLayouts(looks); setGroup(gone); setNotice(null); } });
  };

  const readFile = async (chosen: File | undefined) => { if (!chosen) return; const read = readWatchCsv(await chosen.text()); if ('error' in read) { setNotice({ text: read.error, bad: true }); return; } setNotice(null); setFound(read); };
  const save = () => downloadCsv(`watchlist-${listName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'list'}-${new Date().toISOString().slice(0, 10)}.csv`,
    watchCsv(listName, rows, { quoteFor: symbol => quoteProvenance(quotes[symbol]), closes: 'Daily closes of the chart source', exportedAt: new Date().toISOString() }));

  // ---- Ask AI: the list on view ----
  const research = useMemo(() => marketResearchRequest('Watchlist research · ' + listName, 'Compare this watchlist using dated public evidence. Verify headline relevance, quote freshness and analyst coverage; identify concentration risks and facts that would invalidate each thesis. Keep missing fields unknown. Propose reviewable screen/strategy criteria, not orders.', {
    group: listName, capturedAt: Date.now(), order: `${WATCH_SORTS[layout.sortBy]}, ${layout.sortDir === 'asc' ? 'lowest first' : 'highest first'}`, units: 'Prices in US dollars; changes in percent (2 is 2%).',
    stocks: rows.slice(0, 24).map((row) => ({ symbol: row.symbol, name: row.name || null, ...Object.fromEntries(Object.entries(row.numbers).map(([id, value]) => [id, Number(value!.toPrecision(6))])), priceKind: getQuoteDisplayStatus(quotes[row.symbol]).quality, priceReadAt: quotes[row.symbol]?.receivedAt ?? null, marketTimestamp: quotes[row.symbol]?.marketTimestamp ?? null })),
    focus: active || null, analyst: facts.analysis ? { source: facts.analysis.sourceSummary, consensus: consensusLabel(facts.analysis) } : null, storiesInMemory: facts.kept ?? null, headlines: (facts.stories || []).slice(0, 4).map((item) => ({ source: item.source, title: item.headline, url: item.url, datetime: item.datetime })),
  }, [active, ...symbols].filter(Boolean)), [listName, rows, quotes, active, facts, layout.sortBy, layout.sortDir, symbols]);
  useEffect(() => onContext?.(research), [research, onContext]);

  const extras = layout.columns.filter((id): id is Exclude<WatchColumn, 'line'> => id !== 'line'), line = layout.columns.includes('line');
  return <div className="desk-list desk-watch">
    <h1 className="sr-only">Watchlist</h1>
    <div className="desk-watch-bar">
      <nav aria-label="Watchlist groups">{[{ name: '', count: watchlist.length }, ...groups.map((item) => ({ name: item.name, count: item.symbols.length }))].map((item) => <button type="button" key={item.name} className="ge-tab" aria-pressed={group === item.name} title={`${item.count} ${item.count === 1 ? 'stock' : 'stocks'}`} onClick={() => openList(item.name)}>{item.name || 'General'}</button>)}
        <DeskPopover className="desk-chip desk-chip-add" label="New group" button={<><Plus size={15} strokeWidth={1.5} aria-hidden="true" />Group</>}>{(close) => <OneField label="Name of the group" placeholder="Semiconductors" maxLength={40} action="Make the group" onSend={(value) => {
          if (groups.some((item) => item.name.toLowerCase() === value.toLowerCase()) || value.toLowerCase() === 'general') return 'A list has this name already.';
          if (groups.length >= 24) return 'The desk holds 24 groups. Remove one first.';
          if (changeGroups([...groups, { name: value, symbols: [] }])) { setGroup(value); setActive(''); setNotice(null); close(); } return '';
        }} />}</DeskPopover></nav>
      <span className="desk-watch-tools">
        <DeskPopover className="ge-btn ge-btn-icon" label="Columns, order and file of this list" panelClass="desk-columns" button={<SlidersHorizontal strokeWidth={1.5} aria-hidden="true" />}>{(close) => <>
          <div className="desk-columns-top"><label>Order by<select value={layout.sortBy} onChange={(event) => changeLayout({ sortBy: event.target.value as WatchSort, sortDir: ['added', 'symbol', 'name'].includes(event.target.value) ? 'asc' : 'desc' })}>{(Object.keys(WATCH_SORTS) as WatchSort[]).map((id) => <option key={id} value={id}>{WATCH_SORTS[id]}</option>)}</select></label>
            <label>Direction<select value={layout.sortDir} onChange={(event) => changeLayout({ sortDir: event.target.value as 'asc' | 'desc' })}><option value="asc">{layout.sortBy === 'added' ? 'First added on top' : layout.sortBy === 'symbol' || layout.sortBy === 'name' ? 'A to Z' : 'Lowest first'}</option><option value="desc">{layout.sortBy === 'added' ? 'Last added on top' : layout.sortBy === 'symbol' || layout.sortBy === 'name' ? 'Z to A' : 'Highest first'}</option></select></label></div>
          <div className="desk-columns-list">{WATCH_COLUMN_IDS.map((id) => <label key={id} className="desk-check" title={WATCH_COLUMNS[id].help}><input type="checkbox" checked={layout.columns.includes(id)} onChange={(event) => changeLayout({ columns: event.target.checked ? WATCH_COLUMN_IDS.filter((item) => item === id || layout.columns.includes(item)) : layout.columns.filter((item) => item !== id) })} />{WATCH_COLUMNS[id].label}</label>)}</div>
          <div className="desk-menu-rows">
            <button type="button" className="desk-option" disabled={!symbols.length} onClick={() => { save(); close(); }}><Download size={16} strokeWidth={1.5} aria-hidden="true" /><span><strong>Download as CSV</strong></span></button>
            <button type="button" className="desk-option" onClick={() => { file.current?.click(); close(); }}><FileUp size={16} strokeWidth={1.5} aria-hidden="true" /><span><strong>Add stocks from a CSV file</strong></span></button>
            <button type="button" className="desk-option" disabled={!symbols.length} onClick={() => { onResearch(research); close(); }}><Sparkles size={16} strokeWidth={1.5} aria-hidden="true" /><span><strong>Ask about this list</strong></span></button>
            <button type="button" className="desk-option" disabled={!symbols.length} onClick={() => onSendToStrategies(rows.slice(0, 8).map((row) => row.symbol))}><Target size={16} strokeWidth={1.5} aria-hidden="true" /><span><strong>Test a strategy on {rows.length > 8 ? 'the first 8' : 'this list'}</strong></span></button>
            <button type="button" className="desk-option" disabled={!symbols.length} onClick={() => { void sendToWorkflow({ from: 'stocks', symbols: group ? symbols : [] }); close(); }}><Workflow size={16} strokeWidth={1.5} aria-hidden="true" /><span><strong>{USE_IN_WORKFLOW}</strong></span></button>
            {group && <button type="button" className="desk-option" onClick={() => { removeGroup(); close(); }}><Trash2 size={16} strokeWidth={1.5} aria-hidden="true" /><span><strong>Remove the group “{group}”</strong></span></button>}
          </div>
        </>}</DeskPopover>
        <DeskPopover label="Add a stock" button={<><Plus strokeWidth={1.5} aria-hidden="true" />Add a stock</>}>{(close) => <OneField label={`Ticker to add to ${listName}`} placeholder="AMD" maxLength={120} capitals action="Add" note="Several tickers: put a comma between them." onSend={(value) => {
          const names = value.toUpperCase().split(/[\s,;]+/).filter(Boolean), bad = names.filter((name) => !SYMBOL.test(name));
          if (bad.length) return `${bad.join(', ')} ${bad.length === 1 ? 'is not a ticker' : 'are not tickers'}.`;
          add(names, names.length > 1 || symbols.includes(names[0])); close();
          void checkListed([...new Set(names)].filter((name) => !symbols.includes(name)).slice(0, Math.max(0, MOST - symbols.length))); return '';
        }} />}</DeskPopover>
        <input ref={file} type="file" accept=".csv,.txt,text/csv,text/plain" hidden aria-label="CSV file with tickers" onChange={(event) => { void readFile(event.target.files?.[0]); event.target.value = ''; }} />
      </span>
    </div>
    {found && <section className="ge-card desk-found" aria-label="Stocks in the file"><p><strong>{found.symbols.length} {found.symbols.length === 1 ? 'ticker' : 'tickers'} in the file.</strong> {found.symbols.join(', ')}</p>
      {found.unread.length > 0 && <p>Not read as a ticker: {found.unread.join(', ')}</p>}
      <div><button type="button" className="ge-btn ge-btn-primary" disabled={!found.symbols.length} onClick={() => { add(found.symbols); setFound(null); }}>Add to {listName}</button><button type="button" className="ge-btn" onClick={() => setFound(null)}>Cancel</button></div></section>}
    {notice && <p className={`desk-note${notice.bad ? ' desk-error' : ''}`} role={notice.bad ? 'alert' : 'status'}><span>{notice.text}</span>{notice.undo && <button type="button" className="ge-btn ge-btn-small" onClick={notice.undo}>Undo</button>}<button type="button" className="desk-chip-x" aria-label="Close this note" onClick={() => setNotice(null)}><X size={14} strokeWidth={1.5} aria-hidden="true" /></button></p>}
    {symbols.length > 12 && <label className="ge-field desk-find"><span className="sr-only">Find in this list</span><input value={filter} maxLength={40} placeholder={`Find in ${symbols.length} stocks`} onChange={(event) => setFilter(event.target.value)} /></label>}
    {shown.length > 0 ? <ul className="ge-card desk-watch-list" aria-label={`Stocks in ${listName}`} data-wide={extras.length > 1 || undefined} data-open={shown.some((row) => row.symbol === active) || undefined} style={{ '--rows': shown.length, '--extras': extras.length } as CSSProperties}>
      {shown.map((row) => {
        const status = getQuoteDisplayStatus(quotes[row.symbol]);
        const move = formatQuoteMove(row.numbers.today), open = row.symbol === active, history = closes[row.symbol]?.slice(-SIX_MONTHS).map((item) => item.close) || [];
        return <li key={row.symbol} data-on={open || undefined}>
          <button type="button" className="desk-watch-row" data-line={line || undefined} aria-expanded={open} aria-label={`${row.symbol}${row.name ? `, ${row.name}` : ''}`} onClick={() => choose(row.symbol)}>
            <AssetIdentity symbol={row.symbol} /><span className="desk-watch-name"><strong>{row.symbol}</strong><small title={status.detail}>{status.label}{row.name ? ` · ${row.name}` : ''}</small></span>
            {line && <MiniArea values={history} label={history.length > 1 ? `${row.symbol}: daily closes from ${priceText(history[0])} to ${priceText(history.at(-1)!)}` : ''} />}
            {extras.length > 0 && <span className="desk-watch-extra">{extras.map((id) => { const value = cell(row, id); return <span key={id}><b data-tone={value.tone}>{value.text}</b><small>{WATCH_COLUMNS[id].head}</small></span>; })}</span>}
            <span className="desk-watch-price"><b>{row.numbers.price === undefined ? '—' : priceText(row.numbers.price)}</b><small data-tone={move.tone}>{move.label}</small></span>
          </button>
          {open && <OpenStock row={row} quote={quote} facts={facts} onOpen={() => onSelectAsset(row.symbol)} onAsk={() => onResearch({ ...research, title: `${row.symbol} · watchlist`, question: `What matters for ${row.symbol} now? Use dated public evidence, say what is missing, and name what would change the view.`, symbols: [row.symbol] })} onRemove={() => remove(row.symbol)} onNotice={(text) => setNotice({ text })} />}
        </li>;
      })}
      <li className="desk-watch-fill" aria-hidden="true" />
    </ul> : <p className="ge-card desk-empty">{wanted ? `No stock in ${listName} has “${filter.trim()}” in its ticker or name.` : `${listName} is empty. Add a stock, or add a CSV file from the menu beside it.`}</p>}
    {shown.length > 0 && <p className="desk-counts">{first.loading && !Object.keys(quotes).length ? 'Reading prices…' : quoteBasis(shown.map(row => quotes[row.symbol]))}{symbols.length > QUOTED ? ` The first ${QUOTED} stocks get prices.` : ''}{line ? linesLoading ? ' The lines are being read.' : ' The lines are daily closes of the last six months.' : ''}</p>}
  </div>;
}

/** The stock that is open in the list: its chart, three facts and what a person can do with it. */
function OpenStock({ row, quote, facts, onOpen, onAsk, onRemove, onNotice }: { row: WatchRow; quote?: Quote; facts: Facts; onOpen(): void; onAsk(): void; onRemove(): void; onNotice(text: string): void }) {
  const [stories, setStories] = useState(false), { price, dayLow, dayHigh, today } = row.numbers, move = formatQuoteMove(today), analysts = facts.analysis?.analystRatings.totalAnalysts;
  const rating = facts.analysis === undefined ? 'Not read yet' : facts.analysis?.analystRatings.consensusKey ? consensusLabel(facts.analysis) : 'No ratings';
  return <section className="desk-watch-open" aria-label={`${row.symbol} in detail`}>
    <header><AssetIdentity symbol={row.symbol} /><span className="desk-watch-title"><h2>{row.symbol}</h2><small>{row.name}{quote && <ProvenanceChip provenance={quoteProvenance(quote)} />}</small></span>
      <span className="desk-watch-big"><b>{price === undefined ? '—' : priceText(price)}</b><small data-tone={move.tone}>{move.label}</small></span></header>
    {price === undefined && !hasRealtimeQuote(row.symbol) && <p>No free real-time source has this symbol. The chart shows its daily history.</p>}
    <div className="desk-watch-chart"><MarketChart key={row.symbol} symbol={row.symbol} /></div>
    <div className="desk-tiles">
      <div className="ge-card-in"><small>Today’s range</small><strong>{dayLow !== undefined && dayHigh !== undefined ? `${priceText(dayLow)} to ${priceText(dayHigh)}` : 'Not given'}</strong></div>
      <div className="ge-card-in"><small>Analysts{analysts ? ` (${analysts})` : ''}</small><strong>{rating}</strong></div>
      {facts.stories?.length ? <button type="button" className="ge-card-in" aria-expanded={stories} onClick={() => setStories(!stories)}><small>In your Memory</small><strong>{facts.kept === undefined ? 'Not read' : facts.kept >= 30 ? '30 stories or more' : facts.kept === 1 ? '1 story' : `${facts.kept} stories`}</strong></button>
        : <div className="ge-card-in"><small>In your Memory</small><strong>{facts.stories ? facts.noStories ? 'Not read' : 'No stories' : 'Reading…'}</strong></div>}
    </div>
    {stories && <ul className="desk-stories" aria-label={`Stories about ${row.symbol}`}>{facts.stories!.map((item) => <li key={item.id || item.url}><a href={/^https?:\/\//.test(item.url) ? item.url : undefined} target="_blank" rel="noopener noreferrer"><span><strong>{item.headline}</strong><small>{[item.source, item.datetime ? new Date(item.datetime * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '', item.memory ? item.memory.match === 'named' ? 'in your Memory, found by name' : 'in your Memory' : 'news feed'].filter(Boolean).join(', ')}</small></span><ExternalLink size={14} strokeWidth={1.5} aria-hidden="true" /></a></li>)}</ul>}
    <div className="desk-actions"><button type="button" className="ge-btn ge-btn-primary" onClick={onOpen}>Open {row.symbol}</button>
      <DeskPopover label="Set an alert" button={<><Bell strokeWidth={1.5} aria-hidden="true" />Set an alert</>}>{(close) => <QuoteAlert symbol={row.symbol} price={price} onDone={(text) => { onNotice(text); close(); }} />}</DeskPopover>
      <button type="button" className="ge-btn" onClick={onAsk}><Sparkles strokeWidth={1.5} aria-hidden="true" />Ask about it</button>
      <button type="button" className="ge-btn ge-btn-icon" aria-label={`Remove ${row.symbol} from this list`} title={`Remove ${row.symbol} from this list`} onClick={onRemove}><Trash2 strokeWidth={1.5} aria-hidden="true" /></button></div>
  </section>;
}
