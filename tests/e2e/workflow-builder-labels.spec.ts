import { test, expect } from '@playwright/test';

// F-358 (7 Dec 2026): workflows and automations show plain words, never an internal node id, feature id, engine id or
// category. On one screen since 22 Dec 2026. No model runs: the API is refused, so this is also the screen without its server.
const INTERNAL = /ai-scene-model-worker|scene-node|data-changed|read_app_data|internal_http|sandbox_js|call_ai_model|find-news|save-memory|tell-me|\bJSON\b|\bmanifest\b|\bnode\b|\/ (core|reasoning|synthesis|graph|geo|feed|archive|analysis|automation)\b|->/i;

test('workflows and automations use plain words, also when nothing answers', async ({ page }, info) => {
  await page.route('**/api/**', (route) => route.fulfill({ status: 503, json: { error: 'Isolated workflow fixture' } }));
  await page.goto('/dashboard/tools');
  await page.getByRole('navigation', { name: 'Tactical Tools' }).getByRole('button', { name: 'Workflows and automations', exact: true }).click();
  const flows = page.locator('.flows');
  await expect(page.getByRole('heading', { name: 'What do you want to have at the end?' })).toBeVisible();
  expect(await flows.innerText()).not.toMatch(INTERNAL);
  await page.screenshot({ path: info.outputPath('synthetic-start-nothing-answers.png') });

  await flows.getByLabel('Say what you want').fill('every morning find news about harbor cranes and write me a report');
  await page.keyboard.press('Enter');
  await expect(flows.locator('.flow-steps ol > .flow-card')).toHaveCount(2);
  await flows.getByRole('button', { name: 'Other steps' }).click();
  expect(await flows.innerText()).not.toMatch(INTERNAL);
  await page.screenshot({ path: info.outputPath('synthetic-editor-nothing-answers.png') });

  // Every setting has a word: there is no field that wants an identity or code.
  for (const step of await flows.getByRole('button', { name: /^Step \d/ }).all()) {
    // At its corner: a press on a word opens the choices of that word.
    await step.click({ position: { x: 10, y: 10 } });
    const more = flows.getByRole('button', { name: 'More options' });
    if (await more.count()) await more.first().click();
    expect(await flows.innerText()).not.toMatch(INTERNAL);
  }
  await expect(flows.locator('textarea').filter({ hasText: '{' })).toHaveCount(0);
});
