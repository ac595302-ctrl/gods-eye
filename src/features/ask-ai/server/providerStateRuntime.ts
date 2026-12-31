import type express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { godsEyeDataPath } from '../../../server/dataDirectory';

// BEGIN PRESERVED AI PROVIDER TYPE
type ServerAIProvider = "gemini" | "openai" | "openrouter" | "groq" | "cerebras" | "anthropic";

// END PRESERVED AI PROVIDER TYPE
export type { ServerAIProvider };

type ProviderStatePorts = { getEnv(...names: string[]): string; INTEL_SEARCH_TO_AI_PROVIDER: Record<string, string>; intelSearchProviderCooldowns: Map<string, { until: number; reason: string }> };
export function createProviderStateRuntime({ getEnv, INTEL_SEARCH_TO_AI_PROVIDER, intelSearchProviderCooldowns }: ProviderStatePorts) {
  // BEGIN PRESERVED AI PROVIDER STATE
const geminiPromptResponseCache = new Map<string, { expiresAt: number; payload: unknown }>();
const GEMINI_PROMPT_CACHE_TTL_MS = 5 * 60_000;

function geminiPromptCacheKey(model: string, body: Record<string, unknown>) {
  return crypto.createHash('sha256').update(JSON.stringify({
    model,
    contents: body.contents,
    config: body.config,
  })).digest('hex');
}

function readGeminiPromptCache(key: string) {
  const entry = geminiPromptResponseCache.get(key);
  if (!entry || entry.expiresAt < Date.now()) {
    geminiPromptResponseCache.delete(key);
    return null;
  }
  return entry.payload;
}

function writeGeminiPromptCache(key: string, payload: unknown) {
  geminiPromptResponseCache.set(key, { expiresAt: Date.now() + GEMINI_PROMPT_CACHE_TTL_MS, payload });
  if (geminiPromptResponseCache.size > 128) {
    const oldest = [...geminiPromptResponseCache.entries()].sort((left, right) => left[1].expiresAt - right[1].expiresAt)[0]?.[0];
    if (oldest) geminiPromptResponseCache.delete(oldest);
  }
}

type AIProviderCooldown = {
  until: number;
  status: number;
  reason: string;
};

const PERSISTENT_AI_PROVIDER_COOLDOWN_STATUSES = new Set([401, 402, 403]);
const aiProviderCooldowns = new Map<ServerAIProvider, AIProviderCooldown>();
const AI_PROVIDER_COOLDOWN_PATH = godsEyeDataPath("ai-provider-cooldowns.json");

function readPersistedAIProviderCooldowns() {
  try {
    if (!fs.existsSync(AI_PROVIDER_COOLDOWN_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(AI_PROVIDER_COOLDOWN_PATH, "utf8")) as Record<string, AIProviderCooldown>;
    return Object.fromEntries(
      Object.entries(parsed).filter(([, cooldown]) => (
        Number.isFinite(cooldown?.until) &&
        cooldown.until > Date.now() &&
        PERSISTENT_AI_PROVIDER_COOLDOWN_STATUSES.has(Number(cooldown?.status))
      ))
    ) as Partial<Record<ServerAIProvider, AIProviderCooldown>>;
  } catch {
    return {};
  }
}

function persistAIProviderCooldowns() {
  const active = Object.fromEntries(
    [...aiProviderCooldowns.entries()].filter(([, cooldown]) => cooldown.until > Date.now())
  );
  fs.mkdirSync(path.dirname(AI_PROVIDER_COOLDOWN_PATH), { recursive: true });
  fs.writeFileSync(AI_PROVIDER_COOLDOWN_PATH, `${JSON.stringify(active, null, 2)}\n`, { mode: 0o600 });
}

for (const [provider, cooldown] of Object.entries(readPersistedAIProviderCooldowns())) {
  aiProviderCooldowns.set(provider as ServerAIProvider, cooldown);
}

function activeAIProviderCooldown(provider: ServerAIProvider) {
  const cooldown = aiProviderCooldowns.get(provider);
  if (!cooldown) return null;
  if (cooldown.until <= Date.now()) {
    aiProviderCooldowns.delete(provider);
    persistAIProviderCooldowns();
    return null;
  }
  return cooldown;
}

function clearAIProviderCooldown(provider: ServerAIProvider) {
  aiProviderCooldowns.delete(provider);
  persistAIProviderCooldowns();
}

function parseRetryAfterMs(value: unknown) {
  const raw = String(value || "").trim();
  if (!raw) return 0;
  if (/^\d+(\.\d+)?$/.test(raw)) return Math.max(0, Number(raw) * 1000);
  const retryAt = Date.parse(raw);
  return Number.isFinite(retryAt) ? Math.max(0, retryAt - Date.now()) : 0;
}

function getAIProviderErrorStatus(error: any) {
  const status = Number(error?.status || error?.statusCode || error?.response?.status);
  return Number.isFinite(status) && status >= 400 && status <= 599 ? status : 500;
}

function getAIProviderRetryAfterMs(error: any, status: number) {
  const headers = error?.headers;
  const headerValue = typeof headers?.get === "function"
    ? headers.get("retry-after")
    : headers?.["retry-after"] || headers?.["Retry-After"];
  const explicit = parseRetryAfterMs(headerValue);
  if (explicit > 0) return explicit;
  if (status === 402) return 5 * 60_000;
  if (status === 401 || status === 403) return 15 * 60_000;
  if (status === 429) return 90_000;
  return 0;
}

function getAIProviderRetryAfterHeader(error: any) {
  const headers = error?.headers;
  const value = typeof headers?.get === "function"
    ? headers.get("retry-after")
    : headers?.["retry-after"] || headers?.["Retry-After"];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isQuotaEntitlementFailure(error: any, status = getAIProviderErrorStatus(error)) {
  if (status !== 429) return false;
  const reason = String(error?.message || error?.providerReason || error?.response?.data?.error?.message || "");
  return /free-models-per-day|free models? per day|daily free model|daily quota|quota exhausted|usage limit/i.test(reason);
}

function markAIProviderFailure(provider: ServerAIProvider, error: any) {
  const status = getAIProviderErrorStatus(error);
  // A 429/5xx is usually scoped to one model endpoint, upstream host, or free
  // model pool. Persisting it at provider scope blocks unrelated healthy routes
  // such as other OpenRouter upstreams.
  if (!PERSISTENT_AI_PROVIDER_COOLDOWN_STATUSES.has(status) || isQuotaEntitlementFailure(error, status)) return null;
  const retryAfterMs = getAIProviderRetryAfterMs(error, status);
  if (retryAfterMs <= 0) return null;
  const reason = String(error?.message || "Provider temporarily unavailable")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);
  const cooldown = {
    until: Date.now() + Math.min(retryAfterMs, 60 * 60_000),
    status,
    reason,
  };
  aiProviderCooldowns.set(provider, cooldown);
  persistAIProviderCooldowns();
  bridgeAICooldownToIntelSearch(provider, cooldown.until, cooldown.reason);
  return cooldown;
}

function bridgeIntelSearchCooldownToAI(providerId: string, until: number, reason: string, status = 401) {
  const aiProvider = INTEL_SEARCH_TO_AI_PROVIDER[providerId] as ServerAIProvider | undefined;
  if (!aiProvider) return;
  const existing = aiProviderCooldowns.get(aiProvider);
  if (existing && existing.until >= until) return;
  aiProviderCooldowns.set(aiProvider, { until, status, reason: reason.slice(0, 320) });
  persistAIProviderCooldowns();
}

function bridgeAICooldownToIntelSearch(provider: ServerAIProvider, until: number, reason: string) {
  const existing = intelSearchProviderCooldowns.get(provider);
  if (existing && existing.until >= until) return;
  intelSearchProviderCooldowns.set(provider, { until, reason: reason.slice(0, 240) });
}

function sendAIProviderCooldown(res: express.Response, provider: ServerAIProvider, cooldown: AIProviderCooldown) {
  const retryAfterMs = Math.max(0, cooldown.until - Date.now());
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
  const responseStatus = [401, 402, 403, 429].includes(cooldown.status) ? cooldown.status : 503;
  const message = cooldown.status === 401
    ? "The selected AI route rejected its configured credentials."
    : cooldown.status === 402
      ? "The selected AI route requires an active billing entitlement."
      : cooldown.status === 403
        ? "The selected AI route is not available to this account."
        : cooldown.status === 429
          ? "The selected AI route is rate limited. Retry after the indicated backoff window."
          : "The selected AI route is temporarily unavailable.";
  return res.status(responseStatus).json({
    error: message,
    code: "PROVIDER_COOLDOWN",
    provider,
    providerStatus: cooldown.status,
    providerReason: message,
    retryAfterMs,
  });
}

function sendAIProviderError(
  res: express.Response,
  provider: ServerAIProvider,
  error: any,
  fallbackMessage: string,
) {
  const status = getAIProviderErrorStatus(error);
  const quotaEntitlement = isQuotaEntitlementFailure(error, status);
  const cooldown = markAIProviderFailure(provider, error);
  const upstreamMessage = String(error?.message || fallbackMessage).slice(0, 900);
  const retryAfterMs = getAIProviderRetryAfterMs(error, status);
  const retryAfterHeader = getAIProviderRetryAfterHeader(error);
  const message = quotaEntitlement
    ? "The selected AI route has exhausted its current usage allowance. Choose another configured route or retry after the provider window resets."
    : status === 429
      ? "The selected AI route is rate limited. Retry after the indicated backoff window."
      : status === 401
        ? "The selected AI route rejected its configured credentials."
        : status === 402
          ? "The selected AI route requires an active billing entitlement."
          : status === 403
            ? "The selected AI route is not available to this account."
            : status === 413
              ? "The AI request is too large for the selected route."
              : status >= 500
                ? "The selected AI route is temporarily unavailable."
                : fallbackMessage;
  if (cooldown) {
    console.warn(`AI provider ${provider} paused after HTTP ${status}: ${upstreamMessage.slice(0, 220)}`);
  } else if (quotaEntitlement || status === 429) {
    console.warn(`Server AI ${provider} quota/rate-limit response: ${upstreamMessage.slice(0, 220)}`);
  } else {
    console.error(`Server AI ${provider} error:`, error);
  }
  if (status === 429 && retryAfterMs > 0) {
    res.setHeader("Retry-After", retryAfterHeader || String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
  }
  return res.status(status).json({
    error: message,
    code: cooldown ? "PROVIDER_UNAVAILABLE" : quotaEntitlement ? "PROVIDER_QUOTA" : "PROVIDER_ERROR",
    provider,
    providerStatus: status,
    providerReason: message,
    retryAfterMs: cooldown ? Math.max(0, cooldown.until - Date.now()) : retryAfterMs || undefined,
  });
}

function getOpenAICompatibleProvider(provider: ServerAIProvider) {
  if (provider === "openai") {
    return { apiKey: getEnv("OPENAI_API_KEY"), baseURL: undefined, defaultModel: "gpt-4o-mini" };
  }
  if (provider === "openrouter") {
    return { apiKey: getEnv("OPENROUTER_API_KEY", "VITE_OPENROUTER_API_KEY"), baseURL: "https://openrouter.ai/api/v1", defaultModel: "openrouter/free" };
  }
  if (provider === "groq") {
    return { apiKey: getEnv("GROQ_API_KEY", "VITE_GROQ_API_KEY"), baseURL: "https://api.groq.com/openai/v1", defaultModel: "llama-3.3-70b-versatile" };
  }
  if (provider === "cerebras") {
    return { apiKey: getEnv("CEREBRAS_API_KEY"), baseURL: "https://api.cerebras.ai/v1", defaultModel: "llama3.1-8b" };
  }
  return null;
}

  // END PRESERVED AI PROVIDER STATE
  return { activeAIProviderCooldown, bridgeIntelSearchCooldownToAI, aiProviderCooldowns, persistAIProviderCooldowns, clearAIProviderCooldown, sendAIProviderCooldown, sendAIProviderError, getOpenAICompatibleProvider, geminiPromptCacheKey, readGeminiPromptCache, writeGeminiPromptCache };
}
