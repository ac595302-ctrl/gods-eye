import { createCodexResearchEngine } from '../src/features/ask-ai/server/research/codexEngine';

// One explicit, bounded, public-only qualification. No API key, private source,
// plugin, shell, or computer control. It consumes one native account turn.
const engine = createCodexResearchEngine({ runTimeoutMs: 90_000 });
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 90_000);
try {
  const status = await engine.status(controller.signal);
  if (!status.authenticated) throw new Error('Existing native sign-in is unavailable. No new credential was requested.');
  const model = status.models.find(model => /luna/i.test(model.id)) || status.models[0];
  if (!model) throw new Error('No model was returned.');
  const effort = model.efforts.includes('low') ? 'low' : model.defaultEffort;
  let completedSearches = 0;
  const answer = await engine.run({ model: model.id, effort, signal: controller.signal, allowNativeExperts: false,
    tools: [], callTool: async () => { throw new Error('No dynamic tools are supplied.'); }, onText() {},
    onNativeWebSearch(trace) { if (trace.state === 'completed') completedSearches++; },
    prompt: 'Use your native web search to find the official OpenAI Codex documentation page explaining web_search cached versus live. Open that official page if needed. Return at most 80 words explaining the difference, with a Markdown link to the official page. Do not spawn agents or use any other capability.' });
  console.log(JSON.stringify({ model: model.id, nativeWebSearchCompleted: completedSearches > 0, completedSearches, answer }, null, 2));
  if (!completedSearches) throw new Error('The turn completed but no native web-search receipt was observed.');
} finally { clearTimeout(timer); await engine.dispose(); }
