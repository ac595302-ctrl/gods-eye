import { expect, test } from '@playwright/test';

// SYNTHETIC: indicator lists in the route's shape; no network. Indicators are defanged and never links.
test('the Cyber panel lists researcher reports with their posts and counts C2 servers', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  let limited = false;
  await page.route('**/api/**', (route) => new URL(route.request().url()).pathname === '/api/cyber/indicators'
    ? route.fulfill({ json: { indicators: [
      { id: 't1', source: 'tweetfeed', type: 'url', value: 'https://bad.example/kit', labels: ['#phishing'], firstSeen: new Date(Date.now() - 20 * 60_000).toISOString(), reporter: '@Researcher1', reference: 'https://x.com/Researcher1/status/1' },
      { id: 't2', source: 'tweetfeed', type: 'ip', value: '192.0.2.4', labels: ['#Cobaltstrike'], firstSeen: new Date(Date.now() - 3 * 3_600_000).toISOString(), reporter: '@Researcher2' },
      { id: 'f1', source: 'feodo', type: 'ip', value: '198.51.100.7:443', labels: ['QakBot'], firstSeen: '2026-11-20T00:00:00Z', country: 'US' }],
      sources: [{ id: 'feodo', name: 'Feodo Tracker', licence: 'CC0', count: 1 }, { id: 'tweetfeed', name: 'TweetFeed', licence: 'CC0', count: 2, ...(limited ? { limited: true } : {}) }], anchors: {}, retrievedAt: new Date().toISOString(),
      note: 'Listings and researcher reports, not observed attacks.' } })
    : route.fulfill({ status: 503, json: {} }));
  await page.setViewportSize({ width: 520, height: 800 });
  await page.goto('/tests/e2e/fixtures/cyber-indicators.html');
  const panel = page.getByRole('region', { name: 'Threat indicators' });
  await expect(panel).toContainText('1 botnet C2 server listed by Feodo Tracker · 2 researcher reports from the past 7 days.');
  await expect(panel).toContainText('hxxps://bad[.]example/kit');
  await expect(panel.getByRole('link', { name: "Open @Researcher1's post" })).toHaveAttribute('href', 'https://x.com/Researcher1/status/1');
  await expect(panel.getByRole('link')).toHaveCount(1, { timeout: 2000 });
  await expect(panel).toContainText('192[.]0[.]2[.]4');
  await panel.screenshot({ path: info.outputPath('cyber-indicators.png') });
  // A list cut at the reader's limit is labelled as the newest reports, not as the week's total.
  limited = true; await page.reload();
  await expect(panel).toContainText('1 botnet C2 server listed by Feodo Tracker · the newest 2 researcher reports from the past 7 days (more were posted).');
  expect(errors).toEqual([]);
});
