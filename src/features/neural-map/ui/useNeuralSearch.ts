import { useEffect, useRef, useState } from 'react';
import { buildNeuralSearchIndex, neuralSearchRecord, searchNeuralIndex, type NeuralSearchResult } from './neuralSearch';

export function useNeuralSearch(nodes: Array<{ id: string }>, query: string, enabled = true) {
  const generation = useRef(0);
  const [result, setResult] = useState<{ query: string; nodes: typeof nodes; value: NeuralSearchResult } | null>(null);
  const worker = useRef<Worker | null>(null);
  const fallback = useRef<ReturnType<typeof buildNeuralSearchIndex> | null>(null);
  const currentQuery = useRef(query);
  currentQuery.current = query;
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let fallingBack = false;
    const startFallback = () => {
      if (disposed || fallingBack) return;
      fallingBack = true;
      if (worker.current) {
        worker.current.onmessage = null;
        worker.current.onerror = null;
        worker.current.terminate();
        worker.current = null;
      }
      // Re-project only on failure. A healthy worker's error-handler closure
      // must not retain the uploaded record/alias array on the main thread.
      fallback.current = buildNeuralSearchIndex(nodes.map(neuralSearchRecord), () => disposed);
      const current = ++generation.current;
      const fallbackQuery = currentQuery.current;
      void fallback.current.then((index) => searchNeuralIndex(index, fallbackQuery, () => disposed || current !== generation.current))
        .then((value) => { if (!disposed && current === generation.current) setResult({ query: fallbackQuery, nodes, value }); });
    };
    try {
      const instance = new Worker(new URL('./neuralSearch.worker.ts', import.meta.url), { type: 'module' });
      worker.current = instance;
      instance.onerror = startFallback;
      instance.postMessage({ records: nodes.map(neuralSearchRecord), generation: ++generation.current });
    } catch { startFallback(); }
    return () => {
      disposed = true;
      generation.current += 1;
      if (worker.current) {
        worker.current.onmessage = null;
        worker.current.onerror = null;
        worker.current.terminate();
        worker.current = null;
      }
      fallback.current = null;
    };
  }, [nodes, enabled]);
  useEffect(() => {
    if (!enabled) {
      // A resting view may keep an already settled, exact query result. Do not
      // retain a superseded graph or empty-query index while the owner is idle.
      setResult(previous => query.trim() && previous?.nodes === nodes && previous.query === query ? previous : null);
      return;
    }
    const current = ++generation.current;
    const instance = worker.current;
    if (instance) {
      instance.onmessage = (event) => {
        if (event.data.generation === generation.current) setResult({ query, nodes, value: event.data.result });
      };
      instance.postMessage({ query, generation: current });
    } else if (fallback.current) {
      void fallback.current.then((index) => searchNeuralIndex(index, query, () => current !== generation.current))
        .then((value) => { if (current === generation.current) setResult({ query, nodes, value }); });
    }
    return () => { generation.current += 1; };
  }, [nodes, query, enabled]);
  return result?.nodes === nodes && result.query === query ? result.value : null;
}
