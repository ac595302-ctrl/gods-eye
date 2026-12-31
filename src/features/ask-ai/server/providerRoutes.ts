import type { Express, Request, RequestHandler, Response } from 'express';
import {ReaderOwnerChanged} from '../../article-reader/server/readerOwner';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
import { extractAIReasoningDelta } from './providers/stream/aiStreamReasoning';
import { extractGeminiResponseText, extractGeminiStreamParts, normalizeGeminiFunctionCallsToToolCalls } from './providers/stream/geminiStreamParts';
import { getEmbeddedOpenAIProviderError } from '../../../platform/ai/runtime/openAICompatibleErrors';
import { mergeStreamingSnapshot } from '../../../platform/ai/runtime/aiStreamTypes';
import { inspectSemanticEmbeddingProviderPayload } from '../../../platform/ai/runtime/semanticEmbeddingScheduler';
import { withGeminiLowLatencySafety, withGeminiNativeSafety } from '../../../platform/ai/runtime/geminiSafety';
import { createProviderModelCatalog, type CatalogProvider } from './providerModelCatalog';

export type ServerAIProvider = 'gemini' | 'openai' | 'openrouter' | 'groq' | 'cerebras' | 'anthropic';
export interface AIProviderCooldown { until: number; status: number; reason: string }
export interface AIProviderRouteDependencies {
  aiApiLimiter: RequestHandler;
  requireSensitiveRead: RequestHandler;
  getEnv(...names: string[]): string;
  getAppBaseUrl(req: Request): string;
  normalizeGeminiModelForApi(model: unknown, fallback?: string): string;
  activeAIProviderCooldown(provider: ServerAIProvider): AIProviderCooldown | null | undefined;
  sendAIProviderCooldown(res: Response, provider: ServerAIProvider, cooldown: AIProviderCooldown): Response;
  sendAIProviderError(res: Response, provider: ServerAIProvider, error: unknown, fallbackMessage: string): Response;
  getOpenAICompatibleProvider(provider: ServerAIProvider): {apiKey: string; baseURL: string; defaultModel: string} | null;
  geminiPromptCacheKey(model: string, body: Record<string, unknown>): string;
  readGeminiPromptCache(key: string): unknown;
  writeGeminiPromptCache(key: string, payload: unknown): void;
  readerOwner?(input:unknown):()=>unknown;
}

/** Existing provider routes only, not the native account Research runtime.
 * Cooldown, environment and prompt-cache authority stays with the root owner. */
export function registerAIProviderRoutes(app: Express, deps: AIProviderRouteDependencies) {
  const { aiApiLimiter, requireSensitiveRead, getEnv, getAppBaseUrl, normalizeGeminiModelForApi,
    activeAIProviderCooldown, sendAIProviderCooldown, sendAIProviderError, getOpenAICompatibleProvider,
    geminiPromptCacheKey, readGeminiPromptCache, writeGeminiPromptCache } = deps;
  // Reader's ordinary provider routes remain shared. The optional local
  // source guard is never forwarded to an external model.
  const bindReader=(req:Request)=>{
    if(req.body?.readerOwner===undefined)return undefined;
    if(!deps.readerOwner||String(req.headers.authorization||'').startsWith('Bearer gek_v1.'))throw new ReaderOwnerChanged();
    return deps.readerOwner(req.body.readerOwner);
  };
  const denyReader=(res:Response,error:unknown)=>{
    if(!(error instanceof ReaderOwnerChanged)||res.headersSent||res.destroyed)return false;
    res.status(409).json({error:error.message,code:'READER_OWNER_CHANGED'});
    return true;
  };
  // BEGIN PRESERVED AI PROVIDER ROUTES
  const listModels = createProviderModelCatalog();
  app.get('/api/ai/models', aiApiLimiter, requireSensitiveRead, async (req, res) => {
    const provider = String(req.query.provider || '') as CatalogProvider;
    if (!['gemini','openrouter','groq'].includes(provider)) return res.status(400).json({ error: 'Choose Gemini, OpenRouter or Groq.' });
    const key = provider === 'gemini' ? getEnv('GEMINI_API_KEY','VITE_GEMINI_API_KEY') : getOpenAICompatibleProvider(provider)?.apiKey || '';
    try { const models = await listModels(provider,key); if (!res.destroyed) res.json({ provider, models }); }
    catch (error) { if (!res.destroyed) res.status(503).json({ error: error instanceof Error ? error.message : 'Model catalog unavailable.' }); }
  });
  app.post("/api/ai/generate", aiApiLimiter, requireSensitiveRead, async (req, res) => {
    const provider: ServerAIProvider = "gemini";
    const requestedTimeoutMs = Math.max(
      10_000,
      Math.min(Number(req.body?.timeout_ms) || 180_000, 180_000),
    );
    const requestController = new AbortController();
    const requestDeadline = setTimeout(() => requestController.abort(), requestedTimeoutMs);
    const lifetime = createHttpRequestLifetime(req,res);
    const disconnected=()=>requestController.abort(lifetime.signal.reason);
    lifetime.signal.addEventListener('abort',disconnected,{once:true});if(lifetime.signal.aborted)disconnected();
    try {
      const readerCheck=bindReader(req);
      const requestedProvider = String(req.body?.provider || "gemini").toLowerCase() as ServerAIProvider;
      if (requestedProvider !== "gemini") {
        return res.status(400).json({ error: "Use /api/ai/chat for OpenAI-compatible providers" });
      }

      const apiKey = getEnv("GEMINI_API_KEY", "VITE_GEMINI_API_KEY");
      if (!apiKey) return res.status(400).json({ error: "Gemini API key is not configured" });
      const cooldown = activeAIProviderCooldown(provider);
      if (cooldown) return sendAIProviderCooldown(res, provider, cooldown);

      const model = normalizeGeminiModelForApi(req.body?.model);
      const cacheBody=req.body?.readerOwner?{...req.body,config:{...req.body.config,readerOwner:req.body.readerOwner}}:req.body||{};
      const cacheKey=geminiPromptCacheKey(model,cacheBody);
      const cached = readGeminiPromptCache(cacheKey);
      if (cached) {readerCheck?.();return res.json(cached);}

      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({ apiKey });
      const requestConfig = req.body?.latency_mode === "fast"
        ? withGeminiLowLatencySafety(req.body?.config || {})
        : withGeminiNativeSafety(req.body?.config || {});
      requestController.signal.throwIfAborted();
      readerCheck?.();
      const response = await ai.models.generateContent({
        model,
        contents: req.body?.contents,
        config: {
          ...requestConfig,
          abortSignal: requestController.signal,
          httpOptions: {
            ...(requestConfig?.httpOptions || {}),
            timeout: requestedTimeoutMs,
          },
        },
      });

      const payload = {
        text: extractGeminiResponseText(response),
        functionCalls: response.functionCalls,
        candidates: response.candidates,
        cached: false,
      };
      requestController.signal.throwIfAborted();
      readerCheck?.();
      writeGeminiPromptCache(cacheKey, { ...payload, cached: true });
      res.json(payload);
    } catch (error: any) {
      if(lifetime.signal.aborted||res.destroyed||denyReader(res,error))return;
      if (requestController.signal.aborted) {
        res.status(504).json({
          error: `MODEL_REQUEST_TIMEOUT: ${provider} exceeded ${requestedTimeoutMs}ms`,
          code: "MODEL_REQUEST_TIMEOUT",
          provider,
        });
      } else {
        sendAIProviderError(res, provider, error, "AI generation failed");
      }
    } finally {
      clearTimeout(requestDeadline);
      lifetime.signal.removeEventListener('abort',disconnected);lifetime.dispose();
    }
  });

  app.post("/api/ai/generate/stream", aiApiLimiter, requireSensitiveRead, async (req, res) => {
    const provider: ServerAIProvider = "gemini";
    const requestedTimeoutMs = Math.max(
      10_000,
      Math.min(Number(req.body?.timeout_ms) || 180_000, 180_000),
    );
    const streamController = new AbortController();
    const streamDeadline = setTimeout(() => streamController.abort(), requestedTimeoutMs);
    const abortOnDisconnect = () => streamController.abort();
    req.once("aborted", abortOnDisconnect);
    res.once("close", abortOnDisconnect);

    try {
      const readerCheck=bindReader(req);
      const requestedProvider = String(req.body?.provider || "gemini").toLowerCase() as ServerAIProvider;
      if (requestedProvider !== "gemini") {
        return res.status(400).json({ error: "Use /api/ai/chat/stream for OpenAI-compatible providers" });
      }

      const apiKey = getEnv("GEMINI_API_KEY", "VITE_GEMINI_API_KEY");
      if (!apiKey) return res.status(400).json({ error: "Gemini API key is not configured" });
      const cooldown = activeAIProviderCooldown(provider);
      if (cooldown) return sendAIProviderCooldown(res, provider, cooldown);

      const model = normalizeGeminiModelForApi(req.body?.model);
      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({ apiKey });
      const requestConfig = req.body?.latency_mode === "fast"
        ? withGeminiLowLatencySafety(req.body?.config || {})
        : withGeminiNativeSafety(req.body?.config || {});
      readerCheck?.();
      const stream = await ai.models.generateContentStream({
        model,
        contents: req.body?.contents,
        config: {
          ...requestConfig,
          abortSignal: streamController.signal,
          httpOptions: {
            ...(requestConfig?.httpOptions || {}),
            timeout: requestedTimeoutMs,
          },
        },
      });

      readerCheck?.();
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      (res as any).flushHeaders?.();

      let checkedAt=Date.now();
      const send = (event: string, data: unknown) => {
        if(readerCheck&&(event==='done'||event==='delta'&&Date.now()-checkedAt>=500)){
          readerCheck();checkedAt=Date.now();
        }
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      let content = "";
      let thinking = "";
      const toolCalls: ReturnType<typeof normalizeGeminiFunctionCallsToToolCalls> = [];
      try {
        for await (const chunk of stream as any) {
          const { content: chunkContent, thinking: chunkThinking, functionCalls: chunkCalls } = extractGeminiStreamParts(chunk);
          if (chunkThinking) {
            thinking += chunkThinking;
            send("delta", { channel: "thinking", text: chunkThinking });
          }
          if (chunkContent) {
            content += chunkContent;
            send("delta", { channel: "content", text: chunkContent });
          }
          if (chunkCalls.length) {
            toolCalls.push(...normalizeGeminiFunctionCallsToToolCalls(chunkCalls));
          }
        }
        send("done", { content, thinking, tool_calls: toolCalls, finish_reason: "stop" });
        res.end();
      } catch (streamError: any) {
        const errorMessage = streamController.signal.aborted
          ? `MODEL_STREAM_TIMEOUT: gemini/${model} exceeded ${requestedTimeoutMs}ms`
          : String(streamError?.message || streamError || "AI stream interrupted");
        send("error", { error: errorMessage });
        if(streamError instanceof ReaderOwnerChanged)streamController.abort(streamError);
        res.end();
      }
    } catch (error: any) {
      if(denyReader(res,error))return;
      if (res.headersSent) {
        try { res.end(); } catch {}
      } else if (streamController.signal.aborted) {
        res.status(504).json({
          error: `MODEL_STREAM_TIMEOUT: ${provider} exceeded ${requestedTimeoutMs}ms`,
          code: "MODEL_STREAM_TIMEOUT",
          provider,
        });
      } else {
        sendAIProviderError(res, provider, error, "AI generation stream failed");
      }
    } finally {
      clearTimeout(streamDeadline);
      req.off("aborted", abortOnDisconnect);
      res.off("close", abortOnDisconnect);
    }
  });

  app.post("/api/ai/embed", aiApiLimiter, requireSensitiveRead, async (req, res) => {
    const provider: ServerAIProvider = "gemini";
    const contents = Array.isArray(req.body?.contents) ? req.body.contents : [req.body?.contents].filter(Boolean);
    const payloadAdmission = inspectSemanticEmbeddingProviderPayload(contents);
    if (!payloadAdmission.accepted) {
      return res.status(413).json({
        error: `Embedding request rejected by ${payloadAdmission.reason} budget`,
        code: "EMBEDDING_INPUT_BUDGET_EXCEEDED",
        reason: payloadAdmission.reason,
        measuredBytes: payloadAdmission.bytes,
      });
    }
    const lifetime = createHttpRequestLifetime(req, res);
    const requestController = new AbortController();
    const abortFromClient = () => requestController.abort(lifetime.signal.reason);
    if (lifetime.signal.aborted) abortFromClient();
    else lifetime.signal.addEventListener("abort", abortFromClient, { once: true });
    const deadline = setTimeout(() => requestController.abort(new DOMException("Embedding deadline exceeded.", "TimeoutError")), 25_000);
    try {
      const apiKey = getEnv("GEMINI_API_KEY", "VITE_GEMINI_API_KEY");
      if (!apiKey) return res.status(400).json({ error: "Gemini API key is not configured" });
      const cooldown = activeAIProviderCooldown(provider);
      if (cooldown) return sendAIProviderCooldown(res, provider, cooldown);

      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.embedContent({
        model: req.body?.model || "gemini-embedding-2-preview",
        contents,
        config: { ...(req.body?.config || {}), abortSignal: requestController.signal },
      } as any);

      if (!requestController.signal.aborted && !res.headersSent) res.json(response);
    } catch (error: any) {
      if (requestController.signal.aborted) {
        if (!res.headersSent && !res.destroyed) res.status(lifetime.signal.aborted ? 499 : 504).json({ error: "AI embedding request cancelled" });
      } else {
        sendAIProviderError(res, provider, error, "AI embedding failed");
      }
    } finally {
      clearTimeout(deadline);
      lifetime.signal.removeEventListener("abort", abortFromClient);
      lifetime.dispose();
    }
  });

  app.post("/api/ai/chat", aiApiLimiter, requireSensitiveRead, async (req, res) => {
    const provider = String(req.body?.provider || "openai").toLowerCase() as ServerAIProvider;
    const requestedModel = req.body?.model;
    try {
      const config = getOpenAICompatibleProvider(provider);
      if (!config) return res.status(400).json({ error: `Unsupported OpenAI-compatible provider: ${provider}` });
      if (!config.apiKey) return res.status(400).json({ error: `${provider.toUpperCase()} API key is not configured` });
      const cooldown = activeAIProviderCooldown(provider);
      if (cooldown) return sendAIProviderCooldown(res, provider, cooldown);

      const OpenAI = (await import("openai")).default;
      const modelForRequest = requestedModel || config.defaultModel;
      const resolvedModel = modelForRequest;
      const client = new OpenAI({
        apiKey: config.apiKey,
        baseURL: config.baseURL,
        timeout: 120_000,
        maxRetries: 0,
        defaultHeaders: provider === "openrouter" ? {
          "HTTP-Referer": getEnv("APP_URL") || getAppBaseUrl(req),
          "X-Title": "God's Eye",
        } : undefined,
      });
      const normalizedRequest = { temperature: req.body?.temperature, toolChoice: req.body?.tool_choice, maxTokens: req.body?.max_tokens };

      const completion = await client.chat.completions.create({
        model: resolvedModel,
        messages: Array.isArray(req.body?.messages) ? req.body.messages : [],
        tools: Array.isArray(req.body?.tools) && req.body.tools.length ? req.body.tools : undefined,
        tool_choice: normalizedRequest.toolChoice,
        temperature: normalizedRequest.temperature,
        response_format: req.body?.response_format,
        max_tokens: normalizedRequest.maxTokens,
        reasoning: provider === "openrouter" && req.body?.reasoning_effort
          ? { effort: req.body.reasoning_effort }
          : req.body?.reasoning,
        reasoning_effort: req.body?.reasoning_effort,
        include_reasoning: provider === "openrouter" ? true : undefined,
        provider: provider === "openrouter" ? req.body?.provider_preferences : undefined,
        stream: false,
      } as any);

      const embeddedError = getEmbeddedOpenAIProviderError(completion);
      if (embeddedError) {
        const providerError: any = new Error(embeddedError.message);
        providerError.status = embeddedError.status;
        throw providerError;
      }
      res.json(completion);
    } catch (error: any) {
      sendAIProviderError(res, provider, error, "AI chat failed");
    }
  });

  app.post("/api/ai/chat/stream", aiApiLimiter, requireSensitiveRead, async (req, res) => {
    const provider = String(req.body?.provider || "openai").toLowerCase() as ServerAIProvider;
    const requestedModel = req.body?.model;
    const requestedTimeoutMs = Math.max(
      10_000,
      Math.min(Number(req.body?.timeout_ms) || 180_000, 180_000),
    );
    const streamController = new AbortController();
    const streamDeadline = setTimeout(() => streamController.abort(), requestedTimeoutMs);
    const abortOnDisconnect = () => streamController.abort();
    req.once("aborted", abortOnDisconnect);
    res.once("close", abortOnDisconnect);
    try {
      const readerCheck=bindReader(req);
      const config = getOpenAICompatibleProvider(provider);
      if (!config) return res.status(400).json({ error: `Unsupported OpenAI-compatible provider: ${provider}` });
      if (!config.apiKey) return res.status(400).json({ error: `${provider.toUpperCase()} API key is not configured` });
      const cooldown = activeAIProviderCooldown(provider);
      if (cooldown) return sendAIProviderCooldown(res, provider, cooldown);

      const OpenAI = (await import("openai")).default;
      const modelForRequest = requestedModel || config.defaultModel;
      const resolvedModel = modelForRequest;
      const client = new OpenAI({
        apiKey: config.apiKey,
        baseURL: config.baseURL,
        timeout: requestedTimeoutMs,
        maxRetries: 0,
        defaultHeaders: provider === "openrouter" ? {
          "HTTP-Referer": getEnv("APP_URL") || getAppBaseUrl(req),
          "X-Title": "God's Eye",
        } : undefined,
      });
      const normalizedRequest = { temperature: req.body?.temperature, toolChoice: req.body?.tool_choice, maxTokens: req.body?.max_tokens };

      readerCheck?.();
      const stream = await client.chat.completions.create({
        model: resolvedModel,
        messages: Array.isArray(req.body?.messages) ? req.body.messages : [],
        tools: Array.isArray(req.body?.tools) && req.body.tools.length ? req.body.tools : undefined,
        tool_choice: normalizedRequest.toolChoice,
        temperature: normalizedRequest.temperature,
        max_tokens: normalizedRequest.maxTokens,
        reasoning: provider === "openrouter" && req.body?.reasoning_effort
          ? { effort: req.body.reasoning_effort }
          : req.body?.reasoning,
        reasoning_effort: req.body?.reasoning_effort,
        include_reasoning: provider === "openrouter" ? true : undefined,
        stream: true,
      } as any, { signal: streamController.signal });

      readerCheck?.();
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      (res as any).flushHeaders?.();

      let checkedAt=Date.now();
      const send = (event: string, data: unknown) => {
        if(readerCheck&&(event==='done'||event==='delta'&&Date.now()-checkedAt>=500)){
          readerCheck();checkedAt=Date.now();
        }
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      let content = "";
      let thinking = "";
      const toolCalls: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }> = [];
      let finishReason: string | null = null;
      try {
        for await (const part of stream as any) {
          const choice = part?.choices?.[0];
          if (!choice) continue;
          const delta = choice.delta || {};
          const reasoning = extractAIReasoningDelta(delta);
          if (reasoning.length) {
            const nextThinking = mergeStreamingSnapshot(thinking, reasoning);
            const thinkingDelta = nextThinking.startsWith(thinking)
              ? nextThinking.slice(thinking.length)
              : nextThinking;
            thinking = nextThinking;
            if (thinkingDelta) send("delta", { channel: "thinking", text: thinkingDelta });
          }
          if (typeof delta.content === "string" && delta.content.length) {
            content += delta.content;
            send("delta", { channel: "content", text: delta.content });
          }
          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const index = typeof tc.index === "number" ? tc.index : 0;
              if (!toolCalls[index]) toolCalls[index] = { id: tc.id || `call_${index}`, type: "function", function: { name: "", arguments: "" } };
              if (tc.id) toolCalls[index].id = tc.id;
              if (tc.function?.name) toolCalls[index].function.name += tc.function.name;
              if (tc.function?.arguments) toolCalls[index].function.arguments += tc.function.arguments;
            }
          }
          if (choice.finish_reason) finishReason = choice.finish_reason;
        }
        send("done", { content, thinking, tool_calls: toolCalls.filter(Boolean), finish_reason: finishReason });
        res.end();
      } catch (streamError: any) {
        // The HTTP stream is already open, so surface a structured SSE error the client can fall back on.
        const errorMessage = streamController.signal.aborted
          ? `MODEL_STREAM_TIMEOUT: ${provider}/${resolvedModel} exceeded ${requestedTimeoutMs}ms`
          : String(streamError?.message || streamError || "AI stream interrupted");
        send("error", { error: errorMessage });
        if(streamError instanceof ReaderOwnerChanged)streamController.abort(streamError);
        res.end();
      }
    } catch (error: any) {
      if(denyReader(res,error))return;
      if (res.headersSent) {
        try { res.end(); } catch {}
      } else if (streamController.signal.aborted) {
        res.status(504).json({
          error: `MODEL_STREAM_TIMEOUT: ${provider} exceeded ${requestedTimeoutMs}ms`,
          code: "MODEL_STREAM_TIMEOUT",
          provider,
        });
      } else {
        sendAIProviderError(res, provider, error, "AI chat stream failed");
      }
    } finally {
      clearTimeout(streamDeadline);
      req.off("aborted", abortOnDisconnect);
      res.off("close", abortOnDisconnect);
    }
  });

  app.post("/api/ai/anthropic", aiApiLimiter, requireSensitiveRead, async (req, res) => {
    const provider: ServerAIProvider = "anthropic";
    try {
      const apiKey = getEnv("ANTHROPIC_API_KEY");
      if (!apiKey) return res.status(400).json({ error: "Anthropic API key is not configured" });
      const cooldown = activeAIProviderCooldown(provider);
      if (cooldown) return sendAIProviderCooldown(res, provider, cooldown);

      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: AbortSignal.timeout(60_000),
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(req.body || {}),
      });

      const payload = await response.json().catch(async () => ({ error: await response.text().catch(() => "") }));
      if (!response.ok) {
        const providerError = new Error(String(payload?.error?.message || payload?.error || `Anthropic returned HTTP ${response.status}`)) as Error & {
          status?: number;
          headers?: Headers;
        };
        providerError.status = response.status;
        providerError.headers = response.headers;
        return sendAIProviderError(res, provider, providerError, "Anthropic chat failed");
      }
      res.status(response.status).json(payload);
    } catch (error: any) {
      sendAIProviderError(res, provider, error, "Anthropic chat failed");
    }
  });

  app.post("/api/ai/anthropic/stream", aiApiLimiter, requireSensitiveRead, async (req, res) => {
    const provider: ServerAIProvider = "anthropic";
    const requestedTimeoutMs = Math.max(
      10_000,
      Math.min(Number(req.body?.timeout_ms) || 180_000, 180_000),
    );
    const streamController = new AbortController();
    const streamDeadline = setTimeout(() => streamController.abort(), requestedTimeoutMs);
    const abortOnDisconnect = () => streamController.abort();
    req.once("aborted", abortOnDisconnect);
    res.once("close", abortOnDisconnect);

    try {
      const readerCheck=bindReader(req);
      const apiKey = getEnv("ANTHROPIC_API_KEY");
      if (!apiKey) return res.status(400).json({ error: "Anthropic API key is not configured" });
      const cooldown = activeAIProviderCooldown(provider);
      if (cooldown) return sendAIProviderCooldown(res, provider, cooldown);

      const {readerOwner:_readerOwner,...providerBody}=req.body||{};
      readerCheck?.();
      const upstream = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: streamController.signal,
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          ...providerBody,
          stream: true,
        }),
      });

      if (!upstream.ok || !upstream.body) {
        const payload = await upstream.json().catch(async () => ({ error: await upstream.text().catch(() => "") }));
        const providerError = new Error(String(payload?.error?.message || payload?.error || `Anthropic returned HTTP ${upstream.status}`)) as Error & {
          status?: number;
          headers?: Headers;
        };
        providerError.status = upstream.status;
        providerError.headers = upstream.headers;
        return sendAIProviderError(res, provider, providerError, "Anthropic chat stream failed");
      }

      readerCheck?.();
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      (res as any).flushHeaders?.();

      let checkedAt=Date.now();
      const send = (event: string, data: unknown) => {
        if(readerCheck&&(event==='done'||event==='delta'&&Date.now()-checkedAt>=500)){
          readerCheck();checkedAt=Date.now();
        }
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let content = "";
      let thinking = "";
      let finishReason: string | null = null;

      const flushAnthropicEvent = (rawEvent: string) => {
        let eventName = "message";
        let dataStr = "";
        for (const line of rawEvent.split("\n")) {
          if (line.startsWith("event:")) eventName = line.slice(6).trim();
          else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
        }
        if (!dataStr || dataStr === "[DONE]") return;
        let payload: any;
        try {
          payload = JSON.parse(dataStr);
        } catch {
          return;
        }
        if (eventName === "content_block_delta" && payload?.delta) {
          if (payload.delta.type === "thinking_delta" && typeof payload.delta.thinking === "string") {
            thinking += payload.delta.thinking;
            send("delta", { channel: "thinking", text: payload.delta.thinking });
          } else if (payload.delta.type === "text_delta" && typeof payload.delta.text === "string") {
            content += payload.delta.text;
            send("delta", { channel: "content", text: payload.delta.text });
          }
        } else if (eventName === "message_delta" && payload?.delta?.stop_reason) {
          finishReason = payload.delta.stop_reason;
        } else if (eventName === "error") {
          send("error", { error: payload?.error?.message || payload?.error || "Anthropic stream error" });
        }
      };

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let sepIndex: number;
          while ((sepIndex = buffer.indexOf("\n\n")) !== -1) {
            const rawEvent = buffer.slice(0, sepIndex);
            buffer = buffer.slice(sepIndex + 2);
            flushAnthropicEvent(rawEvent);
          }
        }
        send("done", { content, thinking, tool_calls: [], finish_reason: finishReason });
        res.end();
      } catch (streamError: any) {
        const errorMessage = streamController.signal.aborted
          ? `MODEL_STREAM_TIMEOUT: anthropic exceeded ${requestedTimeoutMs}ms`
          : String(streamError?.message || streamError || "Anthropic stream interrupted");
        send("error", { error: errorMessage });
        if(streamError instanceof ReaderOwnerChanged)streamController.abort(streamError);
        res.end();
      }
    } catch (error: any) {
      if(denyReader(res,error))return;
      if (res.headersSent) {
        try { res.end(); } catch {}
      } else if (streamController.signal.aborted) {
        res.status(504).json({
          error: `MODEL_STREAM_TIMEOUT: ${provider} exceeded ${requestedTimeoutMs}ms`,
          code: "MODEL_STREAM_TIMEOUT",
          provider,
        });
      } else {
        sendAIProviderError(res, provider, error, "Anthropic chat stream failed");
      }
    } finally {
      clearTimeout(streamDeadline);
      req.off("aborted", abortOnDisconnect);
      res.off("close", abortOnDisconnect);
    }
  });

  // END PRESERVED AI PROVIDER ROUTES
}
