import assert from 'node:assert/strict';
import { nativeTurnFailureCode } from '../src/features/ask-ai/server/research/nativeTurnFailure';
import { nativeResearchFailure } from '../src/features/ask-ai/server/research/nativeResearchFailure';
import { CodexResearchError } from '../src/features/ask-ai/server/research/codexEngine';
const examples: Array<[unknown, string]> = [
  ['contextWindowExceeded', 'native_context'], ['sessionBudgetExceeded', 'native_session_budget'],
  ['usageLimitExceeded', 'native_usage_limit'], ['rateLimitExceeded', 'native_rate_limit'],
  ['serverOverloaded', 'native_overloaded'], ['unauthorized', 'native_unauthorized'],
  ['badRequest', 'native_bad_request'], ['sandboxError', 'sandbox_setup'], ['cyberPolicy', 'native_policy'],
  [{ httpConnectionFailed: { httpStatusCode: 429 } }, 'native_rate_limit'],
  [{ responseTooManyFailedAttempts: { httpStatusCode: 403 } }, 'native_unauthorized'],
  [{ responseStreamConnectionFailed: { httpStatusCode: 400 } }, 'native_bad_request'],
  [{ responseStreamDisconnected: { httpStatusCode: 503 } }, 'native_service'],
  [{ responseStreamDisconnected: { httpStatusCode: null } }, 'native_stream'],
  [{ httpConnectionFailed: { httpStatusCode: null } }, 'native_connection'],
  ['other', 'native_incomplete'], ['unrecognized private detail', 'native_incomplete'], [null, 'native_incomplete'],
];
for (const [info, expected] of examples) {
  const code = nativeTurnFailureCode({ status: 'failed', error: { codexErrorInfo: info, message: 'Never expose private prompt/token/path', additionalDetails: 'private-secret' } });
  assert.equal(code, expected);
  const message = nativeResearchFailure(new CodexResearchError(code, 'raw-private-secret'));
  assert.ok(message); assert.doesNotMatch(message, /private-secret|prompt\/token|raw-private/);
}
assert.equal(nativeTurnFailureCode({ status: 'interrupted' }), 'native_interrupted');
for (const value of [null, [], 'private', { error: { codexErrorInfo: ['rateLimitExceeded'] } }]) assert.equal(nativeTurnFailureCode(value), 'native_incomplete');
console.log('Installed native completion categories and structured HTTP failures produce useful code-owned errors without exposing raw diagnostic content.');

for(const code of ['protocol_frame','protocol_binding','protocol_web_shape']){const message=nativeResearchFailure(new CodexResearchError(code,'private-source-and-path'));assert.match(message!,/NR-0[123]/);assert.doesNotMatch(message!,/private-source/);}
