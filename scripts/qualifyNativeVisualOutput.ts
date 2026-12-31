import { createCodexResearchEngine } from '../src/features/ask-ai/server/research/codexEngine';
import { compileIntelPrompt } from '../src/features/ask-ai/server/research/intelPromptCompiler';
import { defaultIntelWorkflow } from '../src/shared/intelWorkflow';
import { researchMediaInstruction } from '../src/features/ask-ai/server/research/researchService';
const engine = createCodexResearchEngine({ runTimeoutMs: 90000 });
const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 90000);
try {
  const status = await engine.status(controller.signal);
  const model = status.models.find(item => item.id === 'gpt-6.1-sol');
  if (!status.authenticated || !model) throw Error('Existing native sign-in unavailable. No credential fallback attempted.');
  const answer = await engine.run({ model: model.id, effort: 'low', allowNativeExperts: false,
    developerInstructions: compileIntelPrompt({ ...defaultIntelWorkflow(), nativeExperts: false }).instructions,
    prompt: researchMediaInstruction('rich') + '\nUser request: Create a small SVG diagram of three invented components named Collect, Connect, Review, joined left to right. This is an illustrative software diagram, not research or sourced evidence. Give one svg code fence with complete standalone markup and a one-sentence explanation. Do not search the web or access any source.',
    tools: [], signal: controller.signal, callTool: async () => { throw Error('No source tools supplied.'); }, onText() {} });
  const svg = answer.match(/```svg\s*\n([\s\S]*?)```/i)?.[1] || '';
  if (!/<svg\b/.test(svg) || !['Collect', 'Connect', 'Review'].every(label => svg.includes(label)) || /<script|<foreignObject|https?:\/\//i.test(svg.replace(/xmlns="http:\/\/www.w3.org\/2000\/svg"/, ''))) throw Error('Native visual output did not pass the static SVG contract.');
  console.log(JSON.stringify({ model: model.id, visualContractPassed: true, answer }, null, 2));
} finally { clearTimeout(timer); await engine.dispose(); }
