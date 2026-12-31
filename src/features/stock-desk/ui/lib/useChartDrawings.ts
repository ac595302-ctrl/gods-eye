import { useCallback, useState, useSyncExternalStore } from 'react';
import { validChartDrawings, MAX_DRAWINGS, type ChartDrawing } from '../../shared/chartDrawings';
import { useStockListMemory } from './stockListsMemory';

const KEY = 'alco_chart_drawings';
const read = (): ChartDrawing[] => { try { return validChartDrawings(JSON.parse(localStorage.getItem(KEY) || '[]')) || []; } catch { return []; } };
/** One list for every chart of this window, so two charts of an instrument show the same lines at once. */
let current: ChartDrawing[] | null = null;
const listeners = new Set<() => void>();
const snapshot = () => (current ??= read());
const publish = (next: ChartDrawing[]) => {
  current = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* Memory keeps the list */ }
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The operator's chart drawings: this device's copy at once, and the one canonical record in Unified Memory through the
 * desk's list path. `undo` steps back through this view's own changes. */
export function useChartDrawings() {
  const drawings = useSyncExternalStore(subscribe, snapshot), [past, setPast] = useState<ChartDrawing[][]>([]);
  const change = useCallback((next: ChartDrawing[]) => { setPast((steps) => [...steps.slice(-19), snapshot()]); publish(next); }, []);
  const add = useCallback((drawing: ChartDrawing) => { const list = snapshot(); if (list.length >= MAX_DRAWINGS) return false; change([...list, drawing]); return true; }, [change]);
  const update = useCallback((drawing: ChartDrawing) => change(snapshot().map((item) => item.id === drawing.id ? { ...drawing, updatedAt: new Date().toISOString() } : item)), [change]);
  const remove = useCallback((id: string) => change(snapshot().filter((item) => item.id !== id)), [change]);
  const undo = () => { const last = past[past.length - 1]; if (last) { publish(last); setPast(past.slice(0, -1)); } };
  useStockListMemory('chart-drawings', drawings, (items) => publish(validChartDrawings(items) || []), KEY);
  return { drawings, add, update, remove, undo, canUndo: past.length > 0 };
}
export type ChartDrawingStore = ReturnType<typeof useChartDrawings>;
