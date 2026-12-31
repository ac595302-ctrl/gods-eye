import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { stableHash } from '../../../../utils/stableHash';
import { FileUp, Plus, Sparkles, Trash2 } from 'lucide-react';
import { SectionHead } from '../../../../shared/ui/hubParts';
import AssetIdentity from './AssetIdentity';
import { DeskPopover } from './DeskParts';
import { LinePicture, shortDay } from './LinePicture';
import { usePortfolioQuotes } from '../lib/usePortfolioQuotes';
import { PORTFOLIO_BATCH } from '../lib/portfolioCycle';
import { PaperOrders, type PaperTicket } from './PaperOrders';
import { PortfolioRisk } from './PortfolioRisk';
import { PortfolioWhatIf, type TriedPosition } from './PortfolioWhatIf';
import { ProvenanceChip } from './ProvenanceChip';
import { getQuote } from '../lib/api';
import { dailyCloses, type DailyClose } from '../lib/dailyCloses';
import { formatQuoteMove, getQuoteDisplayStatus, hasRealtimeQuote } from '../lib/quoteStatus';
import { quoteProvenance } from '../lib/provenance';
import { MAX_HOLDINGS, parseHoldingsCsv, validHoldings, type Holding, type HoldingsImport } from '../lib/holdingsCsv';
import { useStockListMemory } from '../lib/stockListsMemory';
import { money, names, percent, shares, signedMoney, tone } from '../lib/portfolioWords';
import { marketResearchRequest, type MarketResearchRequest } from '../lib/marketResearchRequest';
import { MAX_CLOSED_MARKS, executionPrice, markPortfolio, type MarkedPosition as Row } from '../lib/portfolioMarks';
import { fillPending, paperBook, paperActivity, orderProblem, placeOrder, validPaperAccount, type PaperAccount } from '../../shared/paperLedger';
import { portfolioRisk } from '../../shared/portfolioRisk';
import { marketMove, holdingBeta, valueHistory } from '../../shared/portfolioWhatIf';

const HOLDINGS_KEY = 'alco_portfolio_holdings', PAPER_KEY = 'alco_paper_account';
const BENCHMARK = 'SPY', RISK_SYMBOLS = 20, TILES = 7;
const nameSample = (items: string[]) => items.length <= 4 ? names(items) : items.slice(0,3).join(', ') + ` and ${items.length-3} more`;
const newAccount = (startingCash = 100_000): PaperAccount => ({ startingCash, createdAt: Date.now(), trades: [] });
function readDevice<T>(key: string, valid: (value: unknown) => T | null, fallback: T): T { try { return valid(JSON.parse(localStorage.getItem(key) || 'null')) ?? fallback; } catch { return fallback; } }
const writeDevice = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Memory keeps the list */ } };
const wholeMoney = (value: number) => money(value, 0);
const tradingDay = (time: number) => new Date(time).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

/** Holdings and a paper account, marked to real-time prices, with their past value, risk, what-ifs and stated dividends
 * (24 Nov and 20 Dec 2026). Holdings come from a CSV export or are entered; paper orders fill only at a real-time price.
 * Both are Stock Desk lists in Memory. Nothing here reaches a broker, and nothing here is a forecast. */
export function PortfolioView({ onSelectAsset, onContext, onResearch }: { onSelectAsset(symbol: string): void; onContext?(request: MarketResearchRequest): void; onResearch?(request: MarketResearchRequest): void }) {
  const [mode, setMode] = useState<'holdings' | 'paper'>('holdings'), [open, setOpen] = useState(''), [tried, setTried] = useState<TriedPosition | null>(null), [move, setMove] = useState(-10);
  const [holdings, setHoldings] = useState<Holding[]>(() => readDevice(HOLDINGS_KEY, validHoldings, []));
  const [account, setAccount] = useState<PaperAccount>(() => readDevice(PAPER_KEY, validPaperAccount, newAccount()));
  const changeHoldings = useCallback((next: Holding[]) => { writeDevice(HOLDINGS_KEY, next); setHoldings(next); }, []);
  // The latest ledger, for work that resumes after an await (a paper order waits for its quote meanwhile a pending order can
  // fill, be cancelled, or Memory can apply a newer list).
  const accountRef = useRef(account);
  const placement = useRef<AbortController | null>(null);
  const [placing, setPlacing] = useState(false);
  const retireOrder = useCallback(() => {
    placement.current?.abort(); placement.current = null; setPlacing(false);
  }, []);
  useEffect(() => () => { placement.current?.abort(); placement.current = null; }, []);
  const changeAccount = useCallback((next: PaperAccount) => { accountRef.current = next; writeDevice(PAPER_KEY, next); setAccount(next); }, []);
  useStockListMemory('holdings', holdings, (items) => changeHoldings(validHoldings(items) || []), HOLDINGS_KEY);
  const accountList = useMemo(() => [account], [account]);
  const paperReady = useStockListMemory('paper-account', accountList, (items) => { const next = validPaperAccount(items[0]); if (next) { retireOrder(); changeAccount(next); } }, PAPER_KEY);

  const book = useMemo(() => paperBook(account), [account]);
  const [filter, setFilter] = useState(''), [page, setPage] = useState(0);
  // The quote cycle supplies clock ticks, including on visibility resume.
  const minute = Math.floor(Date.now() / 60_000);
  const activity = useMemo(() => paperActivity(account), [account, minute]);
  const pending = useMemo(() => [...new Set(account.trades.filter(trade => trade.status === 'pending').map(trade => trade.symbol))], [account]);
  const symbols = useMemo(() => {
    if (mode === 'holdings') return holdings.map(item => item.symbol);
    const open = new Set(book.positions.map(row => row.symbol));
    const closed = activity.needed.filter(symbol => !open.has(symbol)).slice(0, MAX_CLOSED_MARKS);
    return [...open, ...closed];
  }, [holdings, mode, book, activity]);
  const { quotes, loading, now: cycleTime, attempted } = usePortfolioQuotes(symbols, pending, filter);
  useEffect(() => {
    if (!paperReady || account !== accountRef.current || !account.trades.some(trade => trade.status === 'pending')) return;
    const now = Date.now();
    const next = fillPending(account, Object.fromEntries(Object.entries(quotes)
      .map(([symbol, quote]) => [symbol, executionPrice(symbol, quote, now)])), now);
    if (next !== account) changeAccount(next);
  }, [quotes, paperReady, account, changeAccount]);

  const marks = useMemo(() => markPortfolio(
    mode === 'holdings' ? holdings.map(item => ({ symbol: item.symbol, quantity: item.quantity, averageCost: item.costBasis }))
      : book.positions.map(item => ({ symbol: item.symbol, quantity: item.quantity, averageCost: item.averageCost })),
    quotes, mode === 'paper' ? activity : undefined, Math.max(cycleTime, Date.now()),
  ), [mode, holdings, book, activity, quotes, cycleTime]);
  const { rows, dayChange, unpriced, marked, total: marketValue } = marks;
  const unknown = marketValue === null;
  const unrealized = rows.reduce((sum, row) => sum + (row.unrealized ?? 0), 0);

  // Risk: daily closes for the largest positions and the benchmark, read when the held symbols change; the measures are
  // recomputed from today's values whenever a price refreshes, so the money figures never lag the marks.
  const [closes, setCloses] = useState<{ key: string; series: Record<string, DailyClose[]> } | null>(null);
  const riskSymbols = unknown ? [] : rows.filter((row) => row.value > 0).slice(0, RISK_SYMBOLS).map((row) => row.symbol);
  const riskKey = `${mode}:${[...riskSymbols].sort().join(',')}`;
  useEffect(() => {
    if (!riskSymbols.length) { setCloses(null); return; }
    const owner = new AbortController();
    void dailyCloses([...riskSymbols, BENCHMARK], owner.signal,undefined,'private-portfolio').then((series) => { if (!owner.signal.aborted) setCloses({ key: riskKey, series });  }).catch(() => {
      if (!owner.signal.aborted) setCloses({ key: riskKey, series: {} });
    });
    return () => owner.abort();
  }, [riskKey]);
  const valuesKey = rows.map((row) => `${row.symbol}:${row.quantity}:${row.value}`).join('|');
  const report = useMemo(() => closes?.key === riskKey
    ? portfolioRisk(rows.filter((row) => riskSymbols.includes(row.symbol)).map((row) => ({ symbol: row.symbol, value: row.value })), closes.series, { symbol: BENCHMARK, closes: closes.series[BENCHMARK] || [] })
    : undefined, [closes, riskKey, valuesKey]);
  const riskLoading = riskSymbols.length > 0 && closes?.key !== riskKey, series = closes?.key === riskKey ? closes.series : undefined;

  // The line: today's shares at each day's close. The last point is the value on view, when every holding is in the line.
  const accountValue = marketValue == null ? null : book.cash + marketValue, headline = mode === 'paper' ? accountValue : marketValue;
  const stamp = Math.max(0, ...rows.map(row => row.quote?.marketTimestamp ?? 0),
    ...marks.closedToday.map(symbol => quotes[symbol]?.marketTimestamp ?? 0));
  const tradedToday = marks.sessionDay !== null && tradingDay(stamp) === tradingDay(Date.now());
  const line = useMemo(() => {
    if (!series || unknown) return null;
    const cash = mode === 'paper' ? book.cash : 0, measured = valueHistory(rows.filter((row) => riskSymbols.includes(row.symbol)), series), points = measured.points.map((point) => ({ ...point, value: point.value + cash }));
    const whole = !measured.left.length && rows.length <= RISK_SYMBOLS && !marks.mixed && rows.every((row) => row.quote), now = stamp ? tradingDay(stamp) : '';
    if (whole && points.length && now >= points.at(-1)!.date) { if (now === points.at(-1)!.date) points.pop(); points.push({ date: now, value: headline }); }
    return { dates: points.map((point) => point.date), values: points.map((point) => point.value), left: measured.left };
  }, [series, valuesKey, mode, book.cash, stamp, unknown, marks.mixed, headline]); // eslint-disable-line react-hooks/exhaustive-deps -- valuesKey holds every row's value

  // What if: each holding's own beta, a market move and one tried position.
  const held = useMemo(() => unknown ? [] : rows.filter((row) => row.value > 0).map(({ symbol, quantity, value }) => ({ symbol, quantity, value })), [valuesKey, unknown]); // eslint-disable-line react-hooks/exhaustive-deps
  const betas = useMemo(() => Object.fromEntries(held.map((item) => [item.symbol, holdingBeta(series?.[item.symbol], series?.[BENCHMARK])])), [held, series]);

  // ---- Ask AI: what is on view; one holding alone from its own button ----
  const history = report?.history;
  const portfolioKey = useMemo(() => stableHash(mode === 'paper'
    ? [mode, account.createdAt, account.trades.length, account.trades.at(-1)?.id, book.positions, book.cash]
    : [mode, holdings]), [mode, account, book, holdings]);
  const request = useCallback((chosen?: Row) => {
    const list = chosen ? [chosen] : rows.slice(0, 20), estimate = marketMove(held, betas, move);
    return marketResearchRequest(chosen ? `${chosen.symbol} · portfolio` : mode === 'holdings' ? 'Portfolio review · holdings' : 'Portfolio review · paper account',
      chosen ? `What matters for this ${chosen.symbol} holding now? Use dated public evidence, say what is missing, and name what would change the view. Do not place orders.`
        : 'Review this portfolio with dated public evidence: concentration, what drives its risk, and filings or news that matter for its largest positions. Treat the risk figures as historical measures with today\'s weights, not forecasts. Propose reviewable changes; do not place orders.',
      { mode: mode === 'paper' ? 'paper account' : 'holdings', scope: chosen ? 'one holding' : 'portfolio',
        positions: list.map(row => ({
          symbol: row.symbol, quantity: row.quantity,
          ...(chosen ? {} : {weightPct: row.weight == null ? null : Math.round(row.weight * 1000) / 10}),
          price: row.quote?.c ?? null, dayChangePct: row.quote?.dp ?? null, dayChangeUsd: row.day,
          qualityAtSelection: row.quote ? getQuoteDisplayStatus(row.quote).label : 'Unavailable',
          source: row.quote?.source, observedAtMs: row.quote?.marketTimestamp, receivedAtMs: row.quote?.receivedAt,
          session: row.quote?.session, marketBeta: betas[row.symbol] ? Math.round(betas[row.symbol]!.value * 100) / 100 : null,
        })),
        ...(chosen ? {} : {
          marketValue, ...(mode === 'paper' ? { cash: book.cash, closedInWindow: marks.closedToday.length } : {}),
          markedSubtotal: marked, dayChange, unpriced:unpriced.slice(0,20), unpricedCount:unpriced.length, omittedRows: rows.length - list.length,
          window: marks.mixed ? 'mixed sessions' : marks.rolling ? '24 hours' : 'New York session',
          risk: history ? { days: history.days, from: history.from, to: history.to,
            excluded: history.excluded.slice(0,20), outsideRiskCount: Math.max(0,rows.length - RISK_SYMBOLS),
            annualVolatilityPct: Math.round(history.annualVolatility * 1000) / 10, var95Pct: Math.round(history.var95 * 10000) / 100,
            beta: history.beta?.value ?? null, largestWeightPct: Math.round(rows[0].weight! * 1000) / 10 } : null,
          whatIf: !unknown && estimate && move ? { marketMovePct: move, estimatedChangePct: Math.round(estimate.percent * 10) / 10,
            estimatedChangeUsd: Math.round(estimate.change), method: 'Historical beta to SPY using daily closes. This is an estimate.', leftOut: estimate.left.slice(0,20), leftOutCount: estimate.left.length } : null,
          triedPosition: tried && { symbol: tried.symbol, quantity: tried.quantity, price: tried.price, note: 'Hypothetical' }
        }) },
      list.slice(0, 8).map(row => row.symbol), { privatePositions: true, portfolioKey });
  }, [marks, held, betas, move, mode, book.cash, history, tried, portfolioKey]);
  // Publish the same qualified observations that are on screen. Coalesce
  // unchanged context without keying refreshes solely to holdings quantities.
  const review = useMemo(() => request(), [request]);
  useEffect(() => { onContext?.(review); }, [onContext, review]);

  // ---- Holdings: entry, CSV import ----
  const [notice, setNotice] = useState<{ text: string; bad?: boolean; undo?(): void } | null>(null), [preview, setPreview] = useState<HoldingsImport | null>(null), fileInput = useRef<HTMLInputElement>(null);
  const say = (text: string, undo?: () => void) => setNotice({ text, undo }), refuse = (text: string) => setNotice({ text, bad: true });
  const saveHolding = (item: Holding) => { const next = validHoldings([...holdings.filter((other) => other.symbol !== item.symbol), item]); if (!next) return holdings.length >= MAX_HOLDINGS && !holdings.some((other) => other.symbol === item.symbol) ? `A list holds ${MAX_HOLDINGS} symbols. Remove one first.` : 'Write a ticker, a number of shares above zero and, if you know it, a cost for one share above zero.'; changeHoldings(next); say(`${item.symbol} saved to your holdings.`); return ''; };
  const latestImport=useRef(0);
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    const request=++latestImport.current;
    setPreview(null);
    if (fileInput.current) fileInput.current.value = '';
    if (file.size>1_000_000) return refuse('Choose a CSV file up to 1 MB. Your holdings are unchanged.');
    try {
      const parsed = parseHoldingsCsv(await file.text());
      if(request!==latestImport.current)return;
      if ('error' in parsed) refuse(parsed.error);
      else { setPreview(parsed); setNotice(null); }
    } catch {
      if(request===latestImport.current)refuse('The file could not be read. Your holdings are unchanged.');
    }
  };
  const applyImport = (replace: boolean) => {
    if (!preview?.holdings.length) return;
    const incoming=new Set(preview.holdings.map(row=>row.symbol));
    const before = holdings, merged = replace ? preview.holdings : [...holdings.filter(item=>!incoming.has(item.symbol)), ...preview.holdings];
    if (merged.length>MAX_HOLDINGS) return refuse(`The combined list has ${merged.length} symbols. The limit is ${MAX_HOLDINGS}. Your holdings are unchanged.`);
    if (!validHoldings(merged)) return refuse('Check the quantities and costs. Your holdings are unchanged.');
    changeHoldings(merged);
    say(`${preview.holdings.length} ${preview.holdings.length===1?'position':'positions'} imported. ${merged.length} in your list.`,
      () => { changeHoldings(before); setNotice(null); });
    setPreview(null);
  };
  const removeHolding = (symbol: string) => { const before = holdings; changeHoldings(holdings.filter((item) => item.symbol !== symbol)); say(`${symbol} is no longer in your holdings.`, () => { changeHoldings(before); setNotice(null); }); };

  // ---- The paper account ----
  const [ticket, setTicket] = useState<PaperTicket>({ symbol: '', side: 'buy', quantity: '', fee: '0' });
  const placePaper = async (event: FormEvent) => {
    event.preventDefault();
    const symbol = ticket.symbol.trim().toUpperCase(), order = { symbol, side: ticket.side, quantity: Number(ticket.quantity), fee: Number(ticket.fee || 0) };
    if (placement.current) return;
    const problem = orderProblem(accountRef.current, order);
    if (problem) { refuse(problem); return; }
    if (!hasRealtimeQuote(symbol)) { refuse('This symbol has no supported real-time quote for paper orders.'); return; }
    const owner = placement.current = new AbortController();
    const started = accountRef.current;
    setPlacing(true);
    const quote = await getQuote(symbol, owner.signal,'private-portfolio').catch(() => undefined);
    if (owner.signal.aborted || owner !== placement.current) return;
    placement.current = null;
    setPlacing(false);
    if (started.createdAt !== accountRef.current.createdAt) {
      refuse('The account changed while reading the price. Review the order again.');
      return;
    }
    const now = Date.now();
    const result = placeOrder(accountRef.current, order, executionPrice(symbol, quote, now), now, crypto.randomUUID());
    if ('error' in result) { refuse(result.error); return; }
    changeAccount(result.account);
    setTicket(current => current === ticket ? { ...current, quantity: '' } : current);
    say(result.trade.status === 'filled'
      ? `Paper ${order.side} filled: ${shares(order.quantity)} of ${symbol} at ${money(result.trade.fill!.price)} (${result.trade.fill!.source}).`
      : quote?.session && ['closed', 'pre', 'post'].includes(quote.session)
        ? `${symbol} is not in its regular trading session now. This order waits for a current regular-session trade.`
        : `A current trade for ${symbol} could not be confirmed. This paper order is pending.`);
  };
  const cancelPending = (id: string) => changeAccount({ ...account, trades: account.trades.map((trade) => trade.id === id && trade.status === 'pending' ? { ...trade, status: 'cancelled', reason: 'Cancelled by you.' } : trade) });
  const startAccount = (typed: string) => {
    const cash = Number((typed || '100000').replace(/[$,\s]/g, '')); if (!(cash > 0) || cash > 1e10) { refuse('Write a starting cash amount above zero and at most $10,000,000,000.'); return false; }
    retireOrder();
    const before = accountRef.current, replacement = newAccount(cash);
    changeAccount(replacement);
    setTicket({ symbol: '', side: 'buy', quantity: '', fee: '0' });
    say('A new paper account started.', before.trades.length ? () => {
      if (accountRef.current !== replacement) { refuse('The new account has changed. Its orders were kept.'); return; }
      retireOrder();
      changeAccount(before);
      setNotice(null);
    } : undefined);
    return true;
  };

  // A large book keeps a stable alphabetic page during progressive price
  // reads. A price change must not move a row out from under the pointer.
  const pageSize = 24;
  const paged = rows.length > pageSize;
  const matches = paged ? rows.filter(row => row.symbol.includes(filter.trim().toUpperCase()))
    .sort((a,b) => a.symbol.localeCompare(b.symbol)) : rows;
  const current = Math.min(page, Math.max(0, Math.ceil(matches.length / pageSize) - 1));
  const visibleRows = matches.slice(current * pageSize, (current + 1) * pageSize);
  const change = (next: typeof mode) => { setFilter(''); setPage(0); if (next !== mode) retireOrder(); setMode(next); setNotice(null); setTried(null); setOpen(''); }, empty = !rows.length, when = marks.rolling ? 'over 24h' : tradedToday ? 'today' : stamp ? `on ${shortDay(tradingDay(stamp))}` : '';
  const tiles = unknown ? [] : rows.filter((row) => row.weight >= 0.04).slice(0, TILES), small = unknown ? [] : rows.filter((row) => row.value > 0 && !tiles.includes(row)), gain = accountValue == null ? null : accountValue - account.startingCash;
  const csvButton = <><input ref={fileInput} type="file" accept=".csv,text/csv" hidden onChange={(event) => void readFile(event.target.files?.[0])} aria-hidden="true" tabIndex={-1} /><button type="button" className="ge-btn ge-btn-small" onClick={() => fileInput.current?.click()}><FileUp strokeWidth={1.5} aria-hidden="true" />Import a CSV</button></>;
  const addButton = <DeskPopover className="ge-btn ge-btn-small" label="Add a holding" button={<><Plus strokeWidth={1.5} aria-hidden="true" />Add one</>}>{(close) => <HoldingForm onSave={(item) => { const error = saveHolding(item); if (!error) close(); return error; }} />}</DeskPopover>;
  return <div className="desk-list desk-folio">
    <h1 className="sr-only">Portfolio</h1>
    {notice && <p className={`desk-note${notice.bad ? ' desk-error' : ''}`} role={notice.bad ? 'alert' : 'status'}><span>{notice.text}</span>{notice.undo && <button type="button" className="ge-btn ge-btn-small" onClick={notice.undo}>Undo</button>}<button type="button" className="ge-btn ge-btn-small" onClick={() => setNotice(null)}>Close</button></p>}
    {preview && <ImportPreview preview={preview} onApply={applyImport} onCancel={() => setPreview(null)} />}
    <div className="desk-folio-grid" data-empty={empty || undefined}>
      <section className="ge-card desk-worth" aria-label="Totals">
        <div className="desk-worth-top"><nav aria-label="Portfolio">{(['holdings', 'paper'] as const).map((item) => <button key={item} type="button" className="ge-tab" aria-pressed={mode === item} onClick={() => change(item)}>{item === 'holdings' ? 'Your portfolio' : 'Paper account'}</button>)}</nav>
          {!empty && onResearch && <button type="button" className="ge-btn ge-btn-small" onClick={() => onResearch(request())}><Sparkles strokeWidth={1.5} aria-hidden="true" />Ask about it</button>}</div>
        {empty && mode === 'holdings' ? <div className="desk-worth-empty"><h2>No holdings yet</h2><p>Import a CSV file from your broker with a Symbol and a Quantity column, or add your holdings one by one. They stay on this computer and in your Memory.</p><div className="desk-actions">{csvButton}{addButton}</div></div> : <>
          <header><h2 data-incomplete={unknown || undefined} aria-label={unknown ? 'Portfolio total unavailable' : `${mode === 'paper' ? 'Account' : 'Market value'} ${money(headline!)}`}>
            {unknown ? `${rows.length - unpriced.length} of ${rows.length} priced` : money(headline!)}</h2>
            {dayChange != null && <p><strong data-tone={tone(dayChange)}>{signedMoney(dayChange)}</strong>
              <span>{mode === 'holdings' && marketValue != null && marketValue - dayChange > 0 &&
                formatQuoteMove(dayChange / (marketValue - dayChange) * 100).label + ' '}{when}</span></p>}
          </header>
          {unknown && <div className="desk-price-coverage" role="status">
            <div><strong>{loading ? 'Checking prices' : 'Partial coverage'}</strong>
              {marked > 0 && <span>Priced subtotal <b>{money(marked)}</b></span>}</div>
            <div className="desk-coverage-bar" aria-hidden="true"><span style={{width:`${(1-unpriced.length/rows.length)*100}%`}}/></div>
            <p>{loading ? 'Checking quotes' : 'No current USD price'} for {nameSample(unpriced)}.</p>
            {symbols.length > PORTFOLIO_BATCH && <p>Checking up to {PORTFOLIO_BATCH} symbols per pass. Older prices expire as the list rotates.</p>}
            <p>Portfolio totals, weights and risk need a current price for each holding.</p>
          </div>}
          {!unknown && marks.mixed && <p className="desk-counts">The changes cover different periods. See each position for its own move.</p>}
          {!unknown && !marks.mixed && marks.missingDay.length > 0 &&
            <p className="desk-counts">Day change unavailable for {nameSample(marks.missingDay)}.</p>}
          {marks.closedToday.length > 0 && dayChange != null &&
            <p className="desk-counts">Includes closed positions in {nameSample(marks.closedToday)}. Price changes exclude fees.</p>}
          {!empty && !unknown && (line && line.values.length > 1 ? <LinePicture dates={line.dates} values={line.values} format={wholeMoney} name="Worth" height={232} label={`What these holdings were worth from ${shortDay(line.dates[0], true)} to ${shortDay(line.dates.at(-1)!, true)}: ${money(Math.min(...line.values), 0)} to ${money(Math.max(...line.values), 0)}`} /> : <div className="desk-line" style={{ height: 232 }} role="status">{riskLoading || loading ? <span className="sr-only">Reading daily closes</span> : <p>The source gave no daily closes for this line.</p>}</div>)}
          {tiles.length + small.length > 0 && <div className="desk-parts" role="group" aria-label="Share of each holding">{tiles.map((row, index) => <button key={row.symbol} type="button" data-slot={index} style={{ flexGrow: Math.round(row.weight * 1000) }} aria-label={`Open ${row.symbol}, ${percent(row.weight, 0)} of the portfolio`} onClick={() => onSelectAsset(row.symbol)}><strong>{row.symbol}</strong><span>{percent(row.weight, 0)}</span></button>)}
            {small.length > 0 && <span data-slot="rest" title={nameSample(small.map((row) => row.symbol))} style={{ flexGrow: Math.max(40, Math.round(small.reduce((sum, row) => sum + row.weight, 0) * 1000)) }}><strong>{small.length} {tiles.length ? 'more' : 'holdings'}</strong><span>{percent(small.reduce((sum, row) => sum + row.weight, 0), 0)}</span></span>}</div>}
          {mode === 'paper' && <dl className="desk-paper-figures"><div><dt>Cash</dt><dd>{money(book.cash)}</dd></div><div><dt>Since {new Date(account.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</dt><dd data-tone={unknown ? undefined : tone(gain)}>{unknown ? '—' : signedMoney(gain)}</dd></div><div><dt>Realized</dt><dd data-tone={tone(book.realized)}>{signedMoney(book.realized)}</dd></div><div><dt>Fees</dt><dd>{money(book.fees)}</dd></div></dl>}
          {!empty ? !unknown && <p className="desk-counts">The line uses today’s shares{mode === 'paper' ? ' and cash' : ''} at each day’s close.{line?.left.length ? ` Not in the line, with too few closes: ${names(line.left)}.` : ''}{rows.length > RISK_SYMBOLS ? ` The line has the ${RISK_SYMBOLS} largest holdings.` : ''}</p>
            : <p className="desk-empty">Paper orders simulate trading at observed prices.</p>}</>}
      </section>

      {!(empty && mode === 'holdings') && <section aria-label={mode === 'holdings' ? 'Holdings' : 'Paper positions'} className="desk-held">
        <SectionHead title={mode === 'holdings' ? 'Holdings' : 'Paper positions'}>{mode === 'holdings' && <span className="desk-head-actions">{csvButton}{addButton}</span>}</SectionHead>
        {paged && <div className="desk-list-page" aria-label="Position pages">
          <input aria-label="Find a position" placeholder="Find a ticker" type="search" value={filter} onChange={event => {setFilter(event.target.value);setPage(0);}}/>
          <button type="button" className="ge-btn" aria-label="Previous positions" disabled={!current} onClick={()=>setPage(current-1)}>‹</button>
          <span>{matches.length ? `${current*pageSize+1}–${current*pageSize+visibleRows.length} of ${matches.length}` : 'No matches'}</span>
          <button type="button" className="ge-btn" aria-label="Next positions" disabled={(current+1)*pageSize>=matches.length} onClick={()=>setPage(current+1)}>›</button>
        </div>}
        {empty ? <p className="ge-card desk-empty">No paper positions.</p> : <ul className="ge-card desk-watch-list" aria-label="Positions">{visibleRows.map((row) => { const on = open === row.symbol, dayMove = formatQuoteMove(row.quote?.dp); return <li key={row.symbol} data-on={on || undefined}>
          <button type="button" className="desk-watch-row" aria-expanded={on} aria-label={`${row.symbol}, ${shares(row.quantity)}`} onClick={() => setOpen(on ? '' : row.symbol)}><AssetIdentity symbol={row.symbol} /><span className="desk-watch-name"><strong>{row.symbol}</strong><small>{shares(row.quantity)}</small></span>
            <span className="desk-watch-price"><b>{row.quote ? money(row.quote.c) : '—'}</b><small data-tone={dayMove.tone}>{row.quote ? dayMove.label : loading ? 'Reading' : 'No price'}</small></span><span className="desk-watch-price desk-held-value"><b>{row.quote ? money(row.value) : '—'}</b><small>{row.day == null ? 'Change unavailable' : `${signedMoney(row.day)} ${row.quote?.session === 'continuous' ? '24h' : 'session'}`}</small></span></button>
          {on && <div className="desk-held-open"><dl><div><dt>Paid for one share</dt><dd>{row.averageCost ? money(row.averageCost) : 'Not given'}</dd></div><div><dt>Gain since then</dt><dd data-tone={tone(row.unrealized)}>{row.unrealized !== undefined ? `${signedMoney(row.unrealized)} (${formatQuoteMove(row.unrealized / (row.averageCost! * row.quantity) * 100).label})` : '—'}</dd></div><div><dt>Of the portfolio</dt><dd>{row.weight == null ? '—' : percent(row.weight, 1)}</dd></div><div><dt>For each 1% of the market</dt><dd>{betas[row.symbol] ? `${betas[row.symbol]!.value.toFixed(2)}%` : '—'}</dd></div></dl>
            {row.quote && <ProvenanceChip provenance={quoteProvenance(row.quote)} label={getQuoteDisplayStatus(row.quote).label} />}
            <div className="desk-actions"><button type="button" className="ge-btn ge-btn-primary" onClick={() => onSelectAsset(row.symbol)}>Open {row.symbol}</button>
              {mode === 'holdings' ? <DeskPopover label={`Change ${row.symbol}`} button="Change it">{(close) => <HoldingForm start={{ symbol: row.symbol, quantity: row.quantity, costBasis: row.averageCost }} onSave={(item) => { const error = saveHolding(item); if (!error) close(); return error; }} />}</DeskPopover>
                : <button type="button" className="ge-btn" onClick={() => setTicket({ ...ticket, symbol: row.symbol, side: 'sell', quantity: String(row.quantity) })}>Sell it on paper</button>}
              {onResearch && <button type="button" className="ge-btn" onClick={() => onResearch(request(row))}><Sparkles strokeWidth={1.5} aria-hidden="true" />Ask about it</button>}
              {mode === 'holdings' && <button type="button" className="ge-btn ge-btn-icon" aria-label={`Remove ${row.symbol}`} title={`Remove ${row.symbol}`} onClick={() => removeHolding(row.symbol)}><Trash2 strokeWidth={1.5} aria-hidden="true" /></button>}</div></div>}</li>; })}</ul>}
        {rows.some((row) => row.unrealized !== undefined) && <p className="desk-counts">Gain since you bought: <b data-tone={tone(unrealized)}>{signedMoney(unrealized)}</b>{rows.some((row) => row.unrealized === undefined) ? ', for positions with both a cost and a current price' : ''}.</p>}
        {mode === 'paper' && <PaperOrders account={account} ticket={ticket} placing={placing || !paperReady} onTicket={setTicket} onPlace={(event) => void placePaper(event)} onCancel={cancelPending} onNew={startAccount} />}
      </section>}

      {unknown && <section className="desk-folio-side ge-card desk-coverage-detail" aria-label="Price coverage">
        <h2>Price coverage</h2>
        {paged && <p>Showing prices for the current page of positions.</p>}
        {visibleRows.map(row => <button type="button" key={row.symbol} onClick={() => onSelectAsset(row.symbol)}>
          <AssetIdentity symbol={row.symbol} /><span><strong>{row.symbol}</strong>
            <small>{row.quote ? row.quote.attribution || row.quote.source : !attempted.has(row.symbol) && hasRealtimeQuote(row.symbol) && symbols.length > PORTFOLIO_BATCH ? 'In queue' : loading ? 'Checking' : 'Unavailable'}</small>
          </span>
          <span>{row.quote ? getQuoteDisplayStatus(row.quote).label : quotes[row.symbol]?.stale ? 'Stale price' : 'No price'}
            {row.quote?.marketTimestamp && <small>{new Date(row.quote.marketTimestamp).toLocaleString(undefined,
              { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' })}</small>}
          </span>
        </button>)}
      </section>}
      {held.length > 0 && <div className="desk-folio-side">
        <PortfolioWhatIf key={mode} held={held} series={series} benchmark={BENCHMARK} tried={tried} move={move} onTry={setTried} onMove={setMove} keepLabel={mode === 'holdings' ? 'Save to your holdings' : 'Use in a paper order'}
          onKeep={(position) => { if (mode === 'holdings') { const own = holdings.find((item) => item.symbol === position.symbol); saveHolding({ symbol: position.symbol, quantity: position.quantity + (own?.quantity || 0), ...(own ? own.costBasis ? { costBasis: (own.costBasis * own.quantity + position.price * position.quantity) / (own.quantity + position.quantity) } : {} : { costBasis: position.price }) }); } else setTicket({ ...ticket, symbol: position.symbol, side: 'buy', quantity: String(position.quantity) }); setTried(null); }} />
        {rows.length > RISK_SYMBOLS && <p className="desk-counts">Risk measures cover the {RISK_SYMBOLS} largest priced positions.</p>}
        <PortfolioRisk report={report} loading={riskLoading} limit={RISK_SYMBOLS} />
      </div>}
    </div>
  </div>;
}

/** Ticker, shares and, when it is known, what one share cost. */
function HoldingForm({ start, onSave }: { start?: Holding; onSave(item: Holding): string }) {
  const [draft, setDraft] = useState({ symbol: start?.symbol || '', quantity: start ? String(start.quantity) : '', cost: start?.costBasis ? String(Number(start.costBasis.toFixed(4))) : '' }), [error, setError] = useState('');
  const number = (value: string) => Number(value.replace(/[$,\s]/g, '')), field = (key: keyof typeof draft, label: string, numeric?: boolean) => <label className={key === 'symbol' ? 'desk-form-wide' : undefined}>{label}<span className="ge-field"><input value={draft[key]} autoFocus={key === (start ? 'quantity' : 'symbol')} readOnly={key === 'symbol' && Boolean(start)} inputMode={numeric ? 'decimal' : undefined} maxLength={24} autoComplete="off" spellCheck={false} onChange={(event) => { setDraft({ ...draft, [key]: key === 'symbol' ? event.target.value.toUpperCase() : event.target.value }); setError(''); }} /></span></label>;
  return <form className="desk-form" aria-label={start ? `Change ${start.symbol}` : 'Add a holding'} onSubmit={(event) => { event.preventDefault(); const cost = draft.cost.trim() ? number(draft.cost) : undefined; setError(cost !== undefined && !(cost > 0) ? 'Write the cost of one share as a number above zero, or leave it empty.' : onSave({ symbol: draft.symbol.trim(), quantity: number(draft.quantity), ...(cost ? { costBasis: cost } : {}) })); }}>
    {field('symbol', 'Ticker')}{field('quantity', 'Shares', true)}{field('cost', 'Cost of one share', true)}
    {error ? <p role="alert" className="desk-error">{error}</p> : <p>The cost can stay empty.</p>}
    <button type="submit" className="ge-btn ge-btn-primary" disabled={!draft.symbol.trim() || !draft.quantity.trim()}>Save</button>
  </form>;
}

function ImportPreview({ preview, onApply, onCancel }: { preview: HoldingsImport; onApply(replace: boolean): void; onCancel(): void }) {
  return <div className="ge-card desk-found" role="group" aria-label="Import preview">
    <p><strong>{preview.holdings.length} holdings</strong> read from the columns {preview.columns.symbol}, {preview.columns.quantity}{preview.columns.cost ? ` and ${preview.columns.cost}` : ' (no cost column)'}.{preview.skipped.length ? ` ${preview.skipped.length} ${preview.skipped.length===1?'row':'rows'} skipped.` : ''}</p>
    {preview.skipped.length > 0 && <details><summary>Skipped rows{preview.skipped.length>30?' · first 30':''}</summary><ul>{preview.skipped.slice(0, 30).map((row, index) => <li key={index}>{row.line ? `Line ${row.line}: ` : ''}{row.reason}{row.text ? ` ${row.text}` : ''}</li>)}</ul></details>}
    <p>Replace the whole list or add these positions. Adding updates any matching symbol to its imported quantity and cost.</p>
    <div><button type="button" className="ge-btn ge-btn-primary" onClick={() => onApply(true)}>Replace holdings</button><button type="button" className="ge-btn" onClick={() => onApply(false)}>Add to holdings</button><button type="button" className="ge-btn" onClick={onCancel}>Cancel</button></div>
  </div>;
}
