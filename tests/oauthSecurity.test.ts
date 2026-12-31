import {readBootstrapComposition} from './bootstrapComposition';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  OAUTH_ERROR_CODES,
  oauthResultPage,
  requestPathForLog,
} from '../src/features/external-apps/server/oauth/oauthSecurity';

const injectedTitle = 'Failed <img src=x onerror=alert("title")>';
const injectedMessage = '</p><svg onload=alert("message")>\u2028\u2029';
const injectedAccount = '</script><script>alert("account")</script>';
const page = oauthResultPage({
  nonce: 'test-csp-nonce',
  title: injectedTitle,
  message: injectedMessage,
  targetOrigin: 'https://app.example.test',
  eventType: 'GMAIL_AUTH_ERROR',
  payload: {
    type: 'ATTACKER_CONTROLLED_TYPE',
    error: 'attacker_controlled_error',
    accountEmail: injectedAccount,
  },
  errorCode: 'gmail_oauth_denied',
});

assert.doesNotMatch(page, /<img src=x/i, 'dynamic title must not become HTML');
assert.doesNotMatch(page, /<svg onload/i, 'dynamic message must not become HTML');
assert.doesNotMatch(page, /<script>alert\("account"\)<\/script>/i, 'provider account data must not terminate the JSON data block');
assert.match(page, /document\.getElementById\("oauth-result-title"\)\.textContent/);
assert.match(page, /document\.getElementById\("oauth-result-message"\)\.textContent/);

const dataBlock = page.match(/<script nonce="test-csp-nonce" id="oauth-result-data" type="application\/json">([\s\S]*?)<\/script>/)?.[1];
assert.ok(dataBlock, 'OAuth result must carry one inert JSON data block');
assert.equal((page.match(/nonce="test-csp-nonce"/g) || []).length, 2, 'both OAuth scripts must carry the response CSP nonce');
assert.doesNotMatch(dataBlock, /[<>&]/, 'HTML-significant characters must be escaped inside the data block');
const result = JSON.parse(dataBlock);
assert.equal(result.title, injectedTitle, 'safe serialization must preserve operator-facing text');
assert.equal(result.message, injectedMessage, 'safe serialization must preserve provider-facing Unicode as inert text');
assert.equal(result.eventPayload.accountEmail, injectedAccount, 'safe serialization must preserve account metadata as data');
assert.equal(result.eventPayload.type, 'GMAIL_AUTH_ERROR', 'the server-owned event type must override payload fields');
assert.equal(result.eventPayload.error, 'gmail_oauth_denied', 'the server-owned allowlisted error code must override payload fields');

const redditPage = oauthResultPage({
  nonce: 'reddit-test-nonce',
  title: 'Reddit Connected',
  message: 'The connection is ready.',
  targetOrigin: 'https://app.example.test',
  eventType: 'REDDIT_AUTH_SUCCESS',
});
assert.match(redditPage, /REDDIT_AUTH_SUCCESS/, 'shared OAuth result pages support Reddit popup events');

assert.ok(OAUTH_ERROR_CODES.includes('gmail_oauth_denied'));
assert.ok(OAUTH_ERROR_CODES.includes('x_oauth_failed'));
assert.ok(OAUTH_ERROR_CODES.includes('reddit_oauth_failed'));

const sensitiveUrl = '/auth/x/callback?code=oauth-code&state=oauth-state&access_token=access&refresh_token=refresh&error_description=private';
assert.equal(requestPathForLog(sensitiveUrl), '/auth/x/callback');
assert.equal(requestPathForLog(`https://localhost:3000${sensitiveUrl}#fragment`), '/auth/x/callback');
assert.equal(requestPathForLog('api/provider?token=secret'), '/api/provider');
assert.equal(requestPathForLog(''), '/');

const serverSource = readBootstrapComposition() + '\n' + fs.readFileSync('src/server/bootstrap/deploymentHttpRuntime.ts', 'utf8');
const oauthRoutesSource = fs.readFileSync('src/features/external-apps/server/gmailLegacyRoutes.ts', 'utf8') + '\n'
  + fs.readFileSync('src/features/external-apps/server/xLegacyRoutes.ts', 'utf8');
// The retired Sentinel panel had its own copy; External Apps owns the Gmail connection UI.
const connectionsSource = fs.readFileSync('src/features/external-apps/ui/ConnectionsPanel.tsx', 'utf8');
assert.match(serverSource, /path: requestPathForLog\(req\.originalUrl\)/,
  'slow/error request diagnostics must use the query-free path helper');
assert.doesNotMatch(serverSource, /path: req\.originalUrl/,
  'slow/error request diagnostics must never log the raw URL');
assert.doesNotMatch(serverSource + oauthRoutesSource, /errorCode: error instanceof Error \? error\.message/,
  'OAuth popup events must never expose raw provider exception text');
for (const handled of [/'missing_google_oauth_credentials'/, /endsWith\('_oauth_denied'\)/, /endsWith\('_oauth_expired'\)/, /'gmail_oauth_missing_code'/, /The sign-in for \$\{providerLabel\(provider\)\} did not finish\. Connect once more\./]) {
  assert.match(connectionsSource, handled, `Gmail connection UI must translate ${handled} into operator-facing copy`);
}

console.log('OAuth callback output and request-log security tests passed.');
