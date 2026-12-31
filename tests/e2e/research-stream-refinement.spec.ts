import { expect, test } from '@playwright/test';

const engines = { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'], defaultEffort: 'low' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } };
const project = { id: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', name: 'Fixture', workspace: 'Global Feed' };
const chat = { id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: project.id, title: 'Fixture', summary: '', turns: [], updatedAt: '2026-09-30T12:00:00Z' };
const citation = (id: string, title: string) => ({ type: 'citation', citation: { id, title, provider: 'news', remoteId: id, url: `https://example.test/${id}`, author: 'Synthetic Desk' } });

for (const surface of ['feed', 'map', 'neural', 'external']) test(`${surface}: composer has no cyan rectangle, keyboard buttons retain focus`, async ({ page }, info) => {
  await page.route('**/api/**', route => route.fulfill({ json: { ...engines, projects: [], conversations: [], text: '', enabled: false } }));
  if (surface === 'external') {
    await page.goto('/tests/e2e/fixtures/external-research.html?disconnected');
    await page.getByRole('button', { name: 'Research', exact: true }).click();
  } else {
    await page.goto(`/tests/e2e/fixtures/feed-research.html${surface === 'feed' ? '' : `?${surface}`}`);
    if (surface !== 'neural') await page.getByRole('button', { name: surface === 'feed' ? 'Toggle Ask Feed' : 'Ask Map', exact: true }).click();
  }
  const question = page.getByRole('textbox', { name: 'Research question' });
  await question.focus(); await question.fill('Focused composer');
  expect(await question.evaluate(element => ({ outline: getComputedStyle(element).outlineStyle, shadow: getComputedStyle(element).boxShadow }))).toEqual({ outline: 'none', shadow: 'none' });
  const button = page.getByRole('button', { name: 'Model and reasoning picker' });
  await button.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
  await expect(button).toBeFocused();
  expect(await button.evaluate(element => getComputedStyle(element).outlineStyle)).toBe('solid');
  await question.focus(); await page.screenshot({ path: info.outputPath(`${surface}-neutral-composer.png`) });
});

test('long feed answer completes and only cited evidence is expanded; failed candidates remain inspectable', async ({ page }) => {
  let failed = false;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/feed/run')) {
      const answer = 'The synthetic subject is covered by this relevant report [C1].';
      const events = [citation('C1', 'Relevant report'), citation('C2', 'Unrelated candidate'),
        ...Array.from({ length: 1000 }, () => ({ type: 'delta', text: 'synthetic fragment ' })),
        { type: 'completed', runId: 'fixture', state: failed ? 'failed' : 'completed', answer: failed ? '' : answer, ...(failed ? { error: 'Synthetic engine failure' } : {}) }];
      return route.fulfill({ contentType: 'application/x-ndjson', body: events.map(event => JSON.stringify(event)).join('\n') + '\n' });
    }
    if (path.endsWith('/conversations')) return route.fulfill({ json: route.request().method() === 'GET' ? { projects: [project], conversations: [] } : chat });
    if (path.includes('/conversations/')) return route.fulfill({ json: chat });
    return route.fulfill({ json: { ...engines, text: '', enabled: false } });
  });
  await page.goto('/tests/e2e/fixtures/feed-research.html');
  await page.getByRole('button', { name: 'Toggle Ask Feed' }).click();
  const input = page.getByRole('textbox', { name: 'Research question' });
  await input.fill('Explain the synthetic subject'); await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.locator('.research-outcome-completed')).toHaveText('Completed');
  // Sources sit behind one header under the answer, closed until opened (owner, 6 Dec 2026).
  await page.locator('.research-sources-section > button').last().click();
  await expect(page.locator('.research-citations').getByRole('button', { name: /Relevant report/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Unrelated candidate/ })).toBeHidden();
  // Uncited candidates are kept, inside the run card's details (one place for steps and sources).
  await page.getByRole('button', { name: 'All steps and sources' }).last().click();
  await expect(page.getByTestId('research-run-details').last().getByRole('button', { name: /Unrelated candidate/ })).toBeVisible();
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  failed = true; await input.fill('Synthetic failure'); await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.getByRole('alert')).toContainText('Synthetic engine failure');
  await expect(page.getByRole('button', { name: /Unrelated candidate/ })).toBeHidden();
  await page.getByRole('button', { name: 'All steps and sources' }).last().click();
  await expect(page.getByTestId('research-run-details').last().getByRole('button', { name: /Unrelated candidate/ })).toBeVisible();
});
