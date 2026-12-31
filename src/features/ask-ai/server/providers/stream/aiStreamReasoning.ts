/**
 * OpenAI-compatible providers do not agree on the shape of streamed
 * reasoning. OpenRouter may send a string, an array of detail objects, or an
 * object whose text lives under `summary`, `content`, or `reasoning`.
 * Normalize those forms before emitting the SSE thinking channel.
 */
export function flattenAIReasoning(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(flattenAIReasoning).filter(Boolean).join('');
  if (!value || typeof value !== 'object') return '';
  const record = value as Record<string, unknown>;
  return [record.text, record.content, record.summary, record.reasoning, record.reasoning_content]
    .map(flattenAIReasoning)
    .filter(Boolean)
    .join('');
}

export function extractAIReasoningDelta(delta: unknown): string {
  if (!delta || typeof delta !== 'object') return '';
  const record = delta as Record<string, unknown>;
  return [record.reasoning_content, record.reasoning, record.reasoning_details]
    .map(flattenAIReasoning)
    .find(Boolean) || '';
}
