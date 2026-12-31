import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { stableHash } from "../../../../utils/stableHash";
import type { MarketResearchRequest } from "./marketResearchRequest";
export type StockMemoryReceipt = {
  sourceId: string;
  snapshotId: string;
  instruments: Array<{ symbol: string; objectId: string }>;
  graphRevision: number;
  snapshotRevision?: number;
  sourceVersion?: string;
  sourceGeneration?: number;
  policyRevision?: string;
  current?:boolean;
  deskDisplay?:boolean;
};

/** `enabled: false` for a view that keeps its own Memory records (the call room), so no generic snapshot is sent. */
export function useStockMemory(view: string, request: MarketResearchRequest, enabled = true, receiptSource?:string) {
  enabled = enabled && !request.drawingKey && !request.privatePositions;
  const [state, setState] = useState<{
    key: string;
    receipt?: StockMemoryReceipt;
    error?: string;
  }>({ key: "" });
  const [retryAttempt, setRetryAttempt] = useState({key: '', value: 0});
  const snapshot=request.snapshot as Record<string,unknown>|null;
  const bound=view==='terminal'&&receiptSource&&snapshot?.chart
    ? {...snapshot,chart:{...snapshot.chart as Record<string,unknown>,receiptSource}}:snapshot;
  const payload = {
      title: request.title,
      view,
      symbols: request.symbols,
      snapshot: request.drawingKey || request.privatePositions ? null : bound,
    },
    key = stableHash(payload)+(receiptSource||'');
  // Retry the captured bytes, including their original property order.
  const body = useMemo(() => JSON.stringify(payload), [key]);
  const visit = useMemo(()=>Date.now()+'-'+crypto.randomUUID(), [key,enabled]);
  const liveKey = useRef(key); liveKey.current = key;
  const stateRef = useRef(state); stateRef.current = state;
  const attempt = retryAttempt.key === key ? retryAttempt.value : 0;
  const retry = useCallback(() => {
    if (liveKey.current !== key || stateRef.current.key !== key || !stateRef.current.error) return;
    // A double click cannot enqueue overlapping retries. The effect owns one request.
    stateRef.current = {key}; setState({key});
    setRetryAttempt(previous => ({key, value: previous.key === key ? previous.value + 1 : 1}));
  }, [key]);
  useEffect(() => {
    if (!enabled) { setState({key:""}); return; }
    setState({ key });
    const controller = new AbortController();
    // Coalesce draft changes; retain only a stable, bounded view snapshot.
    const timer = setTimeout(() => {
      const deadline = AbortSignal.timeout(15_000);
      fetch("/api/alco/market/workspace-memory", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-Stock-Capture": visit },
        body,
        signal: AbortSignal.any([controller.signal, deadline]),
      })
        .then(async (response) => {
          if (!response.ok) throw Error(`This snapshot could not be saved to Memory (HTTP ${response.status}).`);
          const value = await response.json();
          if (typeof value.snapshotId !== 'string' || !value.snapshotId || typeof value.sourceId !== 'string' || !value.sourceId || !Array.isArray(value.instruments) || !Number.isSafeInteger(value.graphRevision) || value.graphRevision < 0 || value.instruments.some((item: any) => !item || typeof item.symbol !== 'string' || typeof item.objectId !== 'string'))
            throw Error("Memory receipt unavailable");
          return value as StockMemoryReceipt;
        })
        .then((receipt) => {
          if (controller.signal.aborted) return;
          if (receipt.current===false) throw Error('A newer observation is active. Reopen this view to review it.');
          setState({ key, receipt });
        })
        .catch((error) => {
          if (!controller.signal.aborted)
            setState({ key, error: deadline.aborted ? "Memory did not confirm this save in time. Retry this snapshot." : error.message });
        });
    }, attempt ? 0 : 1600);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, attempt, enabled, visit]);
  return {...(enabled && state.key === key ? state : { key }), retry};
}
