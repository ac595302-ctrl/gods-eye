import { usableMark } from '../lib/portfolioMarks';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { ChevronDown, Plus, X } from 'lucide-react';
import { SectionHead } from '../../../../shared/ui/hubParts';
import { getQuote } from '../lib/api';
import { dailyCloses, type DailyClose } from '../lib/dailyCloses';
import { useStatedDividends } from '../lib/dividends';
import { money, names, shares } from '../lib/portfolioWords';
import { dividendIncome, holdingBeta, marketMove, withPosition, type HeldValue } from '../../shared/portfolioWhatIf';
import { shortDay } from './LinePicture';

export interface TriedPosition { symbol: string; quantity: number; price: number; closes?: DailyClose[] }
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const part = (value: number) => `${Math.abs(value) >= 10 ? Math.abs(value).toFixed(0) : Math.abs(value).toFixed(1)}%`;

/** A market move and an added position, both as arithmetic on what the desk has read. Nothing here changes the holdings
 * until the person says so, and nothing is an order. */
export function PortfolioWhatIf({ held, series, benchmark, tried, move, onTry, onMove, onKeep, keepLabel }: {
  held: HeldValue[]; series: Record<string, DailyClose[]> | undefined; benchmark: string; tried: TriedPosition | null; move: number; onTry(next: TriedPosition | null): void; onMove(next: number): void; onKeep?(position: TriedPosition): void; keepLabel?: string;
}) {
  const [draft, setDraft] = useState({ symbol: '', quantity: '' }), [busy, setBusy] = useState(false), [error, setError] = useState(''), [each, setEach] = useState(false);
  const market = series?.[benchmark], all = useMemo(() => tried ? withPosition(held, tried) : held, [held, tried]);
  const betas = useMemo(() => Object.fromEntries(all.map((item) => [item.symbol, holdingBeta(item.symbol === tried?.symbol && tried.closes ? tried.closes : series?.[item.symbol], market)])), [all, series, market, tried]);
  const now = marketMove(all, betas, move), one = marketMove(all, betas, 1), before = tried ? marketMove(held, betas, 1) : null;
  const dividends = useStatedDividends(all.map((item) => item.symbol)), income = dividends.answer ? dividendIncome(all, dividends.answer.dividends) : null, incomeBefore = tried && dividends.answer ? dividendIncome(held, dividends.answer.dividends) : null;
  const spans = Object.values(betas).filter(Boolean).map((beta) => beta!), from = spans.map((beta) => beta.from).sort()[0], to = spans.map((beta) => beta.to).sort().at(-1);
  const total = (list: HeldValue[]) => list.reduce((sum, item) => sum + item.value, 0), largest = (list: HeldValue[]) => { const sum = total(list), top = [...list].sort((a, b) => b.value - a.value)[0]; return top && sum ? `${top.symbol} ${(top.value / sum * 100).toFixed(0)}%` : '—'; };
  const trying = useRef<AbortController | null>(null);
  useEffect(() => () => trying.current?.abort(), []);
  const tryIt = async (event: FormEvent) => {
    event.preventDefault(); const symbol = draft.symbol.trim().toUpperCase(), quantity = Number(draft.quantity.replace(/,/g, ''));
    if (!/^[A-Z0-9.\-^=]{1,24}$/.test(symbol) || !(quantity > 0) || quantity > 1e9) { setError('Write a ticker and a number of shares above zero.'); return; }
    trying.current?.abort();
    const owner = trying.current = new AbortController();
    setBusy(true); setError('');
    try {
      const [quote, closes] = await Promise.all([getQuote(symbol, owner.signal), dailyCloses([symbol], owner.signal)]);
      if (owner.signal.aborted) return;
      if (!usableMark(symbol, quote, Date.now())) throw Error('none');
      onTry({ symbol, quantity, price: quote.c, closes: closes[symbol] }); setDraft({ symbol: '', quantity: '' });
    } catch { if (owner.signal.aborted) return; setError(`No current price for ${symbol}. Check the ticker.`); }
    if (trying.current === owner) { trying.current = null; owner.abort(); setBusy(false); }
  };
  const subject = tried ? `this portfolio with ${shares(tried.quantity)} of ${tried.symbol}` : 'this portfolio', falls = (value: number) => value < 0 ? 'fall' : 'rise';
  useEffect(() => { if (!now) setEach(false); }, [now]);
  return <><section aria-label="What if">
    <SectionHead title="What if" note="Measured from the last 6 months" />
    <div className="ge-card desk-what">
      {now ? <>
        <p className="desk-what-words" aria-live="polite">{move === 0 ? <>Move the slider to see what a market move does to {subject}.</> : <>If the market {falls(move)}s {Math.abs(move)}%, {now.left.length ? 'the measured part of ' : ''}{subject} would {falls(now.change)} about <b data-tone={now.change < 0 ? 'down' : 'up'}>{part(now.percent)}</b>, or {money(Math.abs(now.change), 0)}.</>}</p>
        <input type="range" className="desk-slider" min={-25} max={25} step={1} value={move} aria-label="Market move in percent" aria-valuetext={`${move > 0 ? '+' : ''}${move}%`} onChange={(event) => onMove(Number(event.target.value))} style={{ '--at': `${(move + 25) * 2}%` } as CSSProperties} />
        <div className="desk-what-scale" aria-hidden="true"><span>Market −25%</span><span>0</span><span>Market +25%</span></div>
        <p>It uses how {now.rows.length === 1 ? 'this holding' : `these ${NUMBERS[now.rows.length] || now.rows.length} holdings`} moved with the S&P 500 from {from && shortDay(from)} to {to && shortDay(to)}. It describes the past; it does not predict.{now.left.length ? ` Left out, with too few daily closes: ${names(now.left)}.` : ''}</p>
        <button type="button" className="desk-more" aria-expanded={each} onClick={() => setEach(!each)}>{each ? 'Hide' : 'Show'} each holding<ChevronDown size={15} strokeWidth={1.5} aria-hidden="true" /></button>
        {each && <ul className="desk-what-each" aria-label="Estimate for each holding">{now.rows.map((row) => <li key={row.symbol}><strong>{row.symbol}</strong><span>{row.beta < 0 ? '−' : ''}{Math.abs(row.beta).toFixed(2)}% for each 1% of the market</span><b data-tone={row.change < 0 ? 'down' : row.change > 0 ? 'up' : undefined}>{move ? money(row.change, 0) : '—'}</b></li>)}</ul>}
      </> : <p>{series ? `No holding has the 60 daily closes that this needs. ${names(all.map((item) => item.symbol))} ${all.length === 1 ? 'has' : 'have'} fewer.` : 'Reading daily closes…'}</p>}
      <div className="desk-what-add">
        {tried ? <>
          <p><strong>With {shares(tried.quantity)} of {tried.symbol}</strong> at {money(tried.price)}, {money(tried.quantity * tried.price)} in total</p>
          <dl>{([['Value', money(total(held), 0), money(total(all), 0)], ['Largest holding', largest(held), largest(all)], ['For each 1% of the market', before ? `${before.percent.toFixed(2)}%` : '—', one ? `${one.percent.toFixed(2)}%` : '—'], ['Dividends in a year', incomeBefore ? money(incomeBefore.year, 0) : '—', income ? money(income.year, 0) : '—']] as const).map(([label, was, is]) => <div key={label}><dt>{label}</dt><dd>{was === is ? is : <><s>{was}</s>{is}</>}</dd></div>)}</dl>
          <div className="desk-actions">{onKeep && <button type="button" className="ge-btn ge-btn-primary" onClick={() => onKeep(tried)}>{keepLabel}</button>}<button type="button" className="ge-btn" onClick={() => onTry(null)}><X strokeWidth={1.5} aria-hidden="true" />Take it out again</button></div>
        </> : <form onSubmit={tryIt} aria-label="Try a position"><span>Try a position that you do not have</span>
          <label className="ge-field"><span className="sr-only">Ticker to try</span><input value={draft.symbol} placeholder="Ticker" maxLength={24} autoComplete="off" spellCheck={false} onChange={(event) => setDraft({ ...draft, symbol: event.target.value.toUpperCase() })} /></label>
          <label className="ge-field"><span className="sr-only">Shares to try</span><input value={draft.quantity} placeholder="Shares" inputMode="decimal" maxLength={14} onChange={(event) => setDraft({ ...draft, quantity: event.target.value })} /></label>
          <button type="submit" className="ge-btn" disabled={busy || !draft.symbol.trim() || !draft.quantity.trim()}><Plus strokeWidth={1.5} aria-hidden="true" />{busy ? 'Reading…' : 'Try it'}</button></form>}
        {error && <p role="alert" className="desk-error">{error}</p>}
      </div>
    </div></section>
    <section aria-label="Dividends"><SectionHead title="Dividends" note={income ? `Stated by ${dividends.answer!.source}` : undefined} />
    <div className="ge-card desk-income">
      {income ? income.rows.length ? <>
        <p className="desk-what-words">About <b>{money(income.year)}</b> in a year, before tax.</p>
        <ul aria-label="Dividends in a year">{income.rows.map((row) => <li key={row.symbol}><strong>{row.symbol}</strong><i><b style={{ width: `${Math.max(2, row.year / income.rows[0].year * 100)}%` }} /></i><span>{money(row.year)}</span></li>)}</ul>
        <p>Your shares, times the dividend that the source states for one share in a year.{income.rows.some((row) => row.basis === 'last-year') ? ` ${names(income.rows.filter((row) => row.basis === 'last-year').map((row) => row.symbol))}: what was paid in the last year.` : ''}{income.none.length ? ` ${names(income.none)} ${income.none.length === 1 ? 'pays' : 'pay'} none.` : ''}{income.left.length ? ` Not stated for ${names(income.left)}.` : ''}</p>
      </> : <p>{income.none.length ? `${names(income.none)} ${income.none.length === 1 ? 'pays' : 'pay'} no dividend.` : ''}{income.left.length ? ` The source states no dividend for ${names(income.left)}.` : ''}</p>
        : <p role={dividends.error ? 'alert' : undefined}>{dividends.error || 'Reading the stated dividends…'}</p>}
    </div></section></>;
}
