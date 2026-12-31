import {consistentSources} from '../../shared/strategyReceipt';
import type { SimulationResult, StrategyRules } from '../../shared/strategySimulation';
import type { PortfolioRules } from '../../shared/portfolioSimulation';
import type { StrategyDiagnostics } from '../../shared/strategyDiagnostics';

/** Strategy Lab's measured runs on this device, read by the Lab and by the Strategies home (24 Nov 2026), so the home
 * can list them without loading the Lab. Each run keeps its inputs, source and result as measured. */
export const STRATEGY_RUNS_KEY = 'stock_strategy_lab_runs_v1';
export type StrategyRun = {
  report?: StrategyDiagnostics;
  months?: number;
  id: string;
  createdAt: number;
  symbols: string[];
  rules: StrategyRules;
  /** Present on a target-weight run; `rules` then only holds its capital and costs. */
  portfolio?: PortfolioRules;
  result: SimulationResult;
  dataHash: string;
  inputHash: string;
  history?: import('../../shared/strategyReceipt').StrategySource[];
  source: string;
  /** The market thesis written beside the run when it was saved. */
  thesis?: string;
  /** Closed trades left out of a saved copy to keep it within its bound (oldest first); the totals include them. */
  tradesOmitted?: number;
};
export function readStrategyRuns(): StrategyRun[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STRATEGY_RUNS_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((item) => item?.result?.curve?.length && item.rules && Array.isArray(item.symbols)&&
      (item.history===undefined||consistentSources(item.history,item.symbols,item.result,item.createdAt))).slice(0, 8) : [];
  } catch {
    return [];
  }
}
