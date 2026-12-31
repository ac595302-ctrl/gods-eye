import { UnifiedAI } from './aiProvider';

export type StreamGenerateCallbacks = {
  onThinking?: (thinking: string) => void;
  onContent?: (content: string) => void;
};

export async function streamGenerateContent(
  ai: UnifiedAI,
  options: Record<string, unknown>,
  callbacks: StreamGenerateCallbacks = {},
): Promise<{ text: string; thinking: string; finishReason: string | null }> {
  const stream = ai.models.generateContentStream(options);
  let text = '';
  let thinking = '';
  let finishReason: string | null = null;
  for await (const chunk of stream) {
    if (typeof chunk.thinking === 'string' && chunk.thinking.length) {
      thinking = chunk.thinking;
      callbacks.onThinking?.(thinking);
    }
    if (typeof chunk.text === 'string' && chunk.text.length) {
      text += chunk.text;
      callbacks.onContent?.(text);
    }
    const nextFinishReason = chunk.candidates?.[0]?.finishReason;
    if (typeof nextFinishReason === 'string') finishReason = nextFinishReason;
  }
  return { text, thinking, finishReason };
}

export function sanitizeJsonControlCharacters(json: string): string {
  return json.replace(
    /"(?:[^"\\]|\\.)*"/gs,
    (match) => match.replace(/[\x00-\x1f]/g, (character) => {
      const escapes: Record<string, string> = {
        '\b': '\\b',
        '\f': '\\f',
        '\n': '\\n',
        '\r': '\\r',
        '\t': '\\t',
      };
      return escapes[character] ?? `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;
    }),
  );
}

export function parseJsonFromModelText(raw: string): unknown {
  const resultText = String(raw || '')
    .replace(/```json\n?/g, '')
    .replace(/```\n?/g, '')
    .trim();
  if (!resultText) throw new Error('AI provider returned an empty response.');
  try {
    return JSON.parse(resultText);
  } catch {
    return JSON.parse(sanitizeJsonControlCharacters(resultText));
  }
}
