import { useAppStore, type AppSettings } from '../../../store/useAppStore';
import { useTimeStore } from '../../../store/useTimeStore';
import { hasServerAIProvider } from './aiAvailability';
import { GEMINI_35_FLASH_MODEL } from './aiModelRoutes';
import { withGeminiLowLatencySafety, withGeminiNativeSafety } from './geminiSafety';
import { getModelRoute, type ModelRoute } from './modelUtils';
import { postServerAI, postServerAIStream } from './serverAIClient';
import { applyAIStreamEvent, createAIStreamAccumulator } from './aiStreamTypes';
import { consumeAIStreamResponse } from './aiStreamConsumer';

import { Type } from '../../../shared/aiSchemaTypes';
export { Type } from '../../../shared/aiSchemaTypes';

function inferOpenAICompatibleAudioFormat(mimeType: string) {
  const lower = mimeType.toLowerCase();
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  if (lower.includes('wav') || lower.includes('wave')) return 'wav';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('flac')) return 'flac';
  if (lower.includes('m4a') || lower.includes('mp4') || lower.includes('aac')) return 'mp4';
  return 'mp3';
}

function terminalFunctionCalls(toolCalls: unknown[] | undefined) {
  return (toolCalls || []).flatMap((toolCall: any) => {
    const name = String(toolCall?.function?.name || toolCall?.name || '').trim();
    if (!name) return [];
    const rawArgs = toolCall?.function?.arguments ?? toolCall?.arguments ?? toolCall?.args ?? {};
    let args = rawArgs;
    if (typeof rawArgs === 'string') {
      try {
        args = JSON.parse(rawArgs);
      } catch {
        args = {};
      }
    }
    return [{ id: toolCall?.id, name, args }];
  });
}

function compatibleFinishReason(reason: string | null | undefined) {
  if (!reason) return 'STOP';
  return /^(?:length|max[_ -]?tokens)$/i.test(reason) ? 'MAX_TOKENS' : String(reason).toUpperCase();
}

export async function* yieldAccumulatorStream(
  streamResponse: Response,
): AsyncGenerator<{ text: string; thinking?: string; functionCalls?: any[]; candidates?: any[] }> {
  const accumulator = createAIStreamAccumulator();
  let latestThinking = '';
  let contentDeltasStreamed = false;
  for await (const event of consumeAIStreamResponse(streamResponse)) {
    if (event.type === 'error') {
      const err = Object.assign(new Error(event.error), { code: event.code });
      if (event.code === 'ABORT' || /(?:bodystreambuffer|aborted)/i.test(event.error)) {
        err.name = 'AbortError';
      }
      throw err;
    }
    const next = applyAIStreamEvent(accumulator, event);
    accumulator.content = next.content;
    accumulator.thinking = next.thinking;
    accumulator.toolCalls = next.toolCalls;
    accumulator.finishReason = next.finishReason;
    if (event.type === 'delta') {
      if (event.channel === 'thinking') {
        latestThinking = accumulator.thinking;
        yield { text: '', thinking: latestThinking, functionCalls: [], candidates: [{ finishReason: 'STOP' }] };
      } else {
        contentDeltasStreamed = true;
        yield {
          text: event.text,
          thinking: latestThinking || undefined,
          functionCalls: [],
          candidates: [{ finishReason: 'STOP' }],
        };
      }
    }
  }
  yield {
    text: contentDeltasStreamed ? '' : accumulator.content,
    thinking: accumulator.thinking || undefined,
    functionCalls: terminalFunctionCalls(accumulator.toolCalls),
    candidates: [{ finishReason: compatibleFinishReason(accumulator.finishReason) }],
  };
}

function resolveProviderFromRoute(
  requestedRoute: ModelRoute | null,
  settingsProvider: AppSettings['aiProvider'],
): AppSettings['aiProvider'] | 'anthropic' | 'openai' | 'cerebras' {
  if (requestedRoute?.kind === 'wrapped') return requestedRoute.provider;
  if (requestedRoute?.kind === 'google') return 'gemini';
  return settingsProvider || 'gemini';
}

export class UnifiedAI {
  constructor(_options?: { apiKey?: string }) {
    // Keys are intentionally resolved by the local server. The browser should never hold model provider secrets.
  }

  get models() {
    return {
      embedContent: async (options: any) => {
        if (!(await hasServerAIProvider('gemini'))) {
          throw new Error('Gemini API key is not configured');
        }
        return postServerAI('/api/ai/embed', {
          provider: 'gemini',
          model: options.model || 'gemini-embedding-2-preview',
          contents: options.contents,
          config: options.config,
        });
      },
      generateContent: async (options: any) => {
        const { settings } = useAppStore.getState();
        const requestedRoute = options.model ? getModelRoute(String(options.model)) : null;
        const provider = requestedRoute?.kind === 'wrapped'
          ? requestedRoute.provider
          : requestedRoute?.kind === 'google'
            ? 'gemini'
            : settings.aiProvider || 'gemini';
        
        const timeContext = useTimeStore.getState().getTimeContext();

        if (provider === 'gemini') {
          if (!(await hasServerAIProvider('gemini'))) {
            throw new Error('Gemini API key is not configured');
          }

          const modelToUse = requestedRoute?.kind === 'google'
            ? requestedRoute.model
            : settings.geminiModel || GEMINI_35_FLASH_MODEL;
          
          let newOptions = { ...options };
          if (newOptions.config) {
            let currentSys = '';
            if (newOptions.config.systemInstruction) {
              currentSys = typeof newOptions.config.systemInstruction === 'string' 
                ? newOptions.config.systemInstruction 
                : newOptions.config.systemInstruction.parts?.[0]?.text || '';
            }
            newOptions.config = {
              ...newOptions.config,
              systemInstruction: `${timeContext}\n\n${currentSys}`
            };
          } else {
            newOptions.config = { systemInstruction: timeContext };
          }
          newOptions.config = withGeminiNativeSafety(newOptions.config);

          return postServerAI('/api/ai/generate', {
            provider: 'gemini',
            model: modelToUse,
            contents: newOptions.contents,
            config: newOptions.config,
          }, { signal: options.signal });
        }

        if (provider === 'anthropic') {
          if (!(await hasServerAIProvider('anthropic'))) {
            throw new Error('Anthropic API key is not configured');
          }

          let systemInstruction = '';
          if (options.config?.systemInstruction) {
            systemInstruction = typeof options.config.systemInstruction === 'string'
              ? options.config.systemInstruction
              : options.config.systemInstruction.parts?.[0]?.text || '';
          }
          systemInstruction = `${timeContext}\n\n${systemInstruction}`.trim();

          const anthropicMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
          const contents = Array.isArray(options.contents) ? options.contents : [options.contents];
          for (const content of contents) {
            const role = content.role === 'model' ? 'assistant' as const : 'user' as const;
            const parts = content.parts || [{ text: typeof content === 'string' ? content : JSON.stringify(content) }];
            const textContent = parts.map((part: any) => part.text || JSON.stringify(part)).join('\n');
            if (textContent.trim()) anthropicMessages.push({ role, content: textContent });
          }

          const response = await postServerAI('/api/ai/anthropic', {
            model: requestedRoute?.kind === 'wrapped' ? requestedRoute.model : 'claude-sonnet-4-20250514',
            max_tokens: options.config?.maxOutputTokens ?? options.config?.max_tokens ?? 4096,
            ...(systemInstruction ? { system: systemInstruction } : {}),
            messages: anthropicMessages,
          }, { signal: options.signal });

          const text = Array.isArray(response?.content)
            ? response.content
              .filter((block: { type?: string; text?: string }) => block.type === 'text')
              .map((block: { text?: string }) => block.text || '')
              .join('')
            : '';

          return {
            text,
            candidates: [{ content: { parts: [{ text }] } }],
          };
        }

        const isGroq = provider === 'groq';
        if (!(await hasServerAIProvider(provider))) {
          throw new Error(`${provider} API key is not configured`);
        }
        const defaultModel = isGroq ? settings.groqModel || 'llama-3.3-70b-versatile' : settings.openrouterModel || 'deepseek/deepseek-v4-flash';

        const messages: any[] = [];
        
        let systemInstruction = '';
        if (options.config?.systemInstruction) {
          systemInstruction = typeof options.config.systemInstruction === 'string' 
            ? options.config.systemInstruction 
            : options.config.systemInstruction.parts?.[0]?.text || '';
        }

        systemInstruction = `${timeContext}\n\n${systemInstruction}`;

        if (systemInstruction) {
          messages.push({ role: 'system', content: systemInstruction });
        }

        const contents = Array.isArray(options.contents) ? options.contents : [options.contents];
        
        for (const content of contents) {
          const role = content.role === 'model' ? 'assistant' : 'user';
          
          let parts = content.parts;
          if (!parts) {
            if (typeof content === 'string') {
              parts = [{ text: content }];
            } else {
              parts = [content];
            }
          }
          
          const hasImage = parts.some((p: any) => p.inlineData);
          
          if (!hasImage) {
            // If no image, send as a simple string to avoid "content must be a string" errors on some providers
            const textContent = parts.map((p: any) => p.text || JSON.stringify(p)).join('\n');
            messages.push({ role, content: textContent });
          } else {
            const openaiContent = parts.map((part: any) => {
              if (part.text) {
                return { type: 'text', text: part.text };
              } else if (part.inlineData) {
                const mimeType = String(part.inlineData.mimeType || '');
                if (mimeType.toLowerCase().startsWith('audio/')) {
                  return {
                    type: 'input_audio',
                    input_audio: {
                      data: part.inlineData.data,
                      format: inferOpenAICompatibleAudioFormat(mimeType),
                    },
                  };
                }
                return { 
                  type: 'image_url', 
                  image_url: { url: `data:${mimeType};base64,${part.inlineData.data}` } 
                };
              }
              return { type: 'text', text: JSON.stringify(part) };
            });
            messages.push({ role, content: openaiContent });
          }
        }

        const openaiOptions: any = {
          model: requestedRoute?.kind === 'wrapped' ? requestedRoute.model : defaultModel,
          messages,
          temperature: options.config?.temperature ?? settings.temperature ?? 0.7,
          max_tokens: options.config?.maxOutputTokens ?? options.config?.max_tokens ?? options.max_tokens,
          reasoning: options.config?.reasoning,
          provider_preferences: options.config?.providerPreferences,
        };

        // Map tools
        if (options.config?.tools) {
          const openaiTools: any[] = [];
          for (const tool of options.config.tools) {
            if (tool.functionDeclarations) {
              for (const func of tool.functionDeclarations) {
                // Map Gemini Type to JSON Schema type string
                const mapType = (t: any): string => {
                  if (typeof t === 'string') return t.toLowerCase();
                  switch (t) {
                    case Type.STRING: return 'string';
                    case Type.NUMBER: return 'number';
                    case Type.INTEGER: return 'integer';
                    case Type.BOOLEAN: return 'boolean';
                    case Type.OBJECT: return 'object';
                    case Type.ARRAY: return 'array';
                    default: return 'string';
                  }
                };

                const mapSchema = (schema: any): any => {
                  if (!schema) return schema;
                  const newSchema = { ...schema };
                  if (newSchema.type) newSchema.type = mapType(newSchema.type);
                  if (newSchema.properties) {
                    const newProps: any = {};
                    for (const [key, val] of Object.entries(newSchema.properties)) {
                      newProps[key] = mapSchema(val);
                    }
                    newSchema.properties = newProps;
                  }
                  if (newSchema.items) {
                    newSchema.items = mapSchema(newSchema.items);
                  }
                  return newSchema;
                };

                openaiTools.push({
                  type: 'function',
                  function: {
                    name: func.name,
                    description: func.description,
                    parameters: mapSchema(func.parameters)
                  }
                });
              }
            }
          }
          if (openaiTools.length > 0) {
            openaiOptions.tools = openaiTools;
          }
        }

        if (options.config?.responseMimeType === 'application/json') {
          // Only use response_format for Groq, as OpenRouter's free models might not support it
          if (isGroq) {
            openaiOptions.response_format = { type: 'json_object' };
          }
          
          // Ensure prompt mentions JSON for OpenAI/Groq
          const lastMsg = messages[messages.length - 1];
          const jsonInstruction = "\n\nIMPORTANT: Return the response strictly as a JSON object.";
          if (typeof lastMsg.content === 'string') {
            if (!lastMsg.content.toLowerCase().includes('json')) {
              lastMsg.content += jsonInstruction;
            }
          } else if (Array.isArray(lastMsg.content)) {
            const lastPart = lastMsg.content[lastMsg.content.length - 1];
            if (lastPart.type === 'text' && !lastPart.text.toLowerCase().includes('json')) {
              lastPart.text += jsonInstruction;
            } else {
              lastMsg.content.push({ type: 'text', text: jsonInstruction });
            }
          }

          // Append schema to the last message if provided
          if (options.config?.responseSchema) {
            const schemaStr = JSON.stringify(options.config.responseSchema);
            if (typeof lastMsg.content === 'string') {
              lastMsg.content += `\n\nOutput JSON strictly matching this schema: ${schemaStr}`;
            } else if (Array.isArray(lastMsg.content)) {
              lastMsg.content.push({ type: 'text', text: `\n\nOutput JSON strictly matching this schema: ${schemaStr}` });
            }
          }
        }

        try {
          const response = await postServerAI('/api/ai/chat', {
            provider,
            ...openaiOptions,
          }, { signal: options.signal });
          const message = response.choices[0]?.message;
          
          let functionCalls: any[] | undefined;
          if (message?.tool_calls) {
            functionCalls = message.tool_calls.map((tc: any) => {
              let args = {};
              try {
                args = JSON.parse(tc.function.arguments);
              } catch (parseError) {
                console.warn('Tool call arguments failed to parse; running tool with empty args', {
                  tool: tc.function?.name,
                  rawArguments: String(tc.function?.arguments || '').slice(0, 400),
                  parseError,
                });
              }
              return {
                name: tc.function.name,
                args: args
              };
            });
          }
          
          return {
            text: message?.content || '',
            functionCalls,
            candidates: [
              {
                content: {
                  parts: [{ text: message?.content || '' }]
                }
              }
            ]
          };
        } catch (error: any) {
          const expectedUnavailable = [401, 402, 403, 429, 503].includes(Number(error?.status))
            || error?.code === 'PROVIDER_COOLDOWN';
          if (!expectedUnavailable) console.error(`${provider} API Error:`, error);
          else console.warn(`${provider} API temporarily unavailable:`, error?.message || error);
          // Provider selection is an execution boundary. Preserve the original
          // structured error instead of silently moving the request to Gemini.
          throw error;
        }
      },
      generateContentStream: async function* (options: any) {
        const { settings } = useAppStore.getState();
        const requestedRoute = options.model ? getModelRoute(String(options.model)) : null;
        const provider = resolveProviderFromRoute(requestedRoute, settings.aiProvider);
        const timeContext = useTimeStore.getState().getTimeContext();

        if (provider === 'gemini') {
          if (!(await hasServerAIProvider('gemini'))) {
            throw new Error('Gemini API key is not configured');
          }
          const modelToUse = requestedRoute?.kind === 'google'
            ? requestedRoute.model
            : settings.geminiModel || GEMINI_35_FLASH_MODEL;
          let config = options.config || {};
          let currentSys = '';
          if (config.systemInstruction) {
            currentSys = typeof config.systemInstruction === 'string'
              ? config.systemInstruction
              : config.systemInstruction.parts?.[0]?.text || '';
          }
          config = options.latencyMode === 'fast' ? withGeminiLowLatencySafety({
            ...config,
            systemInstruction: `${timeContext}\n\n${currentSys}`,
          }) : withGeminiNativeSafety({
            ...config,
            systemInstruction: `${timeContext}\n\n${currentSys}`,
          });
          if (options.latencyMode === 'fast' && options.forceStream !== true) {
            const response = await postServerAI('/api/ai/generate', {
              ...(options.readerOwner?{readerOwner:options.readerOwner}:{}),
              provider: 'gemini',
              model: modelToUse,
              contents: options.contents,
              config,
              timeout_ms: options.timeoutMs,
              latency_mode: 'fast',
            }, { signal: options.signal });
            const responseParts = (response?.candidates || []).flatMap((candidate: any) => candidate?.content?.parts || []);
            const thinking = responseParts.filter((part: any) => part?.thought === true).map((part: any) => String(part?.text || '')).join('');
            yield {
              text: String(response?.text || ''),
              thinking: thinking || undefined,
              functionCalls: terminalFunctionCalls(response?.functionCalls),
              candidates: response?.candidates || [{ finishReason: 'STOP' }],
            };
            return;
          }
          const streamResponse = await postServerAIStream('/api/ai/generate/stream', {
            ...(options.readerOwner?{readerOwner:options.readerOwner}:{}),
            provider: 'gemini',
            model: modelToUse,
            contents: options.contents,
            config,
            timeout_ms: options.timeoutMs,
            latency_mode: options.latencyMode,
          }, { signal: options.signal });
          yield* yieldAccumulatorStream(streamResponse);
          return;
        }

        if (provider === 'anthropic') {
          if (!(await hasServerAIProvider('anthropic'))) {
            throw new Error('Anthropic API key is not configured');
          }
          let systemInstruction = '';
          if (options.config?.systemInstruction) {
            systemInstruction = typeof options.config.systemInstruction === 'string'
              ? options.config.systemInstruction
              : options.config.systemInstruction.parts?.[0]?.text || '';
          }
          systemInstruction = `${timeContext}\n\n${systemInstruction}`.trim();
          const anthropicMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
          const contents = Array.isArray(options.contents) ? options.contents : [options.contents];
          for (const content of contents) {
            const role = content.role === 'model' ? 'assistant' as const : 'user' as const;
            const parts = content.parts || [{ text: typeof content === 'string' ? content : JSON.stringify(content) }];
            const textContent = parts.map((part: any) => part.text || JSON.stringify(part)).join('\n');
            if (textContent.trim()) anthropicMessages.push({ role, content: textContent });
          }
          const streamResponse = await postServerAIStream('/api/ai/anthropic/stream', {
            ...(options.readerOwner?{readerOwner:options.readerOwner}:{}),
            model: requestedRoute?.kind === 'wrapped' ? requestedRoute.model : 'claude-sonnet-4-20250514',
            max_tokens: options.config?.maxOutputTokens ?? options.config?.max_tokens ?? 4096,
            ...(systemInstruction ? { system: systemInstruction } : {}),
            messages: anthropicMessages,
            thinking: options.config?.thinking || { type: 'enabled', budget_tokens: 10_000 },
            timeout_ms: options.timeoutMs,
          }, { signal: options.signal });
          yield* yieldAccumulatorStream(streamResponse);
          return;
        }

        if (!(await hasServerAIProvider(provider))) {
          throw new Error(`${provider} API key is not configured`);
        }

        const isGroq = provider === 'groq';
        const defaultModel = isGroq ? settings.groqModel || 'llama-3.3-70b-versatile' : settings.openrouterModel || 'deepseek/deepseek-v4-flash';
        const model = requestedRoute?.kind === 'wrapped' ? requestedRoute.model : defaultModel;
        const contents = options.contents;
        const promptText = typeof contents === 'string'
          ? contents
          : Array.isArray(contents)
            ? contents.map((entry: any) => {
              const parts = entry?.parts || [{ text: String(entry?.text || entry || '') }];
              return parts.map((part: any) => part.text || '').join('\n');
            }).join('\n\n')
            : String(contents || '');

        let systemInstruction = '';
        if (options.config?.systemInstruction) {
          systemInstruction = typeof options.config.systemInstruction === 'string'
            ? options.config.systemInstruction
            : options.config.systemInstruction.parts?.[0]?.text || '';
        }
        systemInstruction = `${timeContext}\n\n${systemInstruction}`.trim();

        const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
        if (systemInstruction) messages.push({ role: 'system', content: systemInstruction });
        messages.push({ role: 'user', content: promptText });

        const streamResponse = await postServerAIStream('/api/ai/chat/stream', {
          ...(options.readerOwner?{readerOwner:options.readerOwner}:{}),
          provider,
          model,
          messages,
          temperature: options.config?.temperature ?? settings.temperature ?? 0.7,
          max_tokens: options.config?.maxOutputTokens ?? options.config?.max_tokens ?? options.max_tokens,
          reasoning_effort: options.config?.reasoning_effort,
          timeout_ms: options.timeoutMs,
        }, { signal: options.signal });
        yield* yieldAccumulatorStream(streamResponse);
      },
    };
  }

  get chats() {
    return {
      create: (options: any) => {
        const self = this; // Capture UnifiedAI lexical context for the generator below
        const { settings } = useAppStore.getState();
        const provider = settings.aiProvider || 'gemini';

        // Maintain local chat history while the local server performs provider calls.
        // Seed from the caller-provided history so multi-turn context survives.
        const history: any[] = Array.isArray(options.history)
          ? options.history
            .filter((entry: any) => entry && (entry.role === 'user' || entry.role === 'model'))
            .map((entry: any) => ({
              role: entry.role,
              parts: Array.isArray(entry.parts) ? entry.parts : [{ text: String(entry.parts ?? entry.text ?? '') }],
            }))
          : [];

        return {
          sendMessage: async (messageOptions: any) => {
            const userMessage = messageOptions.message;
            history.push({ role: 'user', parts: Array.isArray(userMessage) ? userMessage : [{ text: userMessage }] });

            const response = await self.models.generateContent({
              ...options,
              contents: history
            });

            history.push({ role: 'model', parts: [{ text: response.text }] });

            return response;
          },
          sendMessageStream: async function* (messageOptions: any) {
            const userMessage = messageOptions.message;
            history.push({ role: 'user', parts: Array.isArray(userMessage) ? userMessage : [{ text: userMessage }] });

            const modelRoute = getModelRoute(options.model || settings.geminiModel || GEMINI_35_FLASH_MODEL);
            let finalText = '';
            let finalThinking = '';

            for await (const chunk of self.models.generateContentStream({
              ...options,
              contents: history,
            })) {
              if (chunk.text) finalText += chunk.text;
              if (chunk.thinking) finalThinking = chunk.thinking;
              yield chunk;
            }

            history.push({ role: 'model', parts: [{ text: finalText }] });
            if (finalThinking) {
              yield {
                text: '',
                thinking: finalThinking,
                functionCalls: [],
                candidates: [{ finishReason: 'STOP' }],
              };
            }
          }
        };
      }
    };
  }
}
