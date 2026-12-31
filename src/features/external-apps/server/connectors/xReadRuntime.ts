import type { XReadCooldown } from './xReadHost';
import type { XReadTransport, XTransportResponse } from './drivers/x/xTransport';

export interface XReadRateLimitMetadata {
  limit: string | null;
  remaining: string | null;
  reset: string | null;
}

export class XProviderHttpError extends Error {
  constructor(
    readonly status: number,
    readonly endpoint: string,
    readonly payload: unknown,
    readonly retryAfterMs?: number,
  ) {
    super(providerMessage(payload, `X API request failed with HTTP ${status}`));
    this.name = 'XProviderHttpError';
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function providerMessage(payload: unknown, fallback: string) {
  const root = record(payload);
  const firstError = Array.isArray(root?.errors) ? record(root.errors[0]) : undefined;
  const candidate = firstError?.detail || firstError?.message || root?.detail || root?.title
    || root?.error_description || root?.error;
  if (typeof candidate !== 'string' || !candidate.trim()) return fallback;
  return candidate.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500) || fallback;
}

/** Shared bounded request path for legacy X API reads; uses the gateway's transport and cooldown owner. */
export async function requestXReadJson(
  accessToken: string,
  path: string,
  params: URLSearchParams,
  cooldown: XReadCooldown,
  transport: XReadTransport,
  timeoutMs = 10_000,
): Promise<{ payload: unknown; rateLimit: XReadRateLimitMetadata }> {
  cooldown.assertReady();
  const apiPath = path.startsWith('/2/') ? path : `/2${path.startsWith('/') ? path : `/${path}`}`;
  const response: XTransportResponse = await transport.get(apiPath, params, accessToken, timeoutMs);

  if (response.status === 429) {
    try { cooldown.recordRateLimit(response.retryAfterMs); }
    catch { /* Keep the provider's explicit 429 authoritative even if persistence fails. */ }
  }
  if (response.status < 200 || response.status >= 300) {
    throw new XProviderHttpError(response.status, path, response.payload, response.retryAfterMs);
  }
  return {
    payload: response.payload,
    rateLimit: {
      limit: response.rateLimit?.limit ?? null,
      remaining: response.rateLimit?.remaining ?? null,
      reset: response.rateLimit?.reset ?? null,
    },
  };
}
