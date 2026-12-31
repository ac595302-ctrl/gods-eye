/** Isolated synthetic candidate-retrieval experiment. Never opens the operator store.
 * Runtime and weights live outside the repository and are not shipped by this script. */
import fs from "node:fs";
import { performance } from "node:perf_hooks";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
const runtimeRoot = process.argv[2];
if (!runtimeRoot)
  throw Error(
    "Usage: node scripts/evaluateEntityEmbeddings.mjs /path/to/isolated-runtime [cpu|coreml]",
  );
const backend = process.argv[3] || "cpu";
if (!["cpu", "coreml"].includes(backend)) throw Error("Choose cpu or coreml.");
const { AutoConfig, AutoModel, AutoTokenizer, env } = createRequire(
  path.join(path.resolve(runtimeRoot), "package.json"),
)("@huggingface/transformers");
const modelId = "onnx-community/embeddinggemma-2-ONNX";
const revision = "daa72c51243991dfcaf9f9137d2c573d8f7790c0";
env.cacheDir = path.join(path.resolve(runtimeRoot), "cache");
const start = performance.now();
const config = await AutoConfig.from_pretrained(modelId, { revision });
config.vision_config = null;
config.audio_config = null;
const model = await AutoModel.from_pretrained(modelId, {
  config,
  revision,
  device: backend,
  dtype: "q4",
  session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
});
const tokenizer = await AutoTokenizer.from_pretrained(modelId, { revision });
const examples = [
  ["senior", "Donald Trump, United States president."],
  ["alias", "President Donald J. Trump."],
  ["surname", "Trump, the United States president."],
  ["junior", "Donald Trump Jr., son of Donald Trump."],
  ["organization", "The Trump Organization, a real-estate business."],
  ["unrelated", "Donald Tusk, Polish politician."],
  ["company", "Nvidia, a semiconductor company."],
  ["ticker", "NVDA, the Nasdaq ticker for Nvidia."],
];
const encoded = await tokenizer(
  examples.map((x) => "task: sentence similarity | query: " + x[1]),
  { padding: true, truncation: true, max_length: 128 },
);
const measured = performance.now();
const output = await model(encoded);
const tensor = output.sentence_embedding;
if (!tensor)
  throw Error(
    "Expected sentence_embedding; output keys: " + Object.keys(output),
  );
const vectors = tensor.tolist().map((v) => {
  const norm = Math.hypot(...v);
  return v.map((x) => x / norm);
});
const similarities = examples.map(([id]) => ({
  id,
  cosine: vectors[0].reduce(
    (sum, n, i) => sum + n * vectors[examples.findIndex((x) => x[0] === id)][i],
    0,
  ),
}));
const report = {
  fixtureOnly: true,
  modelId,
  revision,
  runtime: "Transformers.js 4.3.1 / ONNX",
  backend,
  host: {
    platform: os.platform(),
    arch: os.arch(),
    cpu: os.cpus()[0]?.model,
    totalMemory: os.totalmem(),
  },
  acceleration:
    "Requested provider; actual accelerator placement requires separate measurement",
  dtype: "q4",
  textOnly: true,
  dimensions: tensor.dims,
  loadAndInferenceMs: performance.now() - start,
  inferenceBatchMs: performance.now() - measured,
  rssBytes: process.memoryUsage().rss,
  similarities,
  identityPolicy:
    "Candidate scores only; no merges or operator records touched.",
};
fs.writeFileSync(
  path.join(runtimeRoot, backend + "-result.json"),
  JSON.stringify(report, null, 2),
);
console.log(JSON.stringify(report, null, 2));
await model.dispose();
