export type GeminiStreamParts = {
  content: string;
  thinking: string;
  functionCalls: unknown[];
};

/**
 * Extract text/thinking from a Gemini stream chunk or blocking response.
 * When parts[] are present, response.text is NOT summed — it duplicates parts content.
 */
export function extractGeminiStreamParts(response: any): GeminiStreamParts {
  let content = '';
  let thinking = '';
  const functionCalls: unknown[] = [];
  const parts = response?.candidates?.[0]?.content?.parts || [];

  if (parts.length > 0) {
    for (const part of parts) {
      const text = typeof part?.text === 'string' ? part.text : '';
      if (part?.functionCall) {
        functionCalls.push(part.functionCall);
      }
      if (!text) continue;
      if (part?.thought === true) thinking += text;
      else content += text;
    }
  } else if (typeof response?.text === 'string') {
    content += response.text;
  }

  if (Array.isArray(response?.functionCalls)) {
    functionCalls.push(...response.functionCalls);
  }

  return { content, thinking, functionCalls };
}

export function normalizeGeminiFunctionCallsToToolCalls(functionCalls: unknown[]) {
  return functionCalls.map((raw, index) => {
    const fc = raw as { name?: string; args?: unknown; arguments?: unknown };
    const name = fc?.name || `tool_${index}`;
    const args = fc?.args ?? fc?.arguments ?? {};
    return {
      id: `call_${name}_${index}`,
      type: 'function' as const,
      function: {
        name,
        arguments: typeof args === 'string' ? args : JSON.stringify(args),
      },
    };
  });
}

export function extractGeminiResponseText(response: any): string {
  return extractGeminiStreamParts(response).content;
}
