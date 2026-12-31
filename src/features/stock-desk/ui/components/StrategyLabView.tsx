import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { lazy } from "../../../../platform/lazyView";
import {
  ArrowUpRight,
  Download,
  Play,
  Save,
  Target,
  Trash2,
} from "lucide-react";
import StrategyDiagnostics from "./StrategyDiagnostics";
import { EquityCurve } from "./StrategyEquityCurve";
import { strategyRunFlow } from "../../shared/strategyRunFlow";
import {
  diagnoseStrategy,
  type StrategyDiagnostics as Diagnostics,
} from "../../shared/strategyDiagnostics";
import { useAppStore } from "../../../../store/useAppStore";
import { getCandles } from "../lib/api";
import {strategyHistory,strategyWindow,verifyMeasurement} from '../../shared/strategyHistory';
import {historyLabel,type StrategySource} from '../../shared/strategyReceipt';
import { readSavedStrategies } from "../lib/savedStrategiesStorage";
import { stableHash } from "../../../../utils/stableHash";
import { simulatePortfolio, warmupBars, type PortfolioResult, type PortfolioRules } from "../../shared/portfolioSimulation";
import { DEFAULT_PORTFOLIO, describePortfolio, strategySentence, diagnosePortfolio, PORTFOLIO_METHOD_LABELS, STRATEGY_RECIPES, type PortfolioConfig, type StrategyRecipe } from "../../shared/strategyRecipes";
import { NumberField, PortfolioControls, RunComparison, WalkForwardPanel } from "./PortfolioLabParts";
import {
  simulateStrategy,
  SIMULATION_ASSUMPTIONS,
  type StrategyRules,
  type SimulationResult,
  type DailyBar,
} from "../../shared/strategySimulation";
import {
  downloadMarketReceipt,
  marketResearchRequest,
  type MarketResearchRequest,
} from "../lib/marketResearchRequest";
import { readStrategyRuns as savedRuns, STRATEGY_RUNS_KEY as KEY, type StrategyRun as Run } from "../lib/strategyRuns";
import { markStrategyRunSent, mergeStrategyRuns, readRetainedStrategyRuns, STRATEGY_EXPERIMENTS_FEATURE, strategyExperimentItem, strategyExperimentMemory, strategyRunsSent } from "../lib/strategyExperimentMemory";
import { withdrawAppMemory } from "../../../../platform/memory/adapter/appDataAdapter";
import { useRunningWork } from '../../../../platform/sessions/runningWork';
const money = (n: number) =>
  n.toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
const StageFlowChart = lazy(() => import("../../../../components/flow/StageFlowChart"));
const pct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
export function StrategyLabView({
  onSelectAsset,
  watchlist,
  initialAssets = [],
  initialRecipeId,
  initialRules,
  initialMonths,
  initialTab = "build",
  tab: givenTab,
  onTab,
  onSavedCount,
  onAssets,
  onResearch,
  onContext,
}: {
  onSelectAsset(symbol: string): void;
  watchlist: string[];
  initialAssets?: string[];
  /** A recipe chosen on the Strategies home fills the controls when the Lab opens. */
  initialRecipeId?: string;
  /** The rule on view on the Strategies home, when a person changes it there. */
  initialRules?: Partial<StrategyRules>;
  initialMonths?: number;
  initialTab?: "build" | "saved";
  /** The Strategies tab row owns the switch when it is given; alone, the lab keeps its own. */
  tab?: "build" | "saved";
  onTab?(tab: "build" | "saved"): void;
  onSavedCount?(count: number): void;
  onAssets?(text: string): void;
  onResearch(request: MarketResearchRequest): void;
  onContext?(request: MarketResearchRequest): void;
}) {
  const [symbolsText, setSymbolsText] = useState(
      (initialAssets.length ? initialAssets : watchlist.slice(0, 3)).join(", "),
    ),
    [months, setMonths] = useState(6),
    [thesis, setThesis] = useState("");
  const [rules, setRules] = useState<Omit<StrategyRules, "startTime">>({
    rule: "trend",
    fast: 20,
    slow: 50,
    capital: 10000,
    exposurePct: 100,
    feeBps: 5,
    slippageBps: 5,
    guard: "none",
    combine: "all",
  });
  const addAppData = useAppStore((state) => state.addAppData),
    removeAppData = useAppStore((state) => state.removeAppData);
  const [runs, setRuns] = useState<Run[]>(savedRuns),
    [run, setRun] = useState<Run | null>(null),
    [bars, setBars] = useState<Record<string, DailyBar[]> | null>(null),
    [busy, setBusy] = useState(false),
    [failedRead,setFailedRead] = useState(false),
    [error, setError] = useState(""),
    [ownTab, setOwnTab] = useState<"build" | "saved">(initialTab),
    [engine, setEngine] = useState<"rule" | "portfolio">("rule"),
    [portfolio, setPortfolio] = useState<PortfolioConfig>(DEFAULT_PORTFOLIO),
    [recipeId, setRecipeId] = useState(""),
    [compared, setCompared] = useState<string[]>([]),
    [flowOpen, setFlowOpen] = useState(false),
    [summaryOnly, setSummaryOnly] = useState(0);
  const [legacy] = useState(readSavedStrategies),
    [legacySelected, setLegacySelected] = useState<string | null>(null),
    control = useRef<AbortController | null>(null),
    controls = useRef<HTMLDivElement>(null),
    owner = useRef(0);
  const tab = givenTab ?? ownTab;
  const setTab = (next: "build" | "saved") => { setOwnTab(next); onTab?.(next); };
  const savedCount = runs.length + legacy.length;
  useEffect(() => onSavedCount?.(savedCount), [savedCount, onSavedCount]);
  const symbols = useMemo(
    () => [
      ...new Set(
        symbolsText
          .toUpperCase()
          .split(/[\s,;]+/)
          .filter(Boolean),
      ),
    ],
    [symbolsText],
  );
  const inputHash = stableHash(engine === "portfolio" ? { symbols, rules: { capital: rules.capital, feeBps: rules.feeBps, slippageBps: rules.slippageBps }, portfolio, months } : { symbols, rules, months });
  const recipe = STRATEGY_RECIPES.find((item) => item.id === recipeId);
  const applyRecipe = (item: StrategyRecipe) => {
    setRecipeId(item.id);
    setEngine(item.engine);
    if (item.engine === "portfolio") {
      setPortfolio({ ...DEFAULT_PORTFOLIO, ...item.config });
      // Enough history for an out-of-sample check, shown in the History control and still editable.
      setMonths((current) => Math.max(current, 24));
    }
    else setRules((previous) => ({ ...previous, stopLossPct: 0, trailingStopPct: 0, takeProfitPct: 0, ...item.rule, combine: "all" }));
  };
  useEffect(() => {
    // The list reported below comes back here; rewriting the text then would undo what is being typed.
    const own = symbols.filter((value) => /^[A-Z0-9.\-^=]{1,24}$/.test(value)).slice(0, 8);
    if (initialAssets.length && own.join("|") !== initialAssets.join("|"))
      setSymbolsText(initialAssets.slice(0, 8).join(", "));
  }, [initialAssets.join("|")]);
  // The Strategies home measures the list that was last on view here.
  useEffect(() => onAssets?.(symbolsText), [symbolsText]);
  useEffect(() => {
    const chosen = STRATEGY_RECIPES.find((item) => item.id === initialRecipeId);
    if (chosen) applyRecipe(chosen);
    else if (initialRules) { setRules((previous) => ({ ...previous, stopLossPct: 0, trailingStopPct: 0, takeProfitPct: 0, ...initialRules })); if (initialMonths) setMonths(initialMonths); }
    // Applied once, when the Lab opens from a recipe on the Strategies home.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialRecipeId]);
  useEffect(
    () => () => {
      owner.current++;
      control.current?.abort();
    },
    [],
  );
  // Saved experiments are read back from Unified Memory; the device list is a cache of the newest eight. A local
  // read with no provider or model call. Runs this device already confirmed in Memory are not read again.
  useEffect(() => {
    const reading = new AbortController(), local = savedRuns(), sent = strategyRunsSent(localStorage);
    void readRetainedStrategyRuns(new Set(local.filter((item) => sent.has(item.id)).map((item) => item.id)), undefined, reading.signal)
      .then((read) => {
        if (reading.signal.aborted) return;
        const here = new Set(local.map((item) => item.id));
        for (const item of read.runs) if (here.has(item.id)) markStrategyRunSent(localStorage, item.id, Date.now());
        // Unsupported can also mean an invalid receipt. Opening the list never rewrites a saved source.
        setSummaryOnly(read.summaryOnly.filter((id) => !here.has(id)).length);
        setRuns((current) => mergeStrategyRuns(current, read.runs));
      })
      .catch((failure) => { if (!reading.signal.aborted) console.warn("Saved experiments could not be read from Unified Memory; this device's list is shown.", failure); });
    return () => reading.abort();
    // Read once, when the Lab opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const field = <K extends keyof typeof rules>(
    key: K,
    value: (typeof rules)[K],
  ) => setRules((previous) => ({ ...previous, [key]: value }));
  useRunningWork(busy, { label: 'Strategy Lab simulation', feature: 'alco', stop: () => control.current?.abort(),
    ended: () => error ? { title: 'A simulation did not finish', message: error, failed: true } : run ? { title: 'Simulation finished', message: run.symbols.join(', '), data: { section: 'strategies' } } : null });
  const simulate = async () => {
    if (busy) return;
    // An emptied number field has no value to run with; the last one typed must not stand in for it.
    if (controls.current?.querySelector("[data-unread]")) {
      setError("Fill in every number first.");
      return;
    }
    if (
      !symbols.length ||
      symbols.length > 8 ||
      symbols.some((s) => !/^[A-Z0-9.\-^=]{1,24}$/.test(s))
    ) {
      setError("Enter one to eight valid symbols, separated by commas.");
      return;
    }
    const generation = ++owner.current,
      controller = new AbortController();
    control.current?.abort();
    control.current = controller;
    setBusy(true);
    setError("");
    const timeout = setTimeout(
      () =>
        controller.abort(
          new DOMException(
            "Source history timed out. Retry the run.",
            "TimeoutError",
          ),
        ),
      30000,
    );
    try {
      const settings={...portfolio,capital:rules.capital,feeBps:rules.feeBps,slippageBps:rules.slippageBps};
      const range=strategyWindow(months,engine==='portfolio'?warmupBars({...settings,startTime:0}):rules.slow);
      const source:Record<string,DailyBar[]>={},history:StrategySource[]=[];
      // Keep one immutable date range for the batch and at most two concurrent reads.
      for(let index=0;index<symbols.length;index+=2){
        const batch=await Promise.all(symbols.slice(index,index+2).map(async symbol=>{
          const packet=await getCandles(symbol,'D',range.from,range.to,controller.signal);
          controller.signal.throwIfAborted();
          return strategyHistory(packet,symbol,range);
        }));
        for(const {rows,evidence} of batch){
          source[evidence.symbol]=rows;
          history.push(evidence);
        }
      }
      controller.signal.throwIfAborted();
      const applied={...rules,startTime:range.start};
      const appliedPortfolio:PortfolioRules|undefined=engine==='portfolio'?{...settings,startTime:range.start}:undefined;
      const portfolioResult=appliedPortfolio&&simulatePortfolio(source,appliedPortfolio);
      const result:SimulationResult=portfolioResult??simulateStrategy(source,applied);
      verifyMeasurement(result,source[symbols[0]],range.start);
      const report=appliedPortfolio&&portfolioResult?diagnosePortfolio(source,appliedPortfolio,portfolioResult):diagnoseStrategy(source,applied,result);
      if (generation !== owner.current) return;
      setRun({
        report,
        months,
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        symbols: [...symbols],
        rules: applied,
        ...(appliedPortfolio ? { portfolio: appliedPortfolio } : {}),
        result,
        history,
        dataHash: stableHash(source),
        inputHash,
        source:
          "Yahoo Finance daily OHLC via Stock Desk candle API; source may revise history.",
      });
      setFailedRead(false);
      setBars(source);
    } catch (e) {
      if (generation === owner.current) {
        setFailedRead(true);
        setError(
          e instanceof Error
            ? e.message
            : "The simulation could not be completed.",
        );
      }
    } finally {
      clearTimeout(timeout);
      controller.abort();
      if (generation === owner.current) setBusy(false);
    }
  };
  const currentResearch = useMemo(
    () =>
      marketResearchRequest(
        "Strategy review",
        "Review this strategy hypothesis and its simulation assumptions. Verify instrument suitability and source quality, identify look-ahead/survivorship risks, and propose explicit rule changes for me to apply. Use clear sections: Thesis, Dated evidence, Measured results, Failure conditions and Next experiment. Include a compact chart only when supplied observations support it. Propose explicit changes for me to apply. Do not invent performance or execute trades.",
        {
          thesis: thesis.slice(0, 1500),
          symbols,
          rules,
          ...(engine === "portfolio" ? { portfolio } : {}),
          months,
          run: !busy && !failedRead && run && run.inputHash===inputHash
            ? {
                createdAt: run.createdAt,
                symbols: run.symbols,
                rules: run.portfolio ?? run.rules,
                dataHash: run.dataHash,
                source: run.source,
                history: run.history,
                curve: run.result.curve
                  .filter(
                    (_, index) =>
                      index %
                        Math.max(
                          1,
                          Math.floor(run.result.curve.length / 60),
                        ) ===
                      0,
                  )
                  .slice(0, 80),
                checks: run.report,
                metrics: {
                  returnPct: run.result.returnPct,
                  benchmarkPct: run.result.benchmarkPct,
                  maxDrawdownPct: run.result.maxDrawdownPct,
                  costs: run.result.costs,
                  closedTrades: run.result.trades.length+(run.tradesOmitted||0),
                },
                assumptions: run.result.assumptions,
              }
            : null,
        },
        symbols,
      ),
    [thesis, symbols, rules, engine, portfolio, months, run, inputHash, busy, failedRead],
  );
  useEffect(() => onContext?.(currentResearch), [currentResearch, onContext]);
  const research = () => onResearch(currentResearch);
  const retain = (value: Run) => {
    const fail = (message: string) => setError(message);
    const item = strategyExperimentItem(value);
    if (!item) return fail("The run is saved on this device, but it is too large for Unified Memory.");
    const receipt = addAppData(STRATEGY_EXPERIMENTS_FEATURE, item, {
      memory: strategyExperimentMemory(),
      onDelivered: (failure) => failure ? fail("The run is saved on this device, but Unified Memory did not keep it. " + failure.message) : markStrategyRunSent(localStorage, value.id, Date.now()),
    });
    if (receipt.status === "rejected") fail("The run is saved on this device, but Unified Memory refused it.");
  };
  const save = () => {
    if (!run) return;
    const kept: Run = { ...run, thesis: thesis.trim() || undefined };
    if (!kept.thesis) delete kept.thesis;
    const next = [kept, ...runs.filter((item) => item.id !== kept.id)];
    setRun(kept);
    setRuns(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next.slice(0, 8)));
    } catch {
      setError(
        "Storage is full. Export this run or remove an older one.",
      );
    }
    retain(kept);
  };
  const load = (value: Run) => {
    ++owner.current;
    control.current?.abort();
    setBusy(false);
    setError("");
    setFailedRead(false);
    setRun(value);
    setMonths(value.months ?? 6);
    setThesis(value.thesis ?? "");
    setSymbolsText(value.symbols.join(", "));
    const { startTime: _start, ...config } = value.rules;
    setRules(config);
    setEngine(value.portfolio ? "portfolio" : "rule");
    if (value.portfolio) {
      const { startTime: _portfolioStart, endTime: _portfolioEnd, capital: _capital, feeBps: _fee, slippageBps: _slippage, ...kept } = value.portfolio;
      setPortfolio(kept);
    }
    setBars(null);
    setTab("build");
  };
  return (
    <div className="stock-workbench stock-strategy-lab">
      <h2 className="sr-only">Strategy Lab</h2>
      {tab === "build" ? (
        <>
          <section className="stock-lab-form">
            <div className="stock-lab-thesis">
              <label>
                Your idea
                <input
                  aria-label="Market thesis"
                  value={thesis}
                  maxLength={1500}
                  onChange={(e) => setThesis(e.target.value)}
                  placeholder="What would have to be true for this approach to work?"
                />
              </label>
              <button onClick={research}>Ask for a review</button>
            </div>
            <div className="stock-lab-recipes" aria-label="Strategy recipes">
              <span>Start with a pattern</span>
              {STRATEGY_RECIPES.map((item) => (
                <button key={item.id} aria-pressed={recipeId === item.id} onClick={() => applyRecipe(item)}>
                  {item.name}
                </button>
              ))}
            </div>
            {recipe && (
              <p className="stock-lab-recipe-note">
                {recipe.idea} <span>Watch for: {recipe.weakness}</span>
              </p>
            )}
            <div className="stock-lab-engine" role="group" aria-label="Simulation type">
              <button type="button" aria-pressed={engine === "rule"} onClick={() => setEngine("rule")}>One rule</button>
              <button type="button" aria-pressed={engine === "portfolio"} onClick={() => setEngine("portfolio")}>Target weights</button>
            </div>
            <div className="stock-lab-controls" ref={controls}>
              <label className="stock-lab-universe">
                Assets · equal capital
                <input
                  aria-label="Strategy assets"
                  value={symbolsText}
                  maxLength={220}
                  onChange={(e) => setSymbolsText(e.target.value)}
                  placeholder="SPY, QQQ, NVDA"
                />
              </label>
              <label>
                History
                <select
                  value={months}
                  onChange={(e) => setMonths(Number(e.target.value))}
                >
                  {[1, 3, 6, 12, 24, 36, 60].map((n) => (
                    <option key={n} value={n}>
                      {n} months
                    </option>
                  ))}
                </select>
              </label>
              {engine === "portfolio" ? <PortfolioControls value={portfolio} onChange={(next) => { setPortfolio(next); setRecipeId(""); }} /> : <>
              <label>
                Entry / exit rule
                <select
                  value={rules.rule}
                  onChange={(e) =>
                    setRules((previous) => ({
                      ...previous,
                      rule: e.target.value as StrategyRules["rule"],
                      ...(e.target.value === "hold"
                        ? { guard: "none" as const }
                        : {}),
                    }))
                  }
                >
                  <option value="trend">Fast SMA above slow SMA</option>
                  <option value="momentum">Positive lookback momentum</option>
                  <option value="dip">Buy the dip: 5% down in 5 sessions</option>
                  <option value="hold">Buy & hold benchmark</option>
                </select>
              </label>
              <label>
                Fast / lookback
                <NumberField
                  aria-label="Fast period"
                  min={2}
                  max={199}
                  value={rules.fast}
                  onValue={(next) => field("fast", next)}
                />
              </label>
              <label>
                Slow / warm-up
                <NumberField
                  aria-label="Slow period"
                  min={3}
                  max={200}
                  value={rules.slow}
                  onValue={(next) => field("slow", next)}
                />
              </label>
              </>}
              <label>
                Starting capital · USD
                <NumberField
                  aria-label="Starting capital"
                  min={100}
                  max={1e9}
                  value={rules.capital}
                  onValue={(next) => field("capital", next)}
                />
              </label>
              {engine === "rule" && (
              <label>
                Initial allocation · %
                <NumberField
                  aria-label="Maximum exposure"
                  min={1}
                  max={100}
                  value={rules.exposurePct}
                  onValue={(next) => field("exposurePct", next)}
                />
              </label>
              )}
              <label>
                Fee · basis points
                <NumberField
                  aria-label="Fee basis points"
                  min={0}
                  max={100}
                  value={rules.feeBps}
                  onValue={(next) => field("feeBps", next)}
                />
              </label>
              <label>
                Slippage · basis points
                <NumberField
                  aria-label="Slippage basis points"
                  min={0}
                  max={100}
                  value={rules.slippageBps}
                  onValue={(next) => field("slippageBps", next)}
                />
              </label>
              {engine === "rule" && <>
              <label>
                Stop loss · % (0 = off)
                <NumberField aria-label="Stop loss" min={0} max={99} value={rules.stopLossPct ?? 0} onValue={(next) => field("stopLossPct", next)} />
              </label>
              <label>
                Trailing stop · % (0 = off)
                <NumberField aria-label="Trailing stop" min={0} max={99} value={rules.trailingStopPct ?? 0} onValue={(next) => field("trailingStopPct", next)} />
              </label>
              <label>
                Take profit · % (0 = off)
                <NumberField aria-label="Take profit" min={0} max={99} value={rules.takeProfitPct ?? 0} onValue={(next) => field("takeProfitPct", next)} />
              </label>
              <label>
                Additional condition
                <select
                  aria-label="Additional strategy condition"
                  value={rules.guard || "none"}
                  disabled={rules.rule === "hold"}
                  onChange={(e) =>
                    field("guard", e.target.value as StrategyRules["guard"])
                  }
                >
                  <option value="none">None</option>
                  <option value="aboveSlow">Price above slow average</option>
                  <option value="positiveMomentum">
                    Positive lookback momentum
                  </option>
                </select>
              </label>
              <label>
                Combine conditions
                <select
                  aria-label="Combine strategy conditions"
                  disabled={!rules.guard || rules.guard === "none"}
                  value={rules.combine || "all"}
                  onChange={(e) =>
                    field("combine", e.target.value as StrategyRules["combine"])
                  }
                >
                  <option value="all">Require both · ALL</option>
                  <option value="any">Require either · ANY</option>
                </select>
              </label>
              </>}
            </div>
            <footer>
              <p className="stock-lab-rule-flow">{engine === "portfolio" ? `${describePortfolio(portfolio)}, set again ${portfolio.rebalance}; the rest stays in cash.` : `${strategySentence(rules)}${Number(rules.exposurePct) < 100 ? ` Up to ${rules.exposurePct}% of the money is at work.` : ""}`} A signal at one close is traded at the next open.</p>
              <button
                className="stock-primary"
                disabled={busy}
                onClick={() => void simulate()}
              >
                <Play size={15} />
                {busy ? "Loading source history…" : "Run simulation"}
              </button>
            </footer>
          </section>
          {error && (
            <p className="stock-tool-error" role="alert">
              {error}
            </p>
          )}
          {run && failedRead && <p className="stock-run-stale" role="status">The latest attempt failed. The result below is from the preceding run.</p>}
          {run && run.inputHash !== inputHash && (
            <p className="stock-run-stale" role="status">
              The rules changed. The result below is from the last finished
              run.
            </p>
          )}
          {run ? (
            <section className="stock-lab-result">
              <header>
                <div>
                  <small>
                    Run of {new Date(run.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                  </small>
                  <h2>
                    {run.symbols.map((symbol) => (
                      <button
                        key={symbol}
                        onClick={() => onSelectAsset(symbol)}
                      >
                        {symbol}
                        <ArrowUpRight size={12} />
                      </button>
                    ))}
                  </h2>
                </div>
                <div>
                  <button onClick={save}>
                    <Save size={14} />
                    {runs.some((item) => item.id === run.id)
                      ? "Saved"
                      : "Save run"}
                  </button>
                  <button
                    onClick={() =>
                      downloadMarketReceipt(
                        "stock-strategy-" + run.id + ".json",
                        {
                          ...run,
                          sourceBars: bars,
                          sourceBarsIncluded: Boolean(bars),
                        },
                      )
                    }
                  >
                    <Download size={14} />
                    Export run
                  </button>
                </div>
              </header>
              <div className="stock-run-metrics">
                {[
                  ["Return", pct(run.result.returnPct)],
                  ["Buy and hold", pct(run.result.benchmarkPct)],
                  ["Largest fall", run.result.maxDrawdownPct.toFixed(2) + "%"],
                  run.portfolio
                    ? ["Rebalances", String((run.result as PortfolioResult).rebalances ?? 0)]
                    : [
                        "Trades that gained",
                        run.result.winRatePct === null
                          ? "No closed trades"
                          : run.result.winRatePct.toFixed(1) + "%",
                      ],
                  ["Costs", money(run.result.costs)],
                ].map(([label, value]) => (
                  <div key={label}>
                    <small>{label}</small>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>
              <EquityCurve result={run.result} />
              {run.portfolio && <p className="stock-lab-portfolio-receipt">
                {PORTFOLIO_METHOD_LABELS[run.portfolio.method]} · {describePortfolio(run.portfolio)} · final weights {Object.entries((run.result as PortfolioResult).lastWeights || {}).map(([symbol, weight]) => `${symbol} ${(weight * 100).toFixed(1)}%`).join(", ")}
                {(run.result as PortfolioResult).notes?.map((note) => <span key={note}>{note}</span>)}
              </p>}
              {run.report && (
                <StrategyDiagnostics
                  report={run.report}
                  baseReturn={run.result.returnPct}
                />
              )}
              {run.portfolio && <WalkForwardPanel key={run.id} bars={bars} rules={run.portfolio} />}
              {!run.portfolio && <details>
                <summary>
                  {run.result.trades.length+(run.tradesOmitted||0)} closed trades ·{" "}
                  {!!run.tradesOmitted&&<>{run.tradesOmitted} oldest omitted · </>}
                  {run.result.openPositions} open positions
                </summary>
                <div className="stock-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Asset</th>
                        <th>Entry at next open</th>
                        <th>Exit at next open</th>
                        <th>Net P/L</th>
                      </tr>
                    </thead>
                    <tbody>
                      {run.result.trades.slice(-100).map((trade, i) => (
                        <tr key={i}>
                          <td>{trade.symbol}</td>
                          <td>
                            {new Date(
                              trade.entryTime * 1000,
                            ).toLocaleDateString()}
                          </td>
                          <td>
                            {new Date(
                              trade.exitTime * 1000,
                            ).toLocaleDateString()}
                          </td>
                          <td>{money(trade.netPnl)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>}
              <details className="stock-lab-run-flow" onToggle={(event) => setFlowOpen(event.currentTarget.open)}>
                <summary>How this was measured</summary>
                {flowOpen && <div className="stock-lab-run-chart"><Suspense fallback={<p role="status">Loading chart…</p>}><StageFlowChart ariaLabel="How this run was measured" legend={["done", "waiting"]} {...strategyRunFlow({
                  symbols: run.symbols,
                  barCounts: run.history?Object.fromEntries(run.history.map(item=>[item.symbol,item.count])):bars && run.symbols.every((symbol) => bars[symbol]) ? Object.fromEntries(run.symbols.map((symbol) => [symbol, bars[symbol].length])) : null,
                  ruleLabel: run.portfolio ? PORTFOLIO_METHOD_LABELS[run.portfolio.method] : run.rules.rule[0].toUpperCase() + run.rules.rule.slice(1),
                  feeBps: run.rules.feeBps,
                  slippageBps: run.rules.slippageBps,
                  tradesOmitted: run.tradesOmitted,
                  result: run.result,
                  report: run.report,
                  saved: runs.some((item) => item.id === run.id),
                  dataHash: run.dataHash,
                })}/></Suspense></div>}
              </details>
              <details><summary>Price history</summary><p>{historyLabel(run.history)}</p></details>
              <footer>
                <span>{run.source}</span>
                <span>{run.result.observations} daily prices</span>
              </footer>
            </section>
          ) : null}
          <details className="stock-assumptions">
            <summary>What a run measures, and what it leaves out</summary>
            <ul>
              {SIMULATION_ASSUMPTIONS.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
            <p>Options and borrowed money are not part of a run.</p>
          </details>
        </>
      ) : (
        <section className="stock-run-archive">
          <h2>Saved experiments</h2>
          {!runs.length && <p>No run is saved yet.</p>}
          {summaryOnly > 0 && <p>{summaryOnly === 1 ? "One older experiment was" : `${summaryOnly} older experiments were`} saved before complete runs were kept. {summaryOnly === 1 ? "Its" : "Their"} summary and measured results are in Unified Files.</p>}
          {compared.length > 1 && <RunComparison runs={compared.flatMap((id) => { const item = runs.find((value) => value.id === id); return item ? [{ id: item.id, createdAt: item.createdAt, symbols: item.symbols, ruleLabel: item.portfolio ? describePortfolio(item.portfolio) : item.rules.rule, startTime: item.result.startTime, endTime: item.result.endTime, returnPct: item.result.returnPct, benchmarkPct: item.result.benchmarkPct, maxDrawdownPct: item.result.maxDrawdownPct, costs: item.result.costs, initialCapital: item.result.initialCapital }] : []; })} />}
          {runs.map((item) => (
            <article key={item.id}>
              <button onClick={() => load(item)}>
                <strong>{item.symbols.join(" · ")}</strong>
                <span>
                  {item.portfolio ? PORTFOLIO_METHOD_LABELS[item.portfolio.method] : item.rules.rule} · {pct(item.result.returnPct)} · largest fall{" "}
                  {item.result.maxDrawdownPct.toFixed(1)}%
                </span>
                <small>
                  {new Date(item.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                </small>
              </button>
              <label className="stock-run-compare-pick">
                <input type="checkbox" aria-label={"Compare run " + item.id} checked={compared.includes(item.id)} disabled={!compared.includes(item.id) && compared.length >= 3} onChange={(event) => setCompared((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} />
                Compare
              </label>
              <button
                aria-label={"Delete run " + item.id}
                onClick={() => {
                  const next = runs.filter((run) => run.id !== item.id);
                  localStorage.setItem(KEY, JSON.stringify(next.slice(0, 8)));
                  setRuns(next);
                  removeAppData(STRATEGY_EXPERIMENTS_FEATURE, item.id);
                  // Deleting a saved run withdraws its Memory record too; Unified Files can restore it from Trash.
                  void withdrawAppMemory(STRATEGY_EXPERIMENTS_FEATURE, item.id, "strategy_run_deleted")
                    .catch((failure) => console.warn("Unified Memory withdrawal of a deleted run failed.", { id: item.id, failure }));
                }}
              >
                <Trash2 size={15} />
              </button>
            </article>
          ))}
          {legacy.length > 0 && (
            <>
              <h2>Older plans</h2>
              <p>
                These plans are from an earlier version. Their numbers were not measured by this simulator.
              </p>
              {legacy.map((item) => (
                <article key={item.id}>
                  <div>
                    <button
                      onClick={() =>
                        setLegacySelected(
                          legacySelected === item.id ? null : item.id,
                        )
                      }
                    >
                      <strong>
                        {item.name || item.title || "Saved strategy"}
                      </strong>
                      <small>Its own numbers, not measured here</small>
                    </button>
                    {legacySelected === item.id && (
                      <pre>{JSON.stringify(item, null, 2).slice(0, 60000)}</pre>
                    )}
                  </div>
                  <button
                    aria-label="Download this plan"
                    title="Download this plan"
                    onClick={() =>
                      downloadMarketReceipt(
                        "legacy-strategy-" + item.id + ".json",
                        item,
                      )
                    }
                  >
                    <Download size={15} />
                  </button>
                </article>
              ))}
            </>
          )}
        </section>
      )}
    </div>
  );
}
