export type AIStreamChannel = 'content' | 'thinking';

export type AIStreamEvent =
  | { type: 'delta'; channel: AIStreamChannel; text: string }
  | { type: 'tool'; id: string; name: string; argumentsDelta?: string }
  | { type: 'done'; content: string; thinking?: string; toolCalls?: unknown[]; finishReason?: string | null }
  | { type: 'error'; error: string; code?: string };

export type AIStreamAccumulator = {
  content: string;
  thinking: string;
  toolCalls?: unknown[];
  finishReason?: string | null;
};

/** Soft cap for streamed thinking shown in UI (keeps the newest tail). */
export const MAX_STREAMING_THINKING_CHARS = 24_000;

export const THINKING_TURN_SEPARATOR = '\n\n---\n\n';

export function createAIStreamAccumulator(): AIStreamAccumulator {
  return { content: '', thinking: '', toolCalls: undefined, finishReason: null };
}

/**
 * Keep the newest portion of thinking text under a hard cap.
 * Prefer cutting on a turn separator so we don't leave a half-turn.
 */
export function clampStreamingThinking(text: string, maxChars = MAX_STREAMING_THINKING_CHARS): string {
  if (!text || text.length <= maxChars) return text;
  const sliced = text.slice(text.length - maxChars);
  const sepIndex = sliced.indexOf(THINKING_TURN_SEPARATOR);
  if (sepIndex >= 0 && sepIndex < sliced.length - THINKING_TURN_SEPARATOR.length) {
    return sliced.slice(sepIndex + THINKING_TURN_SEPARATOR.length);
  }
  return sliced;
}

function findOverlapLength(previous: string, incoming: string): number {
  const max = Math.min(previous.length, incoming.length, 256);
  for (let size = max; size > 0; size -= 1) {
    if (previous.slice(-size) === incoming.slice(0, size)) return size;
  }
  return 0;
}

/**
 * Merge thinking chunks safely.
 *
 * Within a single model turn, providers may send either true deltas or cumulative
 * snapshots. Across tool-loop turns, a new turn must NOT be glued mid-word onto
 * the previous turn (that produced `filThe` / duplicated lists).
 */
export function mergeStreamingThinking(previous: string, incoming: string): string {
  if (!incoming) return previous;
  if (!previous) return incoming;
  if (incoming === previous) return previous;
  // Cumulative snapshot (incoming already contains previous).
  if (incoming.startsWith(previous)) return incoming;
  // Out-of-order / replay of a shorter prefix.
  if (previous.startsWith(incoming)) return previous;
  // Exact trailing duplicate delta.
  if (previous.endsWith(incoming)) return previous;

  const overlap = findOverlapLength(previous, incoming);
  // Only treat as overlap splice when the shared boundary is meaningful.
  // Tiny overlaps (1–2 chars) are usually coincidence and caused mid-word bugs.
  if (overlap >= 8) {
    return clampStreamingThinking(`${previous}${incoming.slice(overlap)}`);
  }

  // Discontinuous chunk → new turn. Never concatenate mid-word.
  return clampStreamingThinking(`${previous}${THINKING_TURN_SEPARATOR}${incoming}`);
}

/**
 * Merge one provider stream's reasoning snapshots without duplicating text.
 * OpenRouter/Gemini adapters are inconsistent: some send true deltas while
 * others replay the cumulative reasoning buffer on every chunk. A stream has
 * no tool-turn boundary, so discontinuous chunks are appended directly here;
 * the turn-aware separator belongs to mergeStreamingThinking above.
 */
export function mergeStreamingSnapshot(previous: string, incoming: string): string {
  if (!incoming) return previous;
  if (!previous) return incoming;
  if (incoming === previous) return previous;
  if (incoming.startsWith(previous)) return incoming;
  if (previous.startsWith(incoming)) return previous;
  if (previous.endsWith(incoming)) return previous;
  const max = Math.min(previous.length, incoming.length, 512);
  for (let size = max; size >= 8; size -= 1) {
    if (previous.slice(-size) === incoming.slice(0, size)) {
      return `${previous}${incoming.slice(size)}`;
    }
  }
  return previous + incoming;
}

/**
 * Archive a completed tool-loop turn's thinking before starting the next model call.
 */
export function archiveThinkingTurn(history: string, turnThinking: string): string {
  const trimmed = turnThinking.trim();
  if (!trimmed) return history;
  if (!history) return clampStreamingThinking(trimmed);
  return clampStreamingThinking(`${history}${THINKING_TURN_SEPARATOR}${trimmed}`);
}

export function applyAIStreamEvent(accumulator: AIStreamAccumulator, event: AIStreamEvent): AIStreamAccumulator {
  if (event.type === 'delta') {
    if (event.channel === 'thinking') {
      return { ...accumulator, thinking: mergeStreamingSnapshot(accumulator.thinking, event.text) };
    }
    return { ...accumulator, content: accumulator.content + event.text };
  }
  if (event.type === 'done') {
    return {
      content: event.content || accumulator.content,
      thinking: event.thinking ?? accumulator.thinking,
      toolCalls: event.toolCalls ?? accumulator.toolCalls,
      finishReason: event.finishReason ?? accumulator.finishReason,
    };
  }
  return accumulator;
}
