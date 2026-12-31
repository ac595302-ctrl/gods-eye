import { expect, test } from '@playwright/test';

// News program pass 4: a godseye-market block in a research answer draws Stock Desk's own chart from the app's market
// route. SYNTHETIC answer and candles (fixture route); no model and no market provider are called.
const engines = { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'], defaultEffort: 'low' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } };
const day = 86_400;
function syntheticCandles(from: number, to: number) {
  const t: number[] = [], o: number[] = [], h: number[] = [], l: number[] = [], c: number[] = [], v: number[] = [];
  let close = 100;
  for (let time = Math.floor(from / day) * day, index = 0; time <= to; time += day, index += 1) {
    const open = close, next = 100 + 12 * Math.sin(index / 9) + index * 0.08;
    t.push(time); o.push(open); c.push(next); h.push(Math.max(open, next) + 1.2); l.push(Math.min(open, next) - 1.2); v.push(1_000_000 + (index % 7) * 90_000);
    close = next;
  }
  return { s: 'ok', source: 'synthetic test candles', t, o, h, l, c, v };
}

test('a market block renders the Stock Desk chart from app data; an invalid block stays text', async ({ page }, info) => {
  const chartRequests: URL[] = [];
  const answer = [
    '## Price context',
    'The synthetic issuer moved with the sector over six months.',
    '```godseye-market\n{"version":1,"symbol":"TEST","range":"6M","note":"Synthetic test prices for this check."}\n```',
    'A second block that tries to carry its own prices is refused:',
    '```godseye-market\n{"version":1,"symbol":"TEST","prices":[1,2,3]}\n```',
  ].join('\n\n');
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/chart')) { chartRequests.push(url); return route.fulfill({ json: syntheticCandles(Number(url.searchParams.get('from')), Number(url.searchParams.get('to'))) }); }
    if (url.pathname.endsWith('/market/issuer/timeline')) return route.fulfill({ json: { markers: [] } });
    if (url.pathname.endsWith('/feed/run')) return route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'completed', runId: 'fixture', state: 'completed', answer, citations: [] }) + '\n' });
    if (url.pathname.endsWith('/conversations')) return route.fulfill({ json: route.request().method() === 'GET' ? { projects: [], conversations: [] } : { id: '7a1f2c00-0000-4000-8000-00000000c4a1', title: 'Market fixture', turns: [], updatedAt: '2026-12-05T00:00:00.000Z' } });
    return route.fulfill({ json: { ...engines, text: '', enabled: false, items: [], servers: [], automations: [] } });
  });
  await page.goto('/tests/e2e/fixtures/intel-search.html');
  await page.getByLabel('Research question').fill('How has TEST traded?');
  await page.getByRole('button', { name: 'Run research' }).click();
  const figure = page.getByRole('figure', { name: 'TEST price chart' });
  await expect(figure).toBeVisible();
  await expect(figure.getByText('Synthetic test prices for this check.')).toBeVisible();
  await expect(figure).toContainText('It has no saved prices.');
  expect(chartRequests).toHaveLength(0);
  await figure.getByRole('button',{name:'Load current TEST chart'}).click();
  await expect(figure.getByText('TEST · synthetic test candles')).toBeVisible();
  await expect(figure.getByRole('button', { name: 'Open in Stock Desk' })).toBeVisible();
  expect(chartRequests.length).toBeGreaterThan(0);
  expect(chartRequests[0].searchParams.get('symbol')).toBe('TEST');
  // The answer's 6M range is the chart's starting range: about six months of daily candles.
  const span = (Number(chartRequests[0].searchParams.get('to')) - Number(chartRequests[0].searchParams.get('from'))) / day;
  expect(span).toBeGreaterThan(150); expect(span).toBeLessThan(220);
  await expect(page.getByText(/A market chart block could not be read, so no chart is shown \(Unrecognized key/)).toBeVisible();
  await expect(page.getByRole('figure')).toHaveCount(1);
  await figure.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('intel-market-chart-synthetic.png') });
  await figure.getByRole('button',{name:'Close current chart'}).click();
  await expect(figure.locator('canvas')).toHaveCount(0);
});
