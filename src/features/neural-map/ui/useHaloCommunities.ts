import { useEffect, useState } from 'react';
import { haloEdgeInputJob, type HaloEdgeInput } from './neuralCommunityDetection';
import type { NeuralGraphModeData, NeuralGraphModeLink, NeuralGraphModeNode } from './neuralGraphTypes';

export type HaloCommunityResult = { id: string; nodeIds: string[]; density: number };
const SLICE_MS = 6;

/** Communities for the optional halo layer. Link weights are read in ~6 ms slices between frames;
 * detection runs in a worker. One request per graph: a newer graph, turning Halos off or unmounting
 * retires the slice loop and the worker, and a late answer for an older graph is ignored. */
export function useHaloCommunities<Node extends NeuralGraphModeNode, Link extends NeuralGraphModeLink>(
  active: boolean, graph: NeuralGraphModeData<Node, Link>,
): HaloCommunityResult[] {
  const [communities, setCommunities] = useState<HaloCommunityResult[]>([]);
  useEffect(() => {
    if (!active) { setCommunities([]); return; }
    let disposed = false, frame = 0, worker: Worker | null = null;
    const job = haloEdgeInputJob(graph);
    const send = (input: HaloEdgeInput) => {
      try { worker = new Worker(new URL('./neuralHalo.worker.ts', import.meta.url), { type: 'module' }); }
      catch { return; } // No worker host: the layer stays empty rather than blocking the map.
      worker.onmessage = event => {
        if (disposed) return;
        if (Array.isArray(event.data?.communities)) setCommunities(event.data.communities);
        worker?.terminate(); worker = null;
      };
      worker.onerror = () => { worker?.terminate(); worker = null; };
      worker.postMessage({ id: 1, input }, [input.source.buffer, input.target.buffer, input.weight.buffer]);
    };
    const run = () => {
      if (disposed) return;
      if (job.step(SLICE_MS)) send(job.result());
      else frame = requestAnimationFrame(run);
    };
    frame = requestAnimationFrame(run);
    return () => { disposed = true; cancelAnimationFrame(frame); worker?.terminate(); worker = null; };
  }, [active, graph]);
  return communities;
}
