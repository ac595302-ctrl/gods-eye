export type UploadLimits = {
  jsonBodyLimitBytes: number;
  parseDocumentMaxBytes: number;
};

export const UPLOAD_POLICY_RETRY_MESSAGE = 'Upload limits are unavailable. Retry in a moment.';
export const UPLOAD_POLICY_TIMEOUT_MS = 10_000;
const MIN_JSON_BODY_LIMIT_BYTES = 64 * 1024;
const MAX_JSON_BODY_LIMIT_BYTES = 25 * 1024 * 1024;

export class UploadPolicyUnavailableError extends Error {
  constructor() {
    super(UPLOAD_POLICY_RETRY_MESSAGE);
    this.name = 'UploadPolicyUnavailableError';
  }
}

function isValidLimit(value: unknown) {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

function parseUploadLimits(payload: unknown): UploadLimits | null {
  if (!payload || typeof payload !== 'object') return null;
  const candidate = payload as Partial<UploadLimits>;
  if (
    !isValidLimit(candidate.jsonBodyLimitBytes)
    || Number(candidate.jsonBodyLimitBytes) < MIN_JSON_BODY_LIMIT_BYTES
    || Number(candidate.jsonBodyLimitBytes) > MAX_JSON_BODY_LIMIT_BYTES
    || !isValidLimit(candidate.parseDocumentMaxBytes)
  ) return null;
  return {
    jsonBodyLimitBytes: Number(candidate.jsonBodyLimitBytes),
    parseDocumentMaxBytes: Number(candidate.parseDocumentMaxBytes),
  };
}

/** Fetch the server-owned upload policy without retaining an unbounded cache. */
export async function fetchUploadLimits(signal?: AbortSignal): Promise<UploadLimits> {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(new UploadPolicyUnavailableError()), UPLOAD_POLICY_TIMEOUT_MS);
  try {
    const response = await fetch('/api/config/upload-limits', {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) throw new UploadPolicyUnavailableError();
    const limits = parseUploadLimits(await response.json());
    controller.signal.throwIfAborted();
    if (!limits) throw new UploadPolicyUnavailableError();
    return limits;
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (error instanceof UploadPolicyUnavailableError) throw error;
    throw new UploadPolicyUnavailableError();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
