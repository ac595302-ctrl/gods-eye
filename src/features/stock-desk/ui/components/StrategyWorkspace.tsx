import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, MessageSquareText, Play, Pause, Ruler, SkipForward, X } from 'lucide-react';
import { lazy } from '../../../../platform/lazyView';
import LoadingSkeleton from '../../../../shared/ui/LoadingSkeleton';
import { SectionHead } from '../../../../shared/ui/hubParts';
import { stableHash } from '../../../../utils/stableHash';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import AssetIdentity from './AssetIdentity';
import { DeskComposer, MiniArea, modelChoice, ScopeMenu } from './DeskParts';
import { LinePicture, shortDay } from './LinePicture';
import { getCandles, keptCandles } from '../lib/api';
import {strategyHistory,strategyWindow,verifyMeasurement} from '../../shared/strategyHistory';
import {historyLabel,type StrategySource} from '../../shared/strategyReceipt';
import { priceText } from '../lib/marketNumbers';
import { keepStrategyRun } from '../lib/keepStrategyRun';
import { marketResearchRequest, type MarketResearchRequest } from '../lib/marketResearchRequest';
import { readStrategyRuns } from '../lib/strategyRuns';
import { diagnoseStrategy } from '../../shared/strategyDiagnostics';
import { describeStrategyRules, STRATEGY_RECIPES } from '../../shared/strategyRecipes';
import { DESK_RULES, replayDay, ruleSentence, runPicture, type DeskRule, type RunPicture } from '../../shared/strategyReplay';
import { simulateStrategy, type DailyBar, type SimulationResult, type StrategyRules } from '../../shared/strategySimulation';

const Experiments = lazy(() => import('./StrategyLabView').then((module) => ({ default: module.StrategyLabView })));
const pct = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)}%`, side = (value: number) => value > 0 ? 'up' : value < 0 ? 'down' : undefined;
const CAPITAL = 10_000, COST_BPS = 5, SOURCE = 'Yahoo Finance daily OHLC via Stock Desk candle API; source may revise history.';
type Measured = { rule: DeskRule; settings: StrategyRules; result: SimulationResult; picture: RunPicture } | { rule: DeskRule; error: string };
const measure = (rule: DeskRule, symbol: string, bars: DailyBar[], start: number): Measured => {
  const settings: StrategyRules = { capital: CAPITAL, exposurePct: 100, feeBps: COST_BPS, slippageBps: COST_BPS, guard: 'none', combine: 'all', ...rule.rule, startTime: start };
  try { const result = simulateStrategy({ [symbol]: bars }, settings); verifyMeasurement(result,bars,start); return { rule, settings, result, picture: runPicture(result, bars) }; } catch (reason) { return { rule, error: reason instanceof Error ? reason.message : 'This rule could not be measured.' }; }
};

/** Strategies (owner, 24 Nov 2026: "Where is the strategies menu/view???"; drawn again 20 Dec 2026): one rule measured on
 * one stock, the same stock under other rules, a replay of the run, and the message box of the shared Codex conversation,
 * which starts nothing until a question is sent. Strategy Lab, the recipes and the saved runs stay one press away. */
export function StrategyWorkspace(props: { watchlist: string[]; initialAssets?: string[]; onSelectAsset(symbol: string): void; onResearch(request: MarketResearchRequest): void; onContext?(request: MarketResearchRequest): void }) {
  const { onContext } = props, [view, setView] = useState<'home' | 'lab'>('home'), [labTab, setLabTab] = useState<'build' | 'saved'>('build'), [labCount, setLabCount] = useState<number | null>(null);
  const [labStart, setLabStart] = useState<{ recipeId?: string; rules?: DeskRule['rule']; months?: number; tab?: 'build' | 'saved'; sequence: number }>({ sequence: 0 });
  const [assets, setAssets] = useState((props.initialAssets?.length ? props.initialAssets : props.watchlist.slice(0, 3)).join(', '));
  const symbols = useMemo(() => [...new Set(assets.toUpperCase().split(/[\s,;]+/).filter((symbol) => /^[A-Z0-9.\-^=]{1,24}$/.test(symbol)))].slice(0, 8), [assets]);
  useEffect(() => { if (props.initialAssets?.length) setAssets(props.initialAssets.slice(0, 8).join(', ')); }, [props.initialAssets?.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const [chosen, setChosen] = useState(''), symbol = symbols.includes(chosen) ? chosen : symbols[0] || '', [ruleId, setRuleId] = useState(DESK_RULES[0].id), [years, setYears] = useState<1 | 5>(1);

  // ---- The measurement: source prices, then arithmetic on this computer ----
  const [read, setRead] = useState<{ key: string; bars?: DailyBar[]; evidence?:StrategySource; start: number; error?: string }>(() => {
    // Read a moment ago: the first frame has the picture.
    const range=strategyWindow(years*12,50);
    const kept=symbol?keptCandles(symbol,'D',range.from,range.to):undefined;
    if(kept)try{
      const {rows,evidence}=strategyHistory(kept,symbol,range);
      return {key:symbol+':'+years+':0',start:range.start,bars:rows,evidence};
    }catch{ /* A partial chart cannot warm a strategy. Retry once through its owner. */ }
    return { key: '', start: 0 };
  }), [again, setAgain] = useState(0), key = symbol ? `${symbol}:${years}:${again}` : '';
  useEffect(() => {
    if (!key || view !== 'home' || read.key === key && read.bars) return;
    const owner = new AbortController(), range=strategyWindow(years*12,50);
    const timer = setTimeout(()=>void getCandles(symbol,'D',range.from,range.to,
      AbortSignal.any([owner.signal,AbortSignal.timeout(30_000)])).then(raw=>{
        if(owner.signal.aborted)return;
        const {rows,evidence}=strategyHistory(raw,symbol,range);
        setRead({key,start:range.start,bars:rows,evidence});
      }).catch(error=>{
        if(!owner.signal.aborted)setRead({key,start:range.start,error:error instanceof Error?error.message:'Price history unavailable.'});
      }),250);
    return () => { clearTimeout(timer); owner.abort(); };
  }, [key, view]); // eslint-disable-line react-hooks/exhaustive-deps
  const bars = read.key === key ? read.bars : undefined, all = useMemo(() => bars ? DESK_RULES.map((rule) => measure(rule, symbol, bars, read.start)) : [], [bars, symbol, read.start]);
  const main = all.find((item) => item.rule.id === ruleId), run = main && 'result' in main ? main : null, rule = DESK_RULES.find((item) => item.id === ruleId)!;

  // ---- Replay ----
  const [line, setLine] = useState<'return' | 'price'>('return'), [at, setAt] = useState<number | null>(null), [playing, setPlaying] = useState(false), last = run ? run.picture.dates.length - 1 : 0;
  useEffect(() => { setAt(null); setPlaying(false); }, [key, ruleId, view]);
  const ownerWindow = useOwnerWindow();
  useEffect(() => { if (!playing || view!=='home') return; const step = Math.max(1, Math.round(last / 250)), timer = startVisibilityOwnedInterval(() => setAt((now) => Math.min(last, (now ?? 0) + step)), 90, { runOnResume: false, ownerWindow }); return () => timer.stop(); }, [playing, last, view]);
  useEffect(() => { if (at !== null && at >= last) setPlaying(false); }, [at, last]);
  const replay = run && bars && at !== null && at<=last ? replayDay(run.picture, bars, run.settings, at) : null;
  const marks = useMemo(() => run?.picture.marks.map((mark) => ({ ...mark, text: `${mark.kind === 'buy' ? 'Bought' : 'Sold'} at ${priceText(mark.price)}` })) || [], [run]);

  // ---- Saved runs, the lab, and Ask AI ----
  const [notice, setNotice] = useState(''), [savedTick, setSavedTick] = useState(0), runs = useMemo(() => readStrategyRuns(), [view, savedTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const openLab = (start: Omit<typeof labStart, 'sequence'>) => { setLabStart((now) => ({ ...start, sequence: now.sequence + 1 })); setLabTab(start.tab || 'build'); setView('lab'); };
  const showLab = (tab: 'build' | 'saved') => { setLabTab(tab); setView('lab'); };
  const save = () => {
    if (!run || !bars || !read.evidence) return;
    const {startTime:_start,...inputs}=run.settings;
    const source = { [symbol]: bars }, months = years * 12; let problem = '';
    keepStrategyRun({ id: crypto.randomUUID(), createdAt: Date.now(), symbols: [symbol], months, rules: run.settings, result: run.result, report: diagnoseStrategy(source, run.settings, run.result), dataHash: stableHash(source), inputHash: stableHash({ symbols: [symbol], rules: inputs, months }), source: SOURCE, history:[read.evidence], thesis: `${rule.name}: ${ruleSentence(rule.rule, symbol)}` }, (text) => { problem = text; setNotice(text); });
    setSavedTick((tick) => tick + 1); if (!problem) setNotice(`Saved “${rule.name}” on ${symbol}. It is in Saved.`);
  };
  const request = useMemo(() => marketResearchRequest('Strategy research', 'Help me develop a source-backed investment strategy for these assets. Clarify my goal, horizon and risk constraints first when missing. Use dated public evidence and explicit assumptions. Propose simple, testable rules, compare an appropriate baseline, discuss failure conditions, and use market_strategy only for supported historical experiments. Never invent performance or execute trades.', {
    workspace: 'strategies', symbols, basis: 'Operator-selected research universe; no allocation or strategy has been approved.',
    onView: run ? { symbol, rule: rule.name, words: ruleSentence(rule.rule, symbol), settings: run.settings, from: run.picture.dates[0], to: run.picture.dates.at(-1), returnPct: run.result.returnPct, justHoldPct: run.result.benchmarkPct, worstFallPct: run.picture.worstRule, worstFallHoldPct: run.picture.worstHold, buysAndSells: run.picture.marks.length, costsUsd: run.result.costs, assumptions: run.result.assumptions, source: SOURCE, history:read.evidence } : null,
    otherRules: all.filter((item) => item.rule.id !== ruleId).map((item) => ({ rule: item.rule.name, returnPct: 'result' in item ? item.result.returnPct : null })),
  }, symbols, { hiddenInstruction: true }), [symbols, run, rule, symbol, all, ruleId, read.evidence]);
  useEffect(() => { if (view === 'home') onContext?.(request); }, [view, request, onContext]);
  const [words, setWords] = useState(''), [scope, setScope] = useState<'test' | 'talk'>('test');
  const send = () => { props.onResearch({ ...request, question: scope === 'test' ? `${words.trim()}\n\nTest this rule on ${symbols.join(', ') || 'the assets'} with the historical experiment tool before you answer, and say when the tool cannot express it.` : words.trim() }); setWords(''); };

  const first = run?.picture.dates[0], end = run?.picture.dates.at(-1), figures = run && (replay ? [['This rule', pct(replay.rule), `${replay.trades} ${replay.trades === 1 ? 'trade' : 'trades'} so far`], ['Just hold', pct(replay.hold), 'the same days'], ['Price', priceText(replay.price), 'at the close'], ['It is in', replay.holding ? 'The stock' : 'Cash', shortDay(replay.date, true)]]
    : [['This rule', pct(run.result.returnPct), `after ${run.picture.marks.length} ${run.picture.marks.length === 1 ? 'trade' : 'trades'}`], ['Just hold', pct(run.result.benchmarkPct), 'the same days'], ['Worst fall', pct(run.picture.worstRule), 'this rule'], ['Worst fall', pct(run.picture.worstHold), 'just hold']]);
  return <section className="desk-list desk-rules" aria-label="Strategies">
    <h1 className="sr-only">Strategies</h1>
    <div className="desk-watch-bar"><nav aria-label="Strategies views">
      <button type="button" className="ge-tab" aria-pressed={view === 'home'} onClick={() => setView('home')}>Overview</button>
      <button type="button" className="ge-tab" aria-pressed={view === 'lab' && labTab === 'build'} onClick={() => showLab('build')}>Build &amp; test</button>
      <button type="button" className="ge-tab" aria-pressed={view === 'lab' && labTab === 'saved'} onClick={() => showLab('saved')}>Saved ({labCount ?? runs.length})</button></nav>
      {view === 'home' && <label className="ge-field desk-rules-assets"><span>Stocks</span><input aria-label="Strategy research assets" value={assets} maxLength={220} placeholder="AAPL, MSFT" spellCheck={false} autoComplete="off" onChange={(event) => setAssets(event.target.value)} /></label>}</div>
    {view === 'lab' ? <div className="stock-strategies-lab"><Suspense fallback={<LoadingSkeleton label="Opening Strategy Lab" shape="block" height={260} />}>
      <Experiments key={labStart.sequence} {...props} initialAssets={symbols} initialRecipeId={labStart.recipeId} initialRules={labStart.rules} initialMonths={labStart.months} initialTab={labStart.tab} tab={labTab} onTab={setLabTab} onSavedCount={setLabCount} onAssets={setAssets} /></Suspense></div>
    : <div className="desk-rules-grid">
      <section className="ge-card desk-rule-card" aria-label="The rule on view">
        <header><div><h2>{rule.name}</h2><p>{symbol ? ruleSentence(rule.rule, symbol) : 'Write a ticker in Stocks to measure a rule on it.'}</p></div>
          {symbols.length > 0 && <span className="desk-rule-stocks" role="group" aria-label="Stock to measure">{symbols.map((item) => <button key={item} type="button" aria-pressed={item === symbol} aria-label={`Measure on ${item}`} title={item} onClick={() => setChosen(item)}><AssetIdentity symbol={item} /></button>)}</span>}</header>
        {run && figures ? <>
          <dl className="desk-rule-figures">{figures.map(([label, value, note], index) => <div key={index}><dt>{label}</dt><dd>{value}</dd><small>{note}</small></div>)}</dl>
          <LinePicture dates={run.picture.dates} values={line === 'return' ? run.picture.rule : run.picture.price} against={line === 'return' ? run.picture.hold : undefined} format={line === 'return' ? pct : priceText} axis baseline={line === 'return' ? 0 : undefined} marks={marks} until={at ?? undefined} height={260}
            name={line === 'return' ? 'This rule' : symbol} againstName="Just hold" label={`${rule.name} on ${symbol}, ${shortDay(first!, true)} to ${shortDay(end!, true)}: ${pct(run.result.returnPct)}, just hold ${pct(run.result.benchmarkPct)}`} onPick={at === null ? undefined : (index) => { setPlaying(false); setAt(index); }} />
          <div className="desk-rule-under"><span role="group" aria-label="Line">{([['return', 'Return'], ['price', 'Trades on the price']] as const).map(([id, label]) => <button key={id} type="button" className="ge-tab" aria-pressed={line === id} onClick={() => setLine(id)}>{label}</button>)}</span>
            <span className="desk-rule-key"><i data-kind="buy" />bought<i data-kind="sell" />sold</span></div>
          {replay ? <div className="desk-replay" role="group" aria-label="Replay">
            <div><button type="button" className="ge-btn ge-btn-icon" aria-label="Day before" disabled={at === 0} onClick={() => { setPlaying(false); setAt(at! - 1); }}><ChevronLeft strokeWidth={1.5} aria-hidden="true" /></button>
              <button type="button" className="ge-btn ge-btn-icon ge-btn-primary" aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (at! >= last) setAt(0); setPlaying(!playing); }}>{playing ? <Pause strokeWidth={1.5} aria-hidden="true" /> : <Play strokeWidth={1.5} aria-hidden="true" />}</button>
              <button type="button" className="ge-btn ge-btn-icon" aria-label="Next day" disabled={at! >= last} onClick={() => { setPlaying(false); setAt(at! + 1); }}><ChevronRight strokeWidth={1.5} aria-hidden="true" /></button>
              <button type="button" className="ge-btn" disabled={!run.picture.marks.some((mark) => mark.index > at!)} onClick={() => { setPlaying(false); setAt(run.picture.marks.find((mark) => mark.index > at!)!.index); }}><SkipForward strokeWidth={1.5} aria-hidden="true" />Next trade</button>
              <button type="button" className="ge-btn ge-btn-icon" aria-label="Close the replay" onClick={() => { setPlaying(false); setAt(null); }}><X strokeWidth={1.5} aria-hidden="true" /></button></div>
            <input type="range" className="desk-slider desk-slider-plain" min={0} max={last} value={at!} aria-label="Day of the replay" aria-valuetext={shortDay(replay.date, true)} onChange={(event) => { setPlaying(false); setAt(Number(event.target.value)); }} />
            <p><strong>{shortDay(replay.date, true)}.</strong> {replay.today.length ? `${replay.today.map((mark) => `${mark.kind === 'buy' ? 'It buys' : 'It sells'} at ${priceText(mark.price)}`).join('. ')}.` : replay.holding ? 'It holds the stock.' : 'It waits in cash.'}{replay.before.length ? ` Known before the open: ${replay.before.map((item) => `${item.label} ${item.value === undefined ? 'not yet' : priceText(item.value)}`).join(', ')}.` : ''}</p>
          </div> : <div className="desk-actions"><button type="button" className="ge-btn ge-btn-primary" onClick={() => openLab({ rules: rule.rule, months: years * 12 })}>Change the rule</button>
            <button type="button" className="ge-btn" onClick={() => setYears(years === 1 ? 5 : 1)}>Test on {years === 1 ? '5 years' : '1 year'}</button>
            <button type="button" className="ge-btn" onClick={() => { setAt(0); setPlaying(true); }}><Play strokeWidth={1.5} aria-hidden="true" />Replay it</button>
            <button type="button" className="ge-btn" onClick={save}>Save</button></div>}
          {notice && <p role="status" className="desk-rule-note">{notice}</p>}
          <p className="desk-counts">{shortDay(first!, true)} to {shortDay(end!, true)}, daily prices. Signals use the previous close and trade at the next open. Stops can execute during the session. Each trade costs a fee of 0.05% and 0.05% of the price. Dividends and tax are not in it. It describes the past.</p>
          {read.evidence&&<details className="desk-counts"><summary>Price history</summary>{SOURCE} {historyLabel([read.evidence])}</details>}
        </> : <div className="desk-rule-wait">{!symbol ? null : read.key === key && (read.error || (main && 'error' in main)) ? <><p role="alert">{read.error || (main as { error: string }).error}</p><button type="button" className="ge-btn" onClick={() => setAgain(again + 1)}>Try again</button></> : <LoadingSkeleton label="Reading daily prices" shape="block" height={380} />}</div>}
      </section>
      <div className="desk-rules-side">
        <SectionHead title="The same stock, other rules" note="Dotted: just hold it" />
        <ul className="desk-rule-cards">{DESK_RULES.filter((item) => item.id !== ruleId).map((item) => { const other = all.find((value) => value.rule.id === item.id), done = other && 'result' in other ? other : null; return <li key={item.id}><button type="button" className="ge-card" aria-label={`Show ${item.name}`} onClick={() => setRuleId(item.id)}><span><strong>{item.name}</strong>{done && <b data-tone={side(done.result.returnPct)}>{pct(done.result.returnPct)}</b>}</span><small>{item.short}</small><MiniArea height={62} values={done?.picture.rule || []} against={done?.picture.hold} label={done ? `${item.name}: ${pct(done.result.returnPct)}; just hold ${pct(done.result.benchmarkPct)}` : ''} /></button></li>; })}</ul>
        <DeskComposer label="Describe a rule in your own words" placeholder="Describe a rule in your own words…" value={words} onChange={setWords} onSend={send} sendLabel="Send to the conversation" onModel={() => props.onResearch(modelChoice(request))}
          controls={<ScopeMenu<'test' | 'talk'> value={scope} onChange={setScope} options={[{ id: 'test', label: 'Tests before it answers', text: 'The model measures your rule on past prices first.', icon: <Ruler size={15} strokeWidth={1.5} aria-hidden="true" /> }, { id: 'talk', label: 'Talks it through', text: 'The model asks about your goal and risk, and proposes rules.', icon: <MessageSquareText size={15} strokeWidth={1.5} aria-hidden="true" /> }]} />} />
      </div>
      {runs.length > 0 && <section aria-label="Your experiments" className="desk-rules-wide"><SectionHead title="Saved runs"><button type="button" className="ge-btn ge-btn-small" onClick={() => showLab('saved')}>See all</button></SectionHead>
        <ul className="desk-rule-cards">{runs.slice(0, 4).map((item) => <li key={item.id}><button type="button" className="ge-card" aria-label={`Open ${item.symbols.join(', ')} in Saved`} onClick={() => showLab('saved')}><span><strong>{item.symbols.join(', ')}</strong><b data-tone={side(item.result.returnPct)}>{pct(item.result.returnPct)}</b></span><small>{item.portfolio ? 'A portfolio of target weights' : describeStrategyRules(item.rules)}, {new Date(item.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</small><MiniArea height={48} values={item.result.curve.map((point) => point.equity)} against={item.result.curve.map((point) => point.benchmark)} label="" /></button></li>)}</ul></section>}
      <section aria-label="Start from a recipe" className="desk-rules-wide"><SectionHead title="More rules to start from" note="Each one opens in Build & test" />
        <ul className="ge-card desk-recipes">{STRATEGY_RECIPES.map((recipe) => <li key={recipe.id}><button type="button" aria-label={`Test ${recipe.name}`} onClick={() => openLab({ recipeId: recipe.id })}><span><strong>{recipe.name}</strong><small>{recipe.engine === 'portfolio' ? 'Several stocks' : 'One stock at a time'}</small></span><span>{recipe.idea}<small>Watch for: {recipe.weakness}</small></span><ChevronRight size={17} strokeWidth={1.5} aria-hidden="true" /></button></li>)}</ul></section>
    </div>}
  </section>;
}
