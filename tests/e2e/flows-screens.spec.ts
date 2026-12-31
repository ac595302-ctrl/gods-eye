import { expect, test, type Page } from '@playwright/test';
import { clearFlows, flowFixture } from './helpers/flowFixture';

// Workflows and automations (22 Dec 2026) on a SYNTHETIC feed and a synthetic runner; the list of workflows is
// the fixture server's own store. The first five tests are the five tasks of a person who sees the app for the first time.
const open = async (page: Page, size: [number, number] = [1440, 900]) => {
  await page.setViewportSize({ width: size[0], height: size[1] });
  await clearFlows(page);
  await page.goto('/dashboard/tools');
  await page.getByRole('navigation', { name: 'Tactical Tools' }).getByRole('button', { name: 'Workflows and automations' }).click();
  await expect(page.locator('.flow-start h1')).toBeVisible();
  return page.locator('.flows');
};
const shot = async (page: Page, info: { outputPath(name: string): string }, name: string) => { await page.waitForTimeout(260); await page.screenshot({ path: info.outputPath(`synthetic-${name}.png`) }); };

test('a morning report from one sentence, switched on, in five presses', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'dark', watchlist: ['AAPL', 'MSFT', 'NVDA', 'TSLA'] });
  const flows = await open(page);
  await shot(page, info, '1-automation-start');
  await flows.getByLabel('Say what you want').fill('every morning a short report about Panama ports');
  await expect(flows.getByLabel('This is what it makes')).toContainText('Panama ports');
  await shot(page, info, '1-automation-said');
  await flows.getByRole('button', { name: 'Make it' }).click();
  await expect(flows.getByLabel('When it runs')).toBeVisible();
  await shot(page, info, '1-automation-draft');
  await flows.getByRole('button', { name: 'Switch it on' }).click();
  await expect(flows.getByRole('heading', { name: 'Should it ask you first?' })).toBeVisible();
  await shot(page, info, '1-automation-asks');
  await flows.getByRole('button', { name: /^Do it by itself each time/ }).click();
  await expect(flows.getByRole('switch', { name: 'Run by itself' })).toBeChecked();
  await expect(flows.getByLabel('When it runs')).toContainText(/The report (?:is|will be) ready without you\./);
  await expect(flows.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await shot(page, info, '1-automation-on');
  await flows.getByRole('button', { name: /^Step 1/ }).click();
  await expect(flows.locator('.flow-stories li').first()).toBeVisible();
  await shot(page, info, '1-automation-step');
  await page.getByRole('button', { name: 'All workflows' }).click();
  await expect(flows.getByRole('region', { name: 'Starts by itself' })).toContainText('Panama');
  await shot(page, info, '1-list');
  expect(errors).toEqual([]);
});

test('know at once when a story comes in, and keep those stories in time order', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'blue' });
  const flows = await open(page);
  await flows.getByRole('button', { name: 'When a story comes in' }).click();
  await shot(page, info, '2-start-story');
  await flows.getByRole('button', { name: /^Timeline/ }).click();
  await expect(flows.getByRole('heading', { name: 'What should the story be about?' })).toBeVisible();
  await shot(page, info, '2-one-question');
  await flows.locator('.flow-ask input').fill('Taiwan chips');
  await page.keyboard.press('Enter');
  await expect(flows.getByRole('heading', { name: /In the last 7 days this would have started/ })).toBeVisible();
  await shot(page, info, '2-story-starts');
  await flows.locator('.flow-add').getByRole('button', { name: /^Tell me/ }).hover();
  await expect(flows.locator('.flow-chip')).toBeVisible();
  await shot(page, info, '2-offered-step');
  await flows.locator('.flow-add').getByRole('button', { name: /^Tell me/ }).click();
  await flows.getByRole('button', { name: 'Switch it on' }).click();
  await expect(flows.getByRole('switch', { name: 'Run by itself' })).toBeChecked();
  expect(errors).toEqual([]);
});

test('too much old news: look at one day, and save to Memory too', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'dark' });
  const flows = await open(page);
  await shot(page, info, '3-start');
  await flows.getByLabel('Say what you want').fill('find news about Panama ports and write me a report');
  await page.keyboard.press('Enter');
  await expect(flows.locator('.flow-stories li').first()).toBeVisible();
  await shot(page, info, '3-editor');
  await flows.locator('.flow-card').first().getByRole('button', { name: /How recent|days|hours/i }).last().click();
  await expect(page.locator('.flow-pop:popover-open')).toBeVisible();
  await shot(page, info, '3-how-recent');
  await page.locator('.flow-pop:popover-open').getByRole('menuitemradio', { name: /24 hours/ }).click();
  await expect(flows.locator('.flow-card').first()).toContainText('24 hours');
  await flows.getByLabel('Say what else it should do').fill('also save it to Memory');
  await page.keyboard.press('Enter');
  await expect(flows.locator('.flow-steps ol > .flow-card')).toHaveCount(3);
  await shot(page, info, '3-memory-added');
  expect(errors).toEqual([]);
});

test('run it, watch it, open what it made', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'dark', wait: 700 });
  const flows = await open(page);
  await flows.getByLabel('Say what you want').fill('find news about Panama ports and write me a report');
  await page.keyboard.press('Enter');
  await flows.getByRole('button', { name: 'Run now' }).click();
  await expect(flows.getByRole('button', { name: 'Stop' })).toBeVisible();
  await shot(page, info, '4-running');
  await expect(flows.locator('.flow-stage').getByRole('button', { name: 'Open the report' })).toBeVisible();
  await shot(page, info, '4-ready');
  await expect(flows.getByRole('button', { name: 'Run again' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a run failed: see why, and finish it from that step', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'blue', failAt: 'report' });
  const flows = await open(page, [1024, 720]);
  await flows.getByLabel('Say what you want').fill('find news about Panama ports and write me a report');
  await page.keyboard.press('Enter');
  await expect(flows.locator('.flow-steps ol > .flow-card')).toHaveCount(2);
  await flows.getByRole('button', { name: 'Run now' }).click();
  await expect(flows.getByRole('button', { name: /^Try again/ })).toBeVisible();
  await shot(page, info, '5-failed-1024');
  await flows.getByRole('button', { name: /^Try again/ }).click();
  await expect(flows.locator('.flow-stage').getByRole('button', { name: 'Open the report' })).toBeVisible();
  await shot(page, info, '5-finished-1024');
  expect(errors).toEqual([]);
});

test('one column at 420 pixels: the result stands under its step', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'blue' });
  const flows = await open(page, [420, 860]);
  await shot(page, info, '6-start-420');
  await flows.getByLabel('Say what you want').fill('find news about Panama ports and write me a report');
  await page.keyboard.press('Enter');
  await expect(flows.locator('.flow-card[data-selected] .flow-stage')).toBeVisible();
  await shot(page, info, '6-editor-420');
  expect(errors).toEqual([]);
});

test('a sentence that is not clear stays in the field, with the nearest words to press', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'dark', watchlist: ['AAPL', 'MSFT', 'NVDA', 'TSLA'] });
  const flows = await open(page), say = flows.getByLabel('Say what you want'), make = flows.getByRole('button', { name: 'Make it' });
  await say.fill('every morning write me a report');
  await expect(flows.getByText('What should it be about?')).toBeVisible();
  await expect(make).toBeDisabled();
  await shot(page, info, '7-no-subject');
  await flows.locator('.flow-asks .ge-btn').first().click();
  await expect(say).toHaveValue(/^every morning write me a report about /);
  await expect(make).toBeEnabled();
  // Words that nothing uses do not get lost: Enter shows them first.
  await say.fill('check my watchlist and make a tabbel');
  await page.keyboard.press('Enter');
  await expect(flows.getByText('Not understood: “tabbel”.')).toBeVisible();
  await expect(flows.getByRole('button', { name: 'Make it anyway' })).toBeVisible();
  await shot(page, info, '7-not-understood');
  await flows.getByRole('button', { name: 'table', exact: true }).click();
  await expect(flows.getByLabel('This is what it makes')).toContainText('as a table (CSV)');
  await say.fill('check rheinmetall stock every morning and tell me');
  await flows.getByRole('button', { name: 'Rheinmetall (RHM.DE)' }).click();
  await expect(flows.getByLabel('This is what it makes')).toContainText('RHM.DE');
  await expect(flows.getByText('Not understood')).toHaveCount(0);
  await shot(page, info, '7-company');
  await expect(make).toHaveText('Make it');
  await make.click();
  await expect(flows.locator('.flow-steps ol > .flow-card').first()).toContainText('RHM.DE');
  await expect(flows.locator('.flow-unused')).toHaveCount(0);
  // Back on the first screen the field is empty.
  await page.getByRole('button', { name: 'All workflows' }).click();
  await expect(say).toHaveValue('');
  expect(errors).toEqual([]);
});

test('the stock field takes companies by their name, and only companies', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'blue', watchlist: ['AAPL', 'MSFT', 'NVDA', 'TSLA'] });
  const flows = await open(page);
  await flows.getByRole('button', { name: /^Table of stocks/ }).click();
  await flows.locator('.flow-card .flow-word').first().click();
  const field = page.getByRole('dialog').getByRole('textbox');
  await field.fill('rhein');
  await expect(page.getByRole('menuitemradio', { name: /Rheinmetall/ })).toBeVisible();
  await shot(page, info, '8-stock-search');
  await page.keyboard.press('Enter');
  await field.pressSequentially('tesla,');
  await expect(page.getByRole('list', { name: 'Chosen stocks' }).getByRole('listitem')).toHaveCount(2);
  await field.fill('zzqx');
  await page.keyboard.press('Enter');
  await expect(page.getByText('No stock has the name “zzqx”.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Chosen stocks' }).getByRole('listitem')).toHaveCount(2);
  await shot(page, info, '8-stock-chips');
  expect(errors).toEqual([]);
});

test('a step that was just added is the one on the right, also with the pointer at rest', async ({ page }, info) => {
  const { errors } = await flowFixture(page, { look: 'dark' });
  const flows = await open(page);
  await flows.getByLabel('Say what you want').fill('find news about Panama ports and write me a report');
  await page.keyboard.press('Enter');
  const name = await flows.getByLabel('Name', { exact: true }).inputValue();
  await flows.locator('.flow-add').getByRole('button', { name: /^Save to Memory/ }).click();
  await page.waitForTimeout(500);
  await expect(flows.locator('.flow-chip')).toHaveCount(0);
  await expect(flows.locator('.flow-card[data-selected]')).toContainText('Memory');
  await expect(flows.getByLabel('Name', { exact: true })).toHaveValue(name);
  await shot(page, info, '9-added-step');
  expect(errors).toEqual([]);
});
