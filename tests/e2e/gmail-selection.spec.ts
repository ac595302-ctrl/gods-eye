import { expect, test } from '@playwright/test';

test('a reviewed Gmail source stays private across a second window changing accounts', async ({ page, context }, info) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto('/tests/e2e/fixtures/external-research.html');
  const select = async () => {
    await page.getByRole('button', { name: 'Load inbox', exact: true }).click();
    await page.getByRole('button', { name: /Fixture research source email/ }).first().click();
    await page.getByRole('button', { name: 'Discuss this email' }).click();
  };
  await select();
  const chip = page.getByLabel('Selected Gmail source');
  await expect(chip).toContainText('Gmail · Fixture research source email');
  await expect(chip).not.toContainText('Fixture source body');
  expect(await page.evaluate(() => window.externalResearchRequests.length)).toBe(0);
  const question = page.getByRole('textbox', { name: 'Research question' });
  await question.fill('Which date is discussed?');
  expect((await chip.boundingBox())!.width).toBeGreaterThan(215);
  await page.locator('.external-research-dock').evaluate(async el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  await page.screenshot({ path: info.outputPath('mail-source.png') });
  const other = await context.newPage();
  await other.goto('/tests/e2e/fixtures/external-research.html');
  await page.evaluate(() => window.dispatchEvent(new Event('change-test-account')));
  await other.evaluate(() => {
    const signal = new BroadcastChannel('ge-connector-changed-v1');
    signal.postMessage('gmail');
    signal.close();
  });
  await expect(chip).toHaveCount(0);
  await expect(page.getByText('Fixture source body opened only after the citation click.', { exact:true })).toHaveCount(0);
  await expect(question).toHaveValue('Which date is discussed?');
  await other.close();
  await page.bringToFront();
  await select();
  await expect(chip).toBeVisible();
  await page.getByRole('button',{name:'Research settings',exact:true}).click();
  await page.getByRole('button',{name:'Sources',exact:true}).click();
  await page.getByRole('checkbox',{name:/Send prompts to your signed-in engine/}).check();
  await page.getByRole('button',{name:'Close research settings'}).click();
  await page.getByRole('button', { name:'Run research' }).click();
  await expect.poll(() => page.evaluate(() => window.externalResearchRequests.length)).toBe(1);
  const sent = await page.evaluate(() => window.externalResearchRequests[0]);
  expect(sent.scope.providers).toEqual([]);
  expect(sent.gmailSelection).toEqual({mailboxKey:'b'.repeat(64),revision:'c'.repeat(64),messageId:'research-mail-1',threadId:'research-thread-1'});
  expect(JSON.stringify(sent)).not.toContain('Fixture source body');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('research-mail-1');
  await expect(chip).toHaveCount(0);
});
