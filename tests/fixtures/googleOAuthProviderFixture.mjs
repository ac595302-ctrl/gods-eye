// Explicitly installed only into the isolated OAuth route-test child process.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
if (process.env.GODS_EYE_OAUTH_TEST_FIXTURE !== '1') throw new Error('OAuth fixture is test-only');
const exchanges = [];
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url === 'https://oauth2.googleapis.com/token') {
    const params = new URLSearchParams(init?.body);
    assert.equal(params.get('client_id'), 'fixture-google-client');
    assert.equal(params.get('client_secret'), 'fixture-google-secret');
    assert.equal(params.get('grant_type'), 'authorization_code');
    assert.match(params.get('code_verifier'), /^[A-Za-z0-9_-]{64}$/);
    assert.ok(['fixture-success', 'fixture-failure'].includes(params.get('code')));
    exchanges.push(Object.fromEntries(params));
    fs.mkdirSync('.data', { recursive: true });
    fs.writeFileSync(path.resolve('.data/oauth-test-exchanges.json'), JSON.stringify(exchanges));
    return params.get('code') === 'fixture-failure'
      ? Response.json({ error: 'invalid_grant', error_description: 'synthetic-private-provider-error' }, { status: 400 })
      : Response.json({ access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600, token_type: 'Bearer' });
  }
  if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/profile') {
    assert.equal(init?.headers?.Authorization, 'Bearer fixture-access');
    return Response.json({ emailAddress: 'fixture@example.test' });
  }
  throw new Error('External network disabled in isolated OAuth fixture');
};
