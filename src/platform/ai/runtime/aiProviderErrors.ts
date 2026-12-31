export type AIProviderErrorDetails = {
  provider: string;
  status?: number;
  code?: string;
  reason: string;
  retryAfterMs?: number;
  entitlementFailure: boolean;
  retryable: boolean;
};

export const PERSISTENT_AI_PROVIDER_COOLDOWN_STATUSES = [401, 402, 403] as const;

const QUOTA_ENTITLEMENT_PATTERN = /key limit|monthly limit|usage limit|insufficient credits|payment required|free-models-per-day|free models? per day|daily free model|daily quota|quota exhausted/i;

type AIProviderErrorLike = {
  message?: unknown;
  status?: unknown;
  code?: unknown;
  provider?: unknown;
  providerStatus?: unknown;
  providerReason?: unknown;
  retryAfterMs?: unknown;
};

const numericStatus = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 400 && parsed <= 599 ? parsed : undefined;
};

export function getAIProviderErrorDetails(error: unknown): AIProviderErrorDetails {
  const value = (error || {}) as AIProviderErrorLike;
  const status = numericStatus(value.providerStatus) || numericStatus(value.status);
  const reason = String(value.providerReason || value.message || 'AI provider request failed')
    .replace(/\s+/g, ' ')
    .trim();
  const provider = String(value.provider || '').trim().toLowerCase();
  const code = typeof value.code === 'string' ? value.code : undefined;
  const retryAfterMs = Number(value.retryAfterMs) > 0 ? Number(value.retryAfterMs) : undefined;
  const entitlementFailure = (
    [401, 402, 403].includes(status || 0)
    || QUOTA_ENTITLEMENT_PATTERN.test(reason)
    || /invalid api key|unauthorized|forbidden/i.test(reason)
  );
  const retryable = (
    !entitlementFailure
    && code !== 'PROVIDER_COOLDOWN'
    && [429, 500, 502, 503, 504].includes(status || 0)
  );

  return {
    provider,
    status,
    code,
    reason,
    retryAfterMs,
    entitlementFailure,
    retryable,
  };
}

export function shouldPersistAIProviderCooldown(error: unknown) {
  const details = getAIProviderErrorDetails(error);
  if (details.code === 'MODEL_ACCESS_DENIED') return false;
  // A 429 is often scoped to one model, one upstream, or one free-model pool.
  // Persisting it as a provider-wide cooldown makes healthy routes look broken
  // and causes repeated false failures in Intel Search.
  if (details.status === 429) return false;
  const status = details.status;
  return PERSISTENT_AI_PROVIDER_COOLDOWN_STATUSES.includes(
    status as (typeof PERSISTENT_AI_PROVIDER_COOLDOWN_STATUSES)[number],
  );
}
