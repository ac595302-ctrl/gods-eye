import { z } from 'zod';
import { isResearchEngineValidated } from '../../../../shared/researchDiscovery';
import type { ResearchEngine, ResearchEngineId, ResearchEngineStatus } from '../../../../shared/externalResearch';

/** One short answer from the model that the operator chose, for a button that writes or reads one thing (a post, an alert
 * rule). One press is one call: no tools, no web search, no retries, nothing saved. The caller checks the answer. */
export const modelChoiceInput = { engine: z.enum(['codex', 'opencode']).default('codex'), model: z.string().trim().min(1).max(200), effort: z.string().trim().max(40).default('') };
/** Some models have no reasoning levels; their `effort` is empty. */
export type ModelChoice = { engine: ResearchEngineId; model: string; effort: string };
export type OneAnswerService = { status(signal?: AbortSignal, engineId?: string): Promise<{ engines: ResearchEngineStatus[] }>; engine(id: string): ResearchEngine };
const refuse = (message: string, status: number) => Object.assign(Error(message), { status, safe: true });

export async function oneAnswer(service: OneAnswerService | undefined, choice: ModelChoice, ask: { instructions: string; prompt: string; signal: AbortSignal; limit?: number; /** Recheck volatile input authority after engine discovery and before delivering a result. */ authorize?: () => void; /** The answer as it is written, for a page that shows it while it comes. */ onText?(piece: string): void }): Promise<string> {
  if (!service) throw refuse('Connect a model in Settings first.', 409);
  const engine = (await service.status(ask.signal, choice.engine)).engines.find((item) => item.id === choice.engine);
  if (!engine || !isResearchEngineValidated(engine) || !engine.models.some((model) => model.id === choice.model && (choice.effort ? model.efforts.includes(choice.effort) : !model.efforts.length))) throw refuse('Choose a model that is ready, then try again.', 409);
  ask.signal.throwIfAborted();
  ask.authorize?.();
  const text = await service.engine(choice.engine).run({
    capabilityProfile: 'source-structuring', model: choice.model, ...(choice.effort ? { effort: choice.effort } : {}), signal: ask.signal,
    allowNativeExperts: false, allowNativeImageGeneration: false, tools: [], onText: piece => ask.onText?.(piece), callTool: async () => { throw Error('This answer uses no tools.'); },
    developerInstructions: ask.instructions, prompt: ask.prompt,
  });
  ask.signal.throwIfAborted();
  ask.authorize?.();
  if (text.length > (ask.limit ?? 8000)) throw refuse('The answer was too long, so nothing was used.', 502);
  return text.trim();
}
/** The JSON object of an answer; words or a code fence around it are left out. */
export function answerJson(text: string): unknown {
  try { return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); }
  catch { throw refuse('The answer did not have the expected form, so nothing was used.', 502); }
}
