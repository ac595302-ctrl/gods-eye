/** Native account metadata, not a pricing estimate or permission to buy usage.
 *
 * An account has two windows (five hours and a week) or one. An account with one names the other as null; that is an
 * answer. A window that is left out, or has no number, is not: then nothing starts. */
export function sourceJobQuotaAvailable(raw: unknown, minimum: number) {
  const data = raw as { rateLimits?: unknown; rateLimitsByLimitId?: Record<string, unknown> } | null;
  type Window = { usedPercent?: number } | null;
  const bucket = (data?.rateLimitsByLimitId?.codex || data?.rateLimits) as { primary?: Window; secondary?: Window } | undefined;
  const windows = [bucket?.primary, bucket?.secondary].filter(window => window !== null);
  return windows.length > 0 && windows.every(window => {
    const value = window?.usedPercent;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 && 100 - value > minimum;
  });
}
export function sourceJobTokenUsage(raw: unknown) {
  const value = raw as Record<string, unknown> | null;
  const fields = ['inputTokens', 'cachedInputTokens', 'outputTokens', 'reasoningOutputTokens'] as const;
  if (!value || fields.some(field => !Number.isSafeInteger(value[field]) || Number(value[field]) < 0)) return null;
  return Object.fromEntries(fields.map(field => [field, Number(value[field])])) as { inputTokens: number; cachedInputTokens: number; outputTokens: number; reasoningOutputTokens: number };
}
export function sourceJobPrimaryQuota(raw: unknown) {
  const data=raw as {rateLimits?:unknown;rateLimitsByLimitId?:Record<string,unknown>}|null;
  const bucket=(data?.rateLimitsByLimitId?.codex||data?.rateLimits) as {primary?:{usedPercent?:number;resetsAt?:number;windowDurationMins?:number}}|undefined;
  const value=bucket?.primary;
  return value && typeof value.usedPercent==='number' && Number.isFinite(value.usedPercent) && value.usedPercent>=0 && value.usedPercent<=100 && Number.isSafeInteger(value.resetsAt) && value.windowDurationMins===300
    ? {resetAt:value.resetsAt!,usedPercent:value.usedPercent} : null;
}
