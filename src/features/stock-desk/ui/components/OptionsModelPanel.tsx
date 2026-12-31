import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Plus, Sigma, Trash2 } from 'lucide-react';
import type { Quote } from '../lib/api';
import { readYieldCurve, type YieldCurve } from '../lib/officialMacro';
import { dailyCloses } from '../lib/dailyCloses';
import { curveProvenance, quoteProvenance } from '../lib/provenance';
import { getQuoteDisplayStatus } from '../lib/quoteStatus';
import { useStockListMemory } from '../lib/stockListsMemory';
import { marketResearchRequest, type MarketResearchRequest } from '../lib/marketResearchRequest';
import { ProvenanceChip } from './ProvenanceChip';
import { isMarketHoliday, isTradingDay, onOrBeforeTradingDay } from '../../shared/marketCalendar';
import { MAX_LEGS, STRATEGY_PRESETS, analyseStrategy, nextMonthlyExpiry, presetLegs, rateFromCurve, realizedVolatility, validLeg, validOptionScenarios,
  type OptionScenario, type StrategyLeg, type StrategyPreset } from '../../shared/optionsModel';
import './optionsModel.css';
import DateField from '../../../../components/ui/DateField';

const SCENARIOS_KEY = 'alco_option_scenarios';
// Drawn near its displayed size, so axis text stays at the panel's 11 px.
const W = 960, H = 300, LEFT = 64, RIGHT = 18, TOP = 22, BOTTOM = 32;
const money = (value: number, digits = 2) => `${value < 0 ? '−' : ''}$${Math.abs(value).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const compact = (value: number) => `${value < 0 ? '−' : ''}$${Math.abs(value) >= 1000 ? `${(Math.abs(value) / 1000).toFixed(Math.abs(value) >= 10000 ? 0 : 1)}k` : Math.abs(value).toFixed(0)}`;
const readScenarios = () => { try { return validOptionScenarios(JSON.parse(localStorage.getItem(SCENARIOS_KEY) || '[]')) || []; } catch { return []; } };
const dateLabel = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** An options model for the asset (adaptation plan, "options", 24 Nov 2026): Black–Scholes values, greeks and the payoff of
 * a strategy, from the real-time price, the dated Treasury curve and the volatility you enter. No free real-time option
 * quotes exist, so these are model values, never market quotes; nothing is traded. Scenarios save to Memory. */
export default function OptionsModelPanel({ symbol, quote, onResearch }: { symbol: string; quote: Quote; onResearch?(request: MarketResearchRequest): void }) {
  const livePrice = quote.c;
  const [spotText, setSpotText] = useState(''), spot = Number(spotText) > 0 ? Number(spotText) : livePrice;
  const [volText, setVolText] = useState(''), [yieldText, setYieldText] = useState('0');
  const [legs, setLegs] = useState<StrategyLeg[]>(() => presetLegs('long-call', livePrice, nextMonthlyExpiry(Date.now())));
  const [preset, setPreset] = useState<StrategyPreset | null>('long-call');
  const [curve, setCurve] = useState<YieldCurve | null>(null), [curveError, setCurveError] = useState('');
  const [realized, setRealized] = useState<{ month: number | null; year: number | null } | null>(null);
  const [scenarios, setScenarios] = useState<OptionScenario[]>(readScenarios), [name, setName] = useState(''), [notice, setNotice] = useState('');
  /** Whether this device keeps the list too. */
  const changeScenarios = (next: OptionScenario[]) => { let kept = true; try { localStorage.setItem(SCENARIOS_KEY, JSON.stringify(next)); } catch { kept = false; } setScenarios(next); return kept; };

  // The curve and daily closes are read once the section is near the screen, as the valuation section does.
  const section = useRef<HTMLElement>(null), [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = section.current;
    if (!element || visible) return;
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) setVisible(true); }, { rootMargin: '300px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);
  useEffect(() => { if (!visible) return; let active = true; readYieldCurve().then((value) => { if (active) setCurve(value); }).catch((error) => { if (active) setCurveError(error instanceof Error ? error.message : 'The Treasury curve is unavailable.'); }); return () => { active = false; }; }, [visible]);
  useEffect(() => {
    if (!visible) return;
    const owner = new AbortController();
    setRealized(null);
    void dailyCloses([symbol], owner.signal).then((series) => {
      const closes = (series[symbol] || []).map((point) => point.close);
      if (!owner.signal.aborted) setRealized({ month: realizedVolatility(closes, 21), year: realizedVolatility(closes, 252) });
    }).catch(() => undefined);
    return () => owner.abort();
  }, [symbol, visible]);
  // Until you enter a volatility, the model uses the one-year realized volatility (and says so): a one-month window can be
  // dominated by one day (native finding 24 Nov: NVDA 1M 123.7% after a +31% session, 1Y 49.8%).
  const volatility = Number(volText) > 0 ? Number(volText) / 100 : realized?.year || realized?.month || 0.3;
  const volatilityBasis = Number(volText) > 0 ? 'entered' : realized?.year ? '1-year realized' : realized?.month ? '1-month realized' : 'placeholder 30%';
  const dividendYield = Math.max(0, Number(yieldText) || 0) / 100;
  const latestCurve = curve?.curves[0];
  const rate = useMemo(() => rateFromCurve(latestCurve?.points || []), [latestCurve]);
  const valid = legs.length > 0 && legs.every(validLeg);
  // An entered expiry on a holiday or weekend is kept, and the trading day options actually expire on is named.
  const offDays = [...new Set(legs.map((leg) => leg.expiry).filter((day): day is string => Boolean(day && /^\d{4}-\d{2}-\d{2}$/.test(day))))].filter((day) => !isTradingDay(day));
  const report = useMemo(() => valid ? analyseStrategy(legs, { spot, volatility, dividendYield, now: Date.now(), rate }) : null, [legs, spot, volatility, dividendYield, rate, valid]);

  const usePreset = (id: StrategyPreset) => { setPreset(id); setLegs(presetLegs(id, spot, legs.find((leg) => leg.expiry)?.expiry || nextMonthlyExpiry(Date.now()))); };
  // Typed text per leg field, so "187." and "0.5" survive while being typed; a valid number updates the leg.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const typed = (id: string, field: 'quantity' | 'strike', text: string) => {
    setDrafts((current) => ({ ...current, [`${id}:${field}`]: text }));
    const value = Number(text);
    if (text.trim() && Number.isFinite(value) && value > 0) updateLeg(id, { [field]: value });
  };
  const draftOf = (id: string, field: 'quantity' | 'strike', value: number | undefined) => drafts[`${id}:${field}`] ?? (value === undefined ? '' : String(value));
  const settle = (id: string, field: 'quantity' | 'strike') => setDrafts((current) => { const next = { ...current }; delete next[`${id}:${field}`]; return next; });
  const updateLeg = (id: string, patch: Partial<StrategyLeg>) => { setPreset(null); setLegs((current) => current.map((leg) => leg.id === id ? { ...leg, ...patch } : leg)); };
  const addLeg = () => { setPreset(null); setLegs((current) => current.length >= MAX_LEGS ? current : [...current, { id: crypto.randomUUID(), kind: 'call', side: 'long', quantity: 1, strike: Math.round(spot), expiry: current.find((leg) => leg.expiry)?.expiry || nextMonthlyExpiry(Date.now()) }]); };
  const save = () => {
    const label = name.trim().slice(0, 60) || `${symbol} ${preset ? STRATEGY_PRESETS.find((item) => item.id === preset)!.label.toLowerCase() : 'strategy'}`;
    const next = validOptionScenarios([{ id: crypto.randomUUID(), name: label, symbol, legs, volatility, dividendYield, savedAt: Date.now() }, ...scenarios].slice(0, 100));
    if (!next) { setNotice('Every leg needs a quantity, and options need a strike and an expiry.'); return; }
    const kept = changeScenarios(next); setName('');
    setNotice(kept ? `Saved “${label}” with its model inputs. Unified Memory gets it next.` : `The storage of this device is full. “${label}” is sent to Unified Memory only: keep this page open for a moment.`);
  };
  const open = (id: string) => {
    const scenario = scenarios.find((item) => item.id === id); if (!scenario) return;
    setLegs(scenario.legs); setVolText(String(Math.round(scenario.volatility * 1000) / 10)); setYieldText(String(Math.round(scenario.dividendYield * 10000) / 100)); setPreset(null);
    setNotice(`Opened “${scenario.name}” at today’s price and rate.`);
  };
  const ask = () => report && onResearch?.(marketResearchRequest(`Options scenario · ${symbol}`,
    `Review this ${symbol} options scenario. The values are Black–Scholes model values with the stated volatility, not market quotes. Check whether the volatility assumption is reasonable against recent realized volatility and upcoming events (earnings, filings), explain the risks, and say what would change the outcome. Do not place trades.`,
    { symbol, spot, volatility, volatilityBasis, dividendYield, rate: latestCurve ? `Treasury curve ${latestCurve.date}` : 'unavailable', legs, netCost: Math.round(report.netCost * 100) / 100,
      greeks: report.greeks, breakevens: report.breakevens.map((value) => Math.round(value * 100) / 100), maxProfit: report.maxProfit, maxLoss: report.maxLoss, realized }, [symbol]));

  // The payoff chart: profit and loss at the first expiry (solid) and today (dashed) around the current price.
  const strikes = legs.flatMap((leg) => leg.strike ? [leg.strike] : []);
  const domain = [Math.max(0, Math.min(spot * 0.7, ...strikes.map((strike) => strike * 0.9))), Math.max(spot * 1.3, ...strikes.map((strike) => strike * 1.1))];
  const points = report?.curve.filter((point) => point.spot >= domain[0] && point.spot <= domain[1]) || [];
  const values = points.flatMap((point) => [point.atHorizon, point.today]).concat(0);
  const yMin = Math.min(...values), yMax = Math.max(...values), pad = (yMax - yMin) * 0.08 || 1;
  const sx = (value: number) => LEFT + (value - domain[0]) / (domain[1] - domain[0]) * (W - LEFT - RIGHT);
  const sy = (value: number) => TOP + (yMax + pad - value) / (yMax - yMin + 2 * pad) * (H - TOP - BOTTOM);
  const path = (key: 'atHorizon' | 'today') => points.map((point, index) => `${index ? 'L' : 'M'}${sx(point.spot).toFixed(1)},${sy(point[key]).toFixed(1)}`).join('');
  const [hover, setHover] = useState<{ spot: number; atHorizon: number; today: number } | null>(null);
  const chartId = useId().replace(/[^A-Za-z0-9]/g, '');
  const onPointer = (event: ReactPointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect(), x = (event.clientX - box.left) / box.width * W;
    const price = domain[0] + (x - LEFT) / (W - LEFT - RIGHT) * (domain[1] - domain[0]);
    setHover(points.reduce<typeof points[number] | null>((best, point) => !best || Math.abs(point.spot - price) < Math.abs(best.spot - price) ? point : best, null));
  };
  const status = getQuoteDisplayStatus(quote);
  const horizonDate = report ? new Date(report.horizon).toISOString().slice(0, 10) : '';
  // The worst and best outcomes in view and break-even (zero), without labels that would collide.
  const yTicks = [yMin, 0, yMax].map((value) => Math.round(value)).filter((value, index, all) => all.findIndex((other) => Math.abs(sy(other) - sy(value)) < 14) === index);
  const xTicks = Array.from({ length: 5 }, (_, index) => domain[0] + (domain[1] - domain[0]) * index / 4);

  return (
    <section ref={section} className="stock-options" aria-label={`${symbol} options model`}>
      <header>
        <div><Sigma size={14} aria-hidden="true" /><h3>Options model</h3><small>Black–Scholes values from your volatility · not market quotes</small></div>
        <nav aria-label="Strategy">{STRATEGY_PRESETS.map((item) => <button key={item.id} type="button" aria-pressed={preset === item.id} onClick={() => usePreset(item.id)}>{item.label}</button>)}</nav>
      </header>

      <div className="stock-options-inputs">
        <div className="stock-options-field"><label><span>Underlying price</span><input inputMode="decimal" value={spotText} placeholder={livePrice.toFixed(2)} onChange={(event) => setSpotText(event.target.value)} /></label>
          <small>{spotText ? <>What-if price · <button type="button" onClick={() => setSpotText('')}>use {status.label.toLowerCase()} {money(livePrice)}</button></> : <ProvenanceChip provenance={quoteProvenance(quote)} />}</small></div>
        <div className="stock-options-field"><label><span>Volatility, % a year</span><input inputMode="decimal" value={volText} placeholder={(volatility * 100).toFixed(1)} onChange={(event) => setVolText(event.target.value)} /></label>
          <small>{volatilityBasis === 'entered' ? 'Entered' : volatilityBasis === 'placeholder 30%' ? 'Placeholder until history loads' : `Using ${volatilityBasis}`}
            {realized?.month ? <> · <button type="button" onClick={() => setVolText((realized.month! * 100).toFixed(1))}>1M {(realized.month * 100).toFixed(1)}%</button></> : null}
            {realized?.year ? <> · <button type="button" onClick={() => setVolText((realized.year! * 100).toFixed(1))}>1Y {(realized.year * 100).toFixed(1)}%</button></> : null}</small></div>
        <div className="stock-options-field"><label><span>Risk-free rate</span><span className="stock-options-readout">{!latestCurve && curve === null && curveError ? '0% used' : latestCurve ? `${(rate(report?.legs.find((leg) => leg.kind !== 'stock')?.years || 0.25) * 100).toFixed(2)}%` : '—'}</span></label>
          <small>{curve ? <ProvenanceChip provenance={curveProvenance(curve)} /> : curveError || 'Reading the Treasury curve…'}</small></div>
        <div className="stock-options-field"><label><span>Dividend yield, %</span><input inputMode="decimal" value={yieldText} onChange={(event) => setYieldText(event.target.value)} /></label><small>Entered; continuous</small></div>
      </div>

      <div className="stock-options-legs">
        <table>
          <thead><tr><th scope="col">Side</th><th scope="col">Type</th><th scope="col">Quantity</th><th scope="col">Strike</th><th scope="col">Expiry</th><th scope="col">Model price</th><th scope="col">Delta</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
          <tbody>{legs.map((leg, index) => { const priced = report?.legs[index]; return <tr key={leg.id}>
            <td><select aria-label={`Side, leg ${index + 1}`} value={leg.side} onChange={(event) => updateLeg(leg.id, { side: event.target.value as StrategyLeg['side'] })}><option value="long">Long</option><option value="short">Short</option></select></td>
            <td><select aria-label={`Type, leg ${index + 1}`} value={leg.kind} onChange={(event) => { const kind = event.target.value as StrategyLeg['kind']; updateLeg(leg.id, kind === 'stock' ? { kind, strike: undefined, expiry: undefined, quantity: 100 } : { kind, strike: leg.strike || Math.round(spot), expiry: leg.expiry || nextMonthlyExpiry(Date.now()), quantity: leg.kind === 'stock' ? 1 : leg.quantity }); }}>
              <option value="call">Call</option><option value="put">Put</option><option value="stock">Shares</option></select></td>
            <td><input aria-label={`${leg.kind === 'stock' ? 'Shares' : 'Contracts'}, leg ${index + 1}`} inputMode="decimal" value={draftOf(leg.id, 'quantity', leg.quantity)} onChange={(event) => typed(leg.id, 'quantity', event.target.value)} onBlur={() => settle(leg.id, 'quantity')} /></td>
            <td>{leg.kind === 'stock' ? '—' : <input aria-label={`Strike, leg ${index + 1}`} inputMode="decimal" value={draftOf(leg.id, 'strike', leg.strike)} onChange={(event) => typed(leg.id, 'strike', event.target.value)} onBlur={() => settle(leg.id, 'strike')} />}</td>
            <td>{leg.kind === 'stock' ? '—' : <DateField aria-label={`Expiry, leg ${index + 1}`} value={leg.expiry} min={new Date().toISOString().slice(0, 10)} onValueChange={(value) => updateLeg(leg.id, { expiry: value })} />}</td>
            <td>{priced ? money(priced.price) : '—'}</td>
            <td>{priced ? priced.greeks.delta.toFixed(2) : '—'}</td>
            <td><button type="button" className="stock-options-remove" aria-label="Remove leg" disabled={legs.length === 1} onClick={() => { setPreset(null); setLegs((current) => current.filter((item) => item.id !== leg.id)); }}><Trash2 size={13} aria-hidden="true" /></button></td>
          </tr>; })}</tbody>
        </table>
        <button type="button" className="stock-options-add" onClick={addLeg} disabled={legs.length >= MAX_LEGS}><Plus size={13} aria-hidden="true" />Add leg</button>
        {offDays.map((day) => <p key={day} className="stock-options-quiet" role="status">{dateLabel(day)} is {isMarketHoliday(day) ? 'a US market holiday' : 'a weekend'}: listed options for that week expire on {dateLabel(onOrBeforeTradingDay(day))}. The model uses the date you entered.</p>)}
      </div>

      {!report ? <p className="stock-options-quiet">Every leg needs a quantity above zero; options need a strike and an expiry.</p> : <>
        <dl className="stock-options-results">
          <div><dt>{report.netCost >= 0 ? 'Net cost' : 'Net credit'}</dt><dd>{money(Math.abs(report.netCost))}</dd><small>{report.netCost >= 0 ? 'paid' : 'received'} at model prices</small></div>
          <div><dt>Max profit</dt><dd className="is-up">{report.maxProfit === 'unlimited' ? 'Unlimited' : money(report.maxProfit)}</dd><small>at {dateLabel(horizonDate)}</small></div>
          <div><dt>Max loss</dt><dd className="is-down">{report.maxLoss === 'unlimited' ? 'Unlimited' : money(report.maxLoss)}</dd><small>at {dateLabel(horizonDate)}</small></div>
          <div><dt>Break-even</dt><dd>{report.breakevens.length ? report.breakevens.map((value) => money(value)).join(' · ') : 'None'}</dd><small>underlying price at {dateLabel(horizonDate)}</small></div>
        </dl>
        <dl className="stock-options-greeks" aria-label="Position greeks">
          <div><dt>Delta</dt><dd>{report.greeks.delta.toFixed(1)}</dd><small>shares</small></div>
          <div><dt>Gamma</dt><dd>{report.greeks.gamma.toFixed(2)}</dd><small>shares per $1</small></div>
          <div><dt>Theta</dt><dd>{money(report.greeks.theta)}</dd><small>per day</small></div>
          <div><dt>Vega</dt><dd>{money(report.greeks.vega)}</dd><small>per volatility point</small></div>
          <div><dt>Rho</dt><dd>{money(report.greeks.rho)}</dd><small>per rate point</small></div>
        </dl>
        <figure className="stock-options-chart">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" onPointerMove={onPointer} onPointerLeave={() => setHover(null)}
            aria-label={`Profit and loss of the position at ${dateLabel(horizonDate)} and today, for underlying prices from ${money(domain[0], 0)} to ${money(domain[1], 0)}. Break-even ${report.breakevens.map((value) => money(value)).join(' and ') || 'none'}.`}>
            <defs>
              <clipPath id={`gain-${chartId}`}><rect x={LEFT} y={0} width={W} height={sy(0)} /></clipPath>
              <clipPath id={`loss-${chartId}`}><rect x={LEFT} y={sy(0)} width={W} height={H} /></clipPath>
            </defs>
            {yTicks.map((tick, index) => <g key={index} className="stock-options-grid"><line x1={LEFT} x2={W - RIGHT} y1={sy(tick)} y2={sy(tick)} /><text x={LEFT - 8} y={sy(tick) + 3.5}>{compact(tick)}</text></g>)}
            {xTicks.map((tick, index) => <text key={index} className="stock-options-xtick" x={sx(tick)} y={H - 10}>{money(tick, 0)}</text>)}
            <path className="stock-options-fill is-gain" clipPath={`url(#gain-${chartId})`} d={`${path('atHorizon')}L${sx(points.at(-1)?.spot || 0)},${sy(0)}L${sx(points[0]?.spot || 0)},${sy(0)}Z`} />
            <path className="stock-options-fill is-loss" clipPath={`url(#loss-${chartId})`} d={`${path('atHorizon')}L${sx(points.at(-1)?.spot || 0)},${sy(0)}L${sx(points[0]?.spot || 0)},${sy(0)}Z`} />
            <line className="stock-options-zero" x1={LEFT} x2={W - RIGHT} y1={sy(0)} y2={sy(0)} />
            <path className="stock-options-today" d={path('today')} />
            <path className="stock-options-expiry" d={path('atHorizon')} />
            <g className="stock-options-now"><line x1={sx(spot)} x2={sx(spot)} y1={TOP} y2={H - BOTTOM} /><text x={sx(spot)} y={TOP - 4}>{spotText ? 'What-if' : 'Now'} {money(spot)}</text></g>
            {report.breakevens.filter((value) => value >= domain[0] && value <= domain[1]).map((value) => <circle key={value} className="stock-options-breakeven" cx={sx(value)} cy={sy(0)} r={3.5} />)}
            {hover && <g className="stock-options-hover"><line x1={sx(hover.spot)} x2={sx(hover.spot)} y1={TOP} y2={H - BOTTOM} /><circle cx={sx(hover.spot)} cy={sy(hover.atHorizon)} r={3} /></g>}
          </svg>
          <figcaption>
            <span className="stock-options-legend"><i className="is-expiry" aria-hidden="true" />At {dateLabel(horizonDate)}<i className="is-today" aria-hidden="true" />Today, model</span>
            {hover ? <span>At {money(hover.spot)}: {money(hover.atHorizon)} at expiry · {money(hover.today)} today</span> : <span>Point at the chart to read a price.</span>}
          </figcaption>
        </figure>
      </>}

      {visible && <ScenarioMemory scenarios={scenarios} apply={(items) => changeScenarios(validOptionScenarios(items) || [])} />}
      <footer>
        <p>Model values: European exercise (US equity options are American), constant volatility and rate, continuous dividend yield, 100 shares per contract, no fees or bid–ask spread. Rates are the Treasury curve at each leg’s maturity. Not market quotes and not probabilities; nothing is traded.</p>
        <div className="stock-options-actions">
          {scenarios.some((item) => item.symbol === symbol) && <select aria-label="Open a saved scenario" value="" onChange={(event) => open(event.target.value)}>
            <option value="">Saved scenarios…</option>{scenarios.filter((item) => item.symbol === symbol).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}
          <input aria-label="Scenario name" placeholder="Name this scenario" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
          <button type="button" onClick={save} disabled={!report}>Save to Memory</button>
          {onResearch && <button type="button" onClick={ask} disabled={!report}>Ask AI about it</button>}
        </div>
        {notice && <p role="status" className="stock-options-notice">{notice}</p>}
      </footer>
    </section>
  );
}

/** Keeps the saved scenarios in step with Memory; mounted once the section is near the screen, so opening an asset reads
 * nothing until the options model is wanted. */
function ScenarioMemory({ scenarios, apply }: { scenarios: OptionScenario[]; apply(items: unknown[]): void }) {
  useStockListMemory('option-scenarios', scenarios, apply, SCENARIOS_KEY);
  return null;
}
