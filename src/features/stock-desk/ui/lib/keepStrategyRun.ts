import { useAppStore } from '../../../../store/useAppStore';
import { markStrategyRunSent, STRATEGY_EXPERIMENTS_FEATURE, strategyExperimentItem, strategyExperimentMemory } from './strategyExperimentMemory';
import { readStrategyRuns, STRATEGY_RUNS_KEY, type StrategyRun } from './strategyRuns';

/** Saves one measured run: the newest eight on this device, and the whole run in Memory under its own ID, as Strategy Lab
 * does. Calls `onProblem` with plain words when one of the two refuses it. */
export function keepStrategyRun(run: StrategyRun, onProblem: (text: string) => void) {
  try { localStorage.setItem(STRATEGY_RUNS_KEY, JSON.stringify([run, ...readStrategyRuns().filter((item) => item.id !== run.id)].slice(0, 8))); }
  catch { onProblem('This device has no room for the run. Remove an older saved run.'); }
  const item = strategyExperimentItem(run); if (!item) { onProblem('The run is saved on this device, but it is too large for your Memory.'); return; }
  const receipt = useAppStore.getState().addAppData(STRATEGY_EXPERIMENTS_FEATURE, item, { memory: strategyExperimentMemory(), onDelivered: (failure) => failure ? onProblem(`The run is saved on this device, but your Memory did not keep it. ${failure.message}`) : markStrategyRunSent(localStorage, run.id, Date.now()) });
  if (receipt.status === 'rejected') onProblem('The run is saved on this device, but your Memory refused it.');
}
