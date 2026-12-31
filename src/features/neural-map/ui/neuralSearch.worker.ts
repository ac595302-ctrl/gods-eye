import { buildNeuralSearchIndex, searchNeuralIndex, type NeuralSearchIndex, type NeuralSearchRecord } from './neuralSearch';
let epoch = 0;
let generation = 0;
let index: Promise<NeuralSearchIndex> = Promise.resolve([]);
self.onmessage = (event: MessageEvent<{ records?: NeuralSearchRecord[]; query?: string; generation: number }>) => {
  const message = event.data;
  generation = message.generation;
  if (message.records) {
    const current = ++epoch;
    index = buildNeuralSearchIndex(message.records, () => current !== epoch);
  }
  if (message.query != null) {
    const current = generation;
    void index.then((records) => searchNeuralIndex(records, message.query!, () => current !== generation))
      .then((result) => { if (current === generation) self.postMessage({ generation: current, result }); });
  }
};
