import type { AIStreamEvent } from './aiStreamTypes';

function parseSseEvent(raw: string): { event: string; data: unknown } | null {
  let event = 'message';
  let dataStr = '';
  for (const line of raw.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
  }
  if (!dataStr) return null;
  try {
    return { event, data: JSON.parse(dataStr) };
  } catch {
    return null;
  }
}

export function normalizeServerStreamEvent(event: string, data: any): AIStreamEvent | null {
  if (event === 'delta') {
    const channel = data?.channel === 'thinking' ? 'thinking' : 'content';
    if (typeof data?.text !== 'string' || !data.text.length) return null;
    return { type: 'delta', channel, text: data.text };
  }
  if (event === 'done') {
    return {
      type: 'done',
      content: typeof data?.content === 'string' ? data.content : '',
      thinking: typeof data?.thinking === 'string' ? data.thinking : undefined,
      toolCalls: Array.isArray(data?.tool_calls) ? data.tool_calls : undefined,
      finishReason: data?.finish_reason ?? null,
    };
  }
  if (event === 'error') {
    return { type: 'error', error: String(data?.error || 'AI stream error'), code: data?.code };
  }
  return null;
}

export type StreamErrorClassification = {
  code: 'ABORT' | 'TIMEOUT' | 'PROVIDER' | 'UNKNOWN';
  message: string;
  retryable: boolean;
};

export function classifyStreamError(error: unknown): StreamErrorClassification {
  const message = error instanceof Error ? error.message : String(error || 'AI stream error');
  const name = error instanceof Error ? error.name : '';
  if (name === 'AbortError' || /(?:bodystreambuffer|aborted)/i.test(message)) {
    return { code: 'ABORT', message, retryable: false };
  }
  if (message.includes('MODEL_STREAM_TIMEOUT')) {
    return { code: 'TIMEOUT', message, retryable: true };
  }
  if (/HTTP\s+[45]\d{2}/i.test(message) || message.includes('API key')) {
    return { code: 'PROVIDER', message, retryable: false };
  }
  return { code: 'UNKNOWN', message, retryable: true };
}

export async function* consumeAIStreamResponse(response: Response): AsyncGenerator<AIStreamEvent> {
  if (!response.body) {
    throw new Error('AI stream response has no body');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sawError = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sepIndex: number;
      while ((sepIndex = buffer.indexOf('\n\n')) !== -1) {
        const rawEvent = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + 2);
        const parsed = parseSseEvent(rawEvent);
        if (!parsed) continue;
        const normalized = normalizeServerStreamEvent(parsed.event, parsed.data);
        if (normalized) {
          if (normalized.type === 'error') {
            sawError = true;
            yield normalized;
            return;
          }
          if (!sawError) yield normalized;
        }
      }
    }
  } catch (error) {
    if (!sawError) {
      const classified = classifyStreamError(error);
      sawError = true;
      yield { type: 'error', error: classified.message, code: classified.code };
    }
    return;
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }
}
