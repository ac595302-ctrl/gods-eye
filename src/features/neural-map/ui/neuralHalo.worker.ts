import { haloCommunitiesFromEdges, type HaloEdgeInput } from './neuralCommunityDetection';
// Community detection for the optional halo layer, off the main thread. The input is the compact
// edge list built by haloEdgeInput; the answer is tagged with the request id so stale ones are dropped.
self.onmessage = (event: MessageEvent<{ id: number; input: HaloEdgeInput; limit?: number }>) => {
  try {
    self.postMessage({ id: event.data.id, communities: haloCommunitiesFromEdges(event.data.input, event.data.limit) });
  } catch {
    self.postMessage({ id: event.data.id, error: 'Community detection failed.' });
  }
};
