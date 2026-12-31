import { useLayoutEffect, useReducer, useRef } from 'react';
import type { WorldMemoryEdge, WorldMemoryNode } from '../../../types/worldMemory';

type Graph = { nodes: WorldMemoryNode[]; edges: WorldMemoryEdge[] };
type Frame = { graph: Graph; owner: string; shownAt: number };

/** The data owner commits every raw page so Stop always keeps what arrived.
 * For a burst of large append-only pages, share the last complete drawing for
 * up to 350 ms. Replacements, access/scope changes and the final page go
 * straight through. Keep no queue and retain only the displayed graph. */
export function pendingProjectionMs(previous: Frame | undefined, current: Graph, owner: string, now: number) {
  if (!previous || previous.owner !== owner || previous.graph === current) return 0;
  const last = previous.graph.nodes;
  const growth = current.nodes.length - last.length;
  if (last.length < 4800 || growth <= 0 || growth >= 9600) return 0;
  // The loader appends immutable objects. A changed reference anywhere in the
  // prefix means this is not an append and old data must leave the screen.
  for (let i = 0; i < last.length; i++) if (current.nodes[i] !== last[i]) return 0;
  const edges = previous.graph.edges;
  if (edges.length > current.edges.length) return 0;
  for (let i = 0; i < edges.length; i++) if (current.edges[i] !== edges[i]) return 0;
  return Math.max(0, 350 - (now - previous.shownAt));
}

export function useProgressiveGraph(graph: Graph, owner: string, streaming: boolean) {
  const shown = useRef<Frame | undefined>(undefined);
  const [, wake] = useReducer((n: number) => n + 1, 0);
  const delay = streaming ? pendingProjectionMs(shown.current, graph, owner, performance.now()) : 0;
  const visible = delay ? shown.current!.graph : graph;
  useLayoutEffect(() => {
    if (delay) {
      const timer = setTimeout(wake, Math.ceil(delay));
      return () => clearTimeout(timer);
    }
    if (shown.current?.graph !== graph || shown.current.owner !== owner) {
      shown.current = { graph, owner, shownAt: performance.now() };
    }
  }, [graph, owner, delay]);
  return visible;
}
