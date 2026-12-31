const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
/** Installed app-server TurnError.codexErrorInfo, not free-form exception text.
 * Only code-owned categories cross the app boundary; no raw message/details. */
export function nativeTurnFailureCode(value: unknown): string {
  const turn = object(value);
  if (turn.status === 'interrupted') return 'native_interrupted';
  const info = object(turn.error).codexErrorInfo;
  const codes: Record<string, string> = {
    contextWindowExceeded: 'native_context', sessionBudgetExceeded: 'native_session_budget',
    usageLimitExceeded: 'native_usage_limit', rateLimitExceeded: 'native_rate_limit',
    flexUnavailable: 'native_unavailable', serverOverloaded: 'native_overloaded',
    internalServerError: 'native_service', unauthorized: 'native_unauthorized',
    badRequest: 'native_bad_request', sandboxError: 'sandbox_setup',
    cyberPolicy: 'native_policy', misalignmentPolicyViolation: 'native_policy', tooManyDenials: 'native_policy',
  };
  if (typeof info === 'string') return Object.hasOwn(codes, info) ? codes[info] : 'native_incomplete';
  const record = object(info);
  for (const key of ['httpConnectionFailed', 'responseStreamConnectionFailed', 'responseStreamDisconnected', 'responseTooManyFailedAttempts']) {
    if (!Object.hasOwn(record, key)) continue;
    const status = object(record[key]).httpStatusCode;
    if (status === 401 || status === 403) return 'native_unauthorized';
    if (status === 429) return 'native_rate_limit';
    if (status === 400 || status === 422) return 'native_bad_request';
    if (typeof status === 'number' && status >= 500 && status <= 599) return 'native_service';
    return key === 'httpConnectionFailed' ? 'native_connection' : 'native_stream';
  }
  return 'native_incomplete';
}
