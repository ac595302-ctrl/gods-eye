import { createCodexResearchEngine } from '../src/features/ask-ai/server/research/codexEngine';
import { createHash } from 'node:crypto';
const engine = createCodexResearchEngine({ runTimeoutMs: 180000 });
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(Error('Synthetic image check timed out.')), 180000);
let delivered = 0;
try {
  const status = await engine.status(controller.signal);
  const model = status.models.find(item => item.id === 'gpt-6.1-sol');
  if (!status.authenticated || !model || !status.capabilities?.nativeImageGeneration) throw Error('Native image capability unavailable; no API-key fallback.');
  await engine.run({ model: model.id, effort: 'low', allowNativeExperts: false, allowNativeImageGeneration: true,
    prompt: 'Generate exactly one small square illustration of three blue glass circles on a dark navy background. This is a synthetic software integration test. Use the native image-generation tool, not web search, code, plugins or files as inputs. No text is necessary.',
    tools: [], signal: controller.signal, callTool: async () => { throw Error('No source tools supplied.'); }, onText() {},
    onNativeImage: async image => { delivered++; console.log(JSON.stringify({ mime: image.mime, bytes: image.bytes.length, sha256: createHash('sha256').update(image.bytes).digest('hex') })); },
  });
  if (delivered !== 1) throw Error('Native output was not delivered as one verified image.');
  console.log(JSON.stringify({ nativeImageOutputPassed: true, delivered }));
} finally { clearTimeout(timer); await engine.dispose(); }
