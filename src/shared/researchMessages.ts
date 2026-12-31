export const RESEARCH_MESSAGE_KINDS = ['assistant', 'reasoning', 'plan'] as const, RESEARCH_MESSAGE_PHASES = ['commentary', 'final_answer'] as const;
/** An answer has no limit (27 Dec 2026; 32,000 characters at first, then 120,000). These numbers only stop a broken program
 * that writes without end: about 16,000 printed pages. The server, the store on disk and the window use the same ones. */
export const RESEARCH_MESSAGE_CHARS = 50_000_000;
export const RESEARCH_TURN_CHARS = 2 * RESEARCH_MESSAGE_CHARS, RESEARCH_TURN_MESSAGES = 20_000;
export class ResearchMessageBudgetError extends Error { constructor() { super('Research message budget exceeded.'); } }
export const researchTurnFull = (items: readonly ResearchMessage[]) => items.reduce((total, item) => total + item.text.length, 0) > RESEARCH_TURN_CHARS;
export type ResearchMessage = { id: string; kind: typeof RESEARCH_MESSAGE_KINDS[number]; text: string; state: 'running' | 'completed'; phase?: typeof RESEARCH_MESSAGE_PHASES[number] };
/** The check that the window makes for each streamed message. The store on disk checks the same shape with its own schema
 * (researchMessageSchema.ts); the validation library stays out of the panel. */
export function researchMessage(value: unknown): ResearchMessage | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { id, kind, text, state, phase, ...others } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !id || id.length > 160 || typeof text !== 'string' || text.length > RESEARCH_MESSAGE_CHARS || Object.keys(others).length) return null;
  if (!(RESEARCH_MESSAGE_KINDS as readonly unknown[]).includes(kind) || state !== 'running' && state !== 'completed' || phase !== undefined && !(RESEARCH_MESSAGE_PHASES as readonly unknown[]).includes(phase)) return null;
  return { id, kind: kind as ResearchMessage['kind'], text, state, ...(phase ? { phase: phase as ResearchMessage['phase'] } : {}) };
}
export type ResearchMessageUpdate = { type: 'message'; message: ResearchMessage } | { type: 'message_delta'; id: string; kind: ResearchMessage['kind']; text: string };
/** Item IDs, not one concatenated answer, are the canonical message identity. */
export function mergeResearchMessage(items: ResearchMessage[], event: ResearchMessageUpdate): ResearchMessage[] {
  const index = items.findIndex(item => item.id === (event.type === 'message' ? event.message.id : event.id));
  const previous = index < 0 ? undefined : items[index];
  const kind = event.type === 'message' ? event.message.kind : event.kind;
  if (previous && previous.kind !== kind) throw new Error('Research message identity changed kind.');
  const next: ResearchMessage = event.type === 'message' ? event.message : { id: event.id, kind: event.kind, state: 'running', text: (previous?.text || '') + event.text, ...(previous?.phase ? { phase: previous.phase } : {}) };
  // Reject instead of silently truncating model output or evicting old items.
  if (next.text.length > RESEARCH_MESSAGE_CHARS || index < 0 && items.length >= RESEARCH_TURN_MESSAGES) throw new ResearchMessageBudgetError();
  if (index < 0) return [...items, next];
  return items.map((item, offset) => offset === index ? next : item);
}
