import { layoutNeuralOverview } from "./neuralOverviewLayout";
self.onmessage = (
  event: MessageEvent<{ seed: Float32Array; edges: Uint32Array; structure?: boolean }>,
) => {
  try {
    const result = layoutNeuralOverview(event.data.seed, event.data.edges, false, event.data.structure);
    self.postMessage(result, {
      transfer: [result.positions.buffer, result.lines.buffer,
        ...('structure' in result && result.structure ? [result.structure.bands.buffer, result.structure.groups.buffer] : [])],
    });
  } catch {
    self.postMessage({ error: "Could not layout the bounded graph overview." });
  }
};
