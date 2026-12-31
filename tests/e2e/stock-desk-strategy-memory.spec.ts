import {strategyFixture} from '../strategySessionsFixture';
import { expect, test } from '@playwright/test';

// Strategy Lab runs in Unified Memory (gap 7, 18 Dec 2026). SYNTHETIC daily bars: the market APIs are mocked, Unified
// Memory is the fixture server's own and no model runs. A saved run comes back from Memory, with its thesis, after this
// device's list of runs is cleared.
test('a saved Strategy Lab run reads back from Unified Memory with its thesis after the device list is cleared', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    // Source modules can sit in a folder named api; only server routes are answered here, and Memory is the server's.
    if (!url.pathname.startsWith('/api/') || url.pathname.startsWith('/api/world-memory/')) return route.fallback();
    if (/\/api\/(research|codex|intel-search|ask)|\/feed\/run$/.test(url.pathname)) throw Error('The Lab must not run a model: ' + url.pathname);
    if (url.pathname === '/api/chart') {
      return route.fulfill({json:strategyFixture(url)});
    }
    return route.fulfill({ json: { items: [], articles: [], sources: [], engines: [], providers: [], keys: [], conversations: [] } });
  });
  const thesis = 'Synthetic drift persists through the window';
  const openLab = async () => {
    await page.goto('/dashboard/alco?view=strategies');
    await page.getByRole('navigation', { name: 'Strategies views' }).getByRole('button', { name: 'Build & test' }).click();
    await expect(page.getByRole('heading', { name: 'Strategy Lab' })).toBeVisible();
  };
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openLab();
  await page.getByRole('textbox', { name: 'Strategy assets', exact: true }).fill('SPY');
  await page.getByRole('textbox', { name: 'Market thesis' }).fill(thesis);
  await page.getByRole('button', { name: 'Run simulation', exact: true }).click();
  await expect(page.locator('.stock-lab-result')).toBeVisible({ timeout: 20000 });
  const before = await page.locator('.stock-run-metrics').innerText();

  // Saving sends the complete run, and Memory commits it.
  const details=page.locator('.stock-lab-result details').filter({hasText:'Price history'});
  await details.locator('summary').click();
  await expect(details).toContainText('SPY ETF');
  const receipt=await details.locator('p').innerText();
  const committed = page.waitForResponse((response) => response.url().includes('/api/world-memory/ingest-v2') && (response.request().postData() || '').includes('Strategy experiment: SPY'), { timeout: 20000 });
  await page.getByRole('button', { name: 'Save run', exact: true }).click();
  const response = await committed;
  expect(response.ok()).toBe(true);
  const sent = response.request().postData() || '';
  for (const part of ['gods-eye.strategy-experiment/v2', thesis, 'trades', 'inputHash','providerSymbol','providerInterval','exchangeTimezone','retrievedAt']) expect(sent).toContain(part);

  // This device forgets its runs; the Lab finds the run in Memory and opens it with its thesis.
  await page.evaluate(() => localStorage.removeItem('stock_strategy_lab_runs_v1'));
  await openLab();
  await expect(page.getByRole('textbox', { name: 'Market thesis' })).toHaveValue('');
  await page.getByRole('button', { name: 'Saved (1)', exact: true }).click();
  const saved = page.locator('.stock-run-archive article');
  await expect(saved).toHaveCount(1);
  await expect(saved).toContainText('SPY');
  await saved.locator('button').first().click();
  await expect(page.getByRole('textbox', { name: 'Market thesis' })).toHaveValue(thesis);
  await expect.poll(() => page.locator('.stock-run-metrics').innerText(), { message: 'the same measured result' }).toBe(before);

  await expect(details.locator('p')).toHaveText(receipt);
  // Opening an existing run while a refresh is pending owns both the result and its receipt.
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  await page.route(/\/api\/chart\?/,async route=>{
    await gate;
    await route.fulfill({json:{s:'no_data'}}).catch(()=>{});
  });
  const pending=page.waitForRequest(/\/api\/chart\?/);
  await page.getByRole('button',{name:'Run simulation',exact:true}).click();
  await pending;
  await page.getByRole('button',{name:'Saved (1)',exact:true}).click();
  await saved.locator('button').first().click();
  release();
  await expect(details.locator('p')).toHaveText(receipt);
  await expect(page.getByRole('button',{name:'Run simulation',exact:true})).toBeEnabled();
  // Unified Files draws the saved run from its record: thesis, the equity chart and the measured result, never the
  // Analytics receipt's "cannot be opened" note (18 Dec 2026).
  await page.goto('/dashboard/files');
  const library = page.getByTestId('canonical-library');
  await page.getByLabel('Search your library').fill('Strategy experiment: SPY');
  await library.getByRole('button', { name: /Strategy experiment: SPY/ }).first().click({ timeout: 25000 });
  const record = library.getByRole('region', { name: 'Saved strategy experiment' });
  await expect(record).toContainText(receipt,{timeout:25000});
  await expect(record).toContainText(thesis, { timeout: 20000 });
  await expect(record.getByRole('img', { name: 'Strategy equity compared with buy and hold' })).toBeVisible();
  await expect(record).toContainText('for equal-weight buy and hold');
  await expect(record).toContainText('SPY');
  await expect(library.getByText(/cannot be opened by this build/)).toHaveCount(0);
  expect(errors).toEqual([]);
});
