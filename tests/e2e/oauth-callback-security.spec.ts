import { expect, test } from '@playwright/test';

test('OAuth callback errors render provider text as inert generic UI', async ({ page }) => {
  const injection = '</p><script>window.__oauthCallbackInjected=true</script><svg onload=alert("oauth")>';
  const cases = [
    { path: '/auth/google/callback', heading: 'Gmail OAuth Failed' },
    { path: '/auth/x/callback', heading: 'X OAuth Failed' },
  ];

  for (const entry of cases) {
    const query = new URLSearchParams({
      error: 'access_denied',
      error_description: injection,
      state: 'provider-controlled-state',
    });
    const response = await page.goto(`${entry.path}?${query}`);
    expect(response?.status()).toBe(400);
    await expect(page.getByRole('heading', { name: entry.heading })).toBeVisible();
    await expect(page.locator('svg[onload]')).toHaveCount(0);
    expect(await page.content()).not.toContain('oauthCallbackInjected');
    expect(await page.evaluate(() => '__oauthCallbackInjected' in window)).toBe(false);
  }
});

test('Google callback rejects forged or missing browser state before exchanging a code', async ({ page }) => {
  for (const state of ['', Buffer.from(JSON.stringify({ targetOrigin: 'https://attacker.example' })).toString('base64url'), 'A'.repeat(43)]) {
    const query = new URLSearchParams({ code: 'synthetic-never-exchange', state });
    const response = await page.goto(`/auth/google/callback?${query}`);
    expect(response?.status()).toBe(400);
    expect(response?.headers()['cache-control']).toBe('no-store');
    await expect(page.getByRole('heading', { name: 'Gmail OAuth Failed' })).toBeVisible();
    await expect(page.getByText(/expired or could not be verified in this browser/)).toBeVisible();
    const result = JSON.parse(await page.locator('#oauth-result-data').textContent() || '{}');
    expect(result.eventPayload.error).toBe('gmail_oauth_expired');
    expect(result.targetOrigin).not.toBe('https://attacker.example');
  }
});
