import type { WorldMemoryNode } from '../../../types/worldMemory';

// "Load all of Unified Memory" (owner, 26 Nov 2026). Pure rules for one run; the Neural Map owns the state and
// pages through its existing graph read. The total is the server's record count, never an estimate.

export type NeuralLoadAllPhase = 'counting' | 'confirm' | 'loading' | 'done' | 'stopped' | 'failed';
export interface NeuralLoadAllRun {
  phase: NeuralLoadAllPhase;
  /** Server count of records in scope, or null when the count could not be read. */
  total: number | null;
  /** Node cap the run raised through the node-limit control. */
  cap: number;
  /** Restarts after Unified Memory changed between two pages (stale cursor). */
  restarts: number;
  notice?: string;
  /** The final page had a continuation even if no count was requested. */
  moreAtCap?: boolean;
}

/** Restarts from the newest records before a run stops and says why. */
export const NEURAL_LOAD_ALL_MAX_RESTARTS = 2;

/** Smallest node-cap option that holds `total` records; the largest option when it does not fit. */
export function neuralLoadAllCap(total: number, options: readonly number[]) {
  const sorted = [...options].sort((a, b) => a - b);
  return sorted.find((limit) => limit >= total) ?? sorted[sorted.length - 1];
}

/** Whether the run must say, before it starts, that the map cannot show every record. */
export function neuralLoadAllNeedsConfirmation(total: number | null, maxCap: number) {
  return total === null || total > maxCap;
}

export function isStaleGraphCursorNotice(notice: string | undefined) {
  return /graph cursor is stale/i.test(notice || '');
}

const count = (value: number) => value.toLocaleString('en-US');

/** One line for the toolbar status: loaded records of the server's count, and how the run ended. When the current
 * view hides some loaded records (the header's Nodes counts only what the view shows), the line says how many it shows,
 * so "All 3,528 records loaded" never reads as a contradiction of "Nodes 2,625" (native check, 27 Nov 2026). */
export function neuralLoadAllStatus(run: NeuralLoadAllRun, loaded: number, shown = loaded) {
  const line = neuralLoadAllPhaseStatus(run, loaded);
  return line && run.phase !== 'loading' && shown < loaded ? `${line} · ${count(shown)} shown in this view` : line;
}

function neuralLoadAllPhaseStatus(run: NeuralLoadAllRun, loaded: number) {
  const of = run.total !== null && loaded <= run.total ? `${count(loaded)} of ${count(run.total)}` : `${count(loaded)}`;
  const capped = run.total !== null && run.total > run.cap;
  switch (run.phase) {
    case 'counting': return 'Counting records in Unified Memory…';
    case 'confirm': return '';
    case 'loading': return `Loading all: ${of} records`;
    case 'stopped': return `Stopped: ${of} records kept`;
    case 'failed': return `Load all stopped: ${of} records kept`;
    case 'done': return run.moreAtCap && !capped
      ? `${count(loaded)} records loaded · More available beyond the map limit`
      : capped
      ? `${count(loaded)} of ${count(run.total!)} records: the map limit is ${count(run.cap)}`
      : run.total !== null && loaded < run.total
        ? `${of} records loaded (Unified Memory changed while loading)`
        : `All ${count(loaded)} records loaded`;
  }
}

/** An append consumes its previous immutable node-array index. Replacing the
 * array (refresh, scope change, withdrawal, restore) starts from its own nodes.
 * Remove the old entry before extending so a failed or abandoned append cannot
 * give another reader membership from a page it never committed. */
export type GraphPageMembership = { ids: Set<string>; keys: Set<string> };
export function takeGraphPageMembership(cache: WeakMap<WorldMemoryNode[], GraphPageMembership>, previous?: WorldMemoryNode[]) {
  if (previous) {
    const held = cache.get(previous);
    if (held) {
      cache.delete(previous);
      return held;
    }
  }
  const ids = new Set<string>(), keys = new Set<string>();
  for (const item of previous || []) {
    ids.add(item.id);
    keys.add(item.nodeKey);
  }
  return { ids, keys };
}
