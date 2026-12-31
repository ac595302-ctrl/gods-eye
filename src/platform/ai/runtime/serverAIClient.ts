import { noJson } from '../../../shared/noJson';
import {
  markServerAIProviderHealthy,
  markServerAIProviderUnavailable,
} from './aiAvailability';
import { shouldPersistAIProviderCooldown } from './aiProviderErrors';

export class ServerAIRequestError extends Error {
  status: number;
  code?: string;
  provider?: string;
  retryAfterMs?: number;
  providerStatus?: number;
  providerReason?: string;

  constructor(message: string, options: {
    status: number;
    code?: string;
    provider?: string;
    retryAfterMs?: number;
    providerStatus?: number;
    providerReason?: string;
  }) {
    super(message);
    this.name = 'ServerAIRequestError';
    this.status = options.status;
    this.code = options.code;
    this.provider = options.provider;
    this.retryAfterMs = options.retryAfterMs;
    this.providerStatus = options.providerStatus;
    this.providerReason = options.providerReason;
  }
}

export async function postServerAI(
  path: string,
  body: Record<string, unknown>,
  init: { signal?: AbortSignal } = {},
) {
  const provider = String(body.provider || (path.includes('/anthropic') ? 'anthropic' : '')).toLowerCase();
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: init.signal,
  });
  const data = await response.json().catch(noJson);
  if (!response.ok) {
    const retryAfterMs = Number(data?.retryAfterMs) || undefined;
    const code = typeof data?.code === 'string' ? data.code : undefined;
    const message = data?.error || `Server AI request failed (${response.status})`;
    const providerStatus = Number.isFinite(Number(data?.providerStatus)) ? Number(data.providerStatus) : undefined;
    const providerReason = typeof data?.providerReason === 'string' ? data.providerReason : undefined;
    if (provider && shouldPersistAIProviderCooldown({
      status: response.status,
      code,
      providerStatus,
      providerReason,
    })) {
      markServerAIProviderUnavailable(provider, {
        retryAfterMs,
        status: response.status,
        reason: message,
      });
    }
    throw new ServerAIRequestError(message, {
      status: response.status,
      code,
      provider,
      retryAfterMs,
      providerStatus,
      providerReason,
    });
  }
  if (provider) markServerAIProviderHealthy(provider);
  return data;
}

export async function postServerAIStream(
  path: string,
  body: Record<string, unknown>,
  init: { signal?: AbortSignal } = {},
) {
  const provider = String(body.provider || (path.includes('/anthropic') ? 'anthropic' : path.includes('/generate') ? 'gemini' : '')).toLowerCase();
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: init.signal,
  });

  const contentType = response.headers.get('content-type') || '';
  if (!response.ok) {
    const data = await response.json().catch(noJson);
    const retryAfterMs = Number(data?.retryAfterMs) || undefined;
    const code = typeof data?.code === 'string' ? data.code : undefined;
    const message = data?.error || `Server AI stream failed (${response.status})`;
    const providerStatus = Number.isFinite(Number(data?.providerStatus)) ? Number(data.providerStatus) : undefined;
    const providerReason = typeof data?.providerReason === 'string' ? data.providerReason : undefined;
    if (provider && shouldPersistAIProviderCooldown({
      status: response.status,
      code,
      providerStatus,
      providerReason,
    })) {
      markServerAIProviderUnavailable(provider, {
        retryAfterMs,
        status: response.status,
        reason: message,
      });
    }
    throw new ServerAIRequestError(message, {
      status: response.status,
      code,
      provider,
      retryAfterMs,
      providerStatus,
      providerReason,
    });
  }

  if (!response.body || !contentType.includes('text/event-stream')) {
    throw new ServerAIRequestError('Server did not return an event stream', { status: 502, provider });
  }

  if (provider) markServerAIProviderHealthy(provider);
  return response;
}
