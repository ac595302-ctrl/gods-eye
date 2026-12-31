import { expect, test } from '@playwright/test';
import {chooseEffort,expectEffort} from './helpers/effort';

const fixture = '/tests/e2e/fixtures/external-research.html';

test('reviewed plugins and native planning questions work in the sidebar', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(`${fixture}?disconnected`);
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await page.getByRole('button', { name: 'Add files and harness features' }).click();
  await page.getByRole('button', { name: /^Plugins/ }).click();
  await expect(page.getByRole('region', { name: 'Plugins', exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: /synthetic_write/ }).check();
  await page.screenshot({ path: info.outputPath('plugin-tool-selection.png') });
  await page.getByRole('button', { name: 'Close plugins' }).click();
  const retainPlugin=page.getByRole('checkbox',{name:/Keep approved plugin results and analysis privately/});
  await expect(retainPlugin).not.toBeChecked();
  await retainPlugin.check();
  const input = page.getByRole('textbox', { name: 'Research question' });
  await input.fill('Review a synthetic plugin action'); await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.getByRole('region', { name: 'Review plugin action' })).toContainText('Full synthetic content for review');
  await page.screenshot({ path: info.outputPath('plugin-exact-approval.png') });
  await page.getByRole('button', { name: 'Deny', exact: true }).click();
  await expect(page.getByText('Synthetic action denied. Nothing executed.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.externalResearchRequests[0].pluginToolIds)).toEqual(['fixture-tool']);
  expect(await page.evaluate(() => window.externalResearchRequests[0].retainPrivateTurn)).toBe(true);
  await expect(retainPlugin).not.toBeChecked();
  await page.getByRole('button', { name: 'Add files and harness features' }).click();
  await page.getByRole('button', { name: /Plan mode/ }).click();
  await input.fill('Plan a synthetic task'); await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.getByText('Codex needs your input', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Brief', exact: true }).click();
  await page.screenshot({ path: info.outputPath('native-planning-question.png') });
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('Synthetic plan: Brief.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.externalResearchRequests[1].mode)).toBe('plan');
});

test('files drop into attachment chips without replacing draft and features reflect the harness', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(`${fixture}?disconnected`);
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await page.getByRole('button', { name: 'Expand research chat', exact: true }).click();
  const question = page.getByRole('textbox', { name: 'Research question' });
  await question.fill('My question stays here.');
  const files = await page.evaluateHandle(() => { const transfer = new DataTransfer(); transfer.items.add(new File(['Synthetic evidence'], 'research.md', { type: 'text/plain' })); return transfer; });
  await page.locator('.research-composer-box').dispatchEvent('drop', { dataTransfer: files });
  await expect(page.getByLabel('Attached files', { exact: true })).toContainText('research.md');
  await expect(question).toHaveValue('My question stays here.');
  const retain=page.getByRole('checkbox',{name:/Keep this analysis privately in Memory/});
  await expect(retain).not.toBeChecked();
  await retain.check();
  await page.screenshot({path:info.outputPath('attachment-retention-opt-in.png')});

  await page.getByRole('button', { name: 'Add files and harness features' }).click();
  await expect(page.getByRole('button', { name: 'Several agents' })).toBeVisible();
  await page.getByRole('button', { name: 'Discover account extensions' }).click();
  await expect(page.getByText('Synthetic plugin', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('harness-add-menu.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.getByText('Chat works without a mailbox or social connection.', { exact: false })).toBeVisible();
  expect(await page.evaluate(() => window.externalResearchRequests[0]?.retainAttachmentAnalysis)).toBe(true);
  expect(await page.evaluate(() => window.externalResearchRequests[0]?.attachmentIds)).toEqual(['69e0b6bf-e69f-40cb-a6ce-437c8b8eb8ba']);
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  await expect(question).toHaveValue('');
  await expect(page.locator('.research-turn')).toHaveCount(0);
  await expect(page.getByLabel('Attached files')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Model and reasoning picker' }).click();
  await expect(page.getByRole('group', { name: 'Reasoning level' })).toBeVisible();
  expect(await page.locator('body').evaluate(element => element.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: info.outputPath('reasoning-main-mobile.png') });
});

test('composer pickers stay compact and keyboard-accessible in dock and expanded chat', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(fixture);
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await expect.poll(async () => (await page.locator('.external-research-dock').boundingBox())?.width).toBeGreaterThanOrEqual(280);
  const compactHeader = page.locator('.research-panel-header');
  await expect.poll(async () => (await compactHeader.boundingBox())?.height).toBeLessThan(60);
  expect(await compactHeader.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  // The start is questions a person can use, not a line about the panel.
  await expect(page.getByRole('list', { name: 'Questions to start with' }).getByRole('button').first()).toBeVisible();
  const composer = page.locator('.research-composer-box');
  for (const [trigger, kind] of [['Model and reasoning picker', 'engine'], ['Sources picker', 'sources']] as const) {
    await page.getByRole('button', { name: trigger, exact: true }).click();
    const picker=kind==='engine'?page.getByRole('dialog',{name:'Model and reasoning picker'}):page.locator('.research-quick-picker[data-kind=sources]');
    await expect(picker).toBeVisible();
    if(kind==='engine')await expect(picker.getByRole('group',{name:'Reasoning level'})).toBeVisible();
    const bounds = await picker.boundingBox();
    const box = await composer.boundingBox();
    expect(bounds!.width).toBeLessThanOrEqual(354);
    expect(bounds!.x).toBeGreaterThanOrEqual(kind==='engine'?12:box!.x-1);
    expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(kind==='engine'?page.viewportSize()!.width-12:box!.x+box!.width+1);
    // Owner, 16 Dec 2026 ("pops up in the most random spots"): the popup opens from its own chip, not above the whole
    // composer. Its lower edge stays on the chip and it stays inside the window.
    const chip = await page.getByRole('button', { name: trigger, exact: true }).boundingBox();
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(chip!.y + 1);
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    if (kind === 'engine') {
      expect(bounds!.width).toBeLessThanOrEqual(252);
      // The owner's 10 Nov rail design (reasoning above model, dotted rail) measures about 133 px; 128 was set for the older effort buttons.
      expect(bounds!.height).toBeLessThanOrEqual(140);
      // Nothing inside the popup may be cut off in the narrow dock (reset, close and the rail thumb).
      expect(await page.locator('.research-model-control').evaluate(element => { const frame = element.closest('[role=dialog],.research-quick-picker')!.getBoundingClientRect(); return [...element.querySelectorAll('button,input')].every(child => { const box = child.getBoundingClientRect(); return box.left >= frame.left - 1 && box.right <= frame.right + 1; }); })).toBe(true);
      await expect(picker).not.toContainText('supported levels');
      await expect(page.getByRole('group', { name: 'Reasoning level' })).toBeVisible();
      await expect(page.getByRole('group', { name: 'Available models' })).toHaveCount(0);
      await page.screenshot({ path: info.outputPath('reasoning-main-dock.png') });
      await page.getByRole('button', { name: 'Choose model', exact: true }).click();
      await expect(page.getByRole('group', { name: 'Available models' })).toBeVisible();
      expect((await picker.boundingBox())!.height).toBeLessThanOrEqual(340);
      await page.screenshot({ path: info.outputPath('model-secondary-dock.png') });
      await page.locator('.research-quick-option').first().click();
      await expect(page.getByRole('group', { name: 'Reasoning level' })).toBeVisible();
    }
    if (kind === 'sources') await page.screenshot({ path: info.outputPath('compact-sources-dock.png') });
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await expect(page.getByRole('button', { name: trigger, exact: true })).toBeFocused();
  }
  await page.getByRole('button', { name: 'Expand research chat', exact: true }).click();
  await page.getByRole('button', { name: 'Model and reasoning picker', exact: true }).click();
  const picker=page.getByRole('dialog',{name:'Model and reasoning picker'});await expect(picker.getByRole('group',{name:'Reasoning level'})).toBeVisible();
  expect((await picker.boundingBox())!.width).toBeLessThanOrEqual(252);
  expect((await picker.boundingBox())!.height).toBeLessThanOrEqual(140);
  await page.screenshot({ path: info.outputPath('compact-model-expanded.png') });
});

test('native activity, workspace instructions and reversible agent view changes', async ({ page }, info) => {
  let preferences = { text: '', enabled: false };
  await page.route('**/api/connectors/research/preferences/default', async route => {
    if (route.request().method() === 'PUT') preferences = route.request().postDataJSON();
    await route.fulfill({ json: preferences });
  });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(`${fixture}?disconnected`);
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await page.getByRole('button', { name: 'Research settings', exact: true }).click();
  await page.getByRole('button', { name: 'System prompt', exact: true }).click();
  await page.getByLabel('Your instructions', { exact: true }).fill('Lead with evidence; distinguish inference.');
  await page.getByLabel('Use custom instructions', { exact: true }).check();
  await page.getByRole('dialog', { name: 'System prompt', exact: true }).getByRole('button', { name: 'Save', exact: true }).click();
  expect(preferences.enabled).toBe(true);
  await page.getByRole('button',{name:'Research settings',exact:true}).click();await page.getByRole('button',{name:'Sources',exact:true}).click();await page.getByRole('checkbox',{name:/Send prompts to your signed-in engine/}).check();await page.getByRole('button',{name:'Close research settings'}).click();
  await page.getByRole('textbox', { name: 'Research question' }).fill('Synthetic native agents and settings');
  await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.getByText('The synthetic native child completed its comparison.', { exact: true })).toBeVisible();
  await expect(page.locator('.agent-activity')).toBeVisible();
  await page.locator('.agent-activity summary').click();
  await expect(page.getByText('Synthetic child result verified.', { exact: true })).toBeVisible();
  await expect(page.locator('.external-apps-provider-column')).toBeHidden();
  await page.screenshot({ path: info.outputPath('native-agents-and-controls.png') });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.external-apps-provider-column')).toBeVisible();
});

test('tasks and schedules fit the dock, require consent and dismiss without creating work', async ({ page }, info) => {
  let writes = 0;
  await page.route('**/api/connectors/research/automations', route => {
    if (route.request().method() !== 'GET') writes++;
    return route.fulfill({ json: { tasks: [] } });
  });
  await page.route('**/api/connectors/research/conversations', route => route.fulfill({ json: {
    projects: [], conversations: [{ id: '11111111-1111-4111-8111-111111111111', projectId: '22222222-2222-4222-8222-222222222222', title: 'Synthetic saved chat', summary: '', updatedAt: '2026-09-28T00:00:00Z', turns: [] }],
  } }));
  await page.route('**/api/connectors/research/engines**', route => route.fulfill({ json: {
    engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture-model', name: 'Fixture model', efforts: ['low'], defaultEffort: 'low' }] }],
    scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } },
  } }));
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(`${fixture}?disconnected`);
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  // Tasks stand with the saved chats, their only place.
  await page.getByRole('button', { name: 'Saved chats and projects' }).click();
  const trigger = page.getByRole('button', { name: 'Tasks and schedules', exact: true });
  await trigger.click();
  const drawer = page.getByRole('region', { name: 'Research automations' });
  await expect(drawer).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Saved chat group' })).toHaveValue('11111111-1111-4111-8111-111111111111');
  await expect(page.getByRole('button', { name: 'Run questions' })).toBeDisabled();
  const bounds = await drawer.boundingBox();
  const dock = await page.locator('.external-research-dock').boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(dock!.x);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(dock!.x + dock!.width + 1);
  await page.getByRole('tab', { name: 'Schedules', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save schedule' })).toBeDisabled();
  await page.screenshot({ path: info.outputPath('external-native-tasks.png') });
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(writes).toBe(0);
});

test('Disconnected apps expose real setup controls and source-free chat is not blocked', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(`${fixture}?disconnected`);
  await expect(page.getByRole('heading', { name: 'Connect your Gmail', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect Gmail', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Connections', exact: true })).toBeVisible();
  // Every app that can be connected has its own button to its steps (the page of 20 Dec 2026).
  for (const name of ['Connect Gmail', 'Connect Discord', 'Connect Telegram', 'Connect Slack']) await expect(page.getByRole('region', { name: 'Connections', exact: true }).getByRole('button', { name, exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('external-connections.png') });
  // A pressed button once jumped away from the pointer here, so "All apps" and the cross lost their click (20 Dec 2026).
  const appList = page.getByRole('region', { name: 'Connections', exact: true });
  await appList.getByRole('button', { name: 'Connect Discord', exact: true }).click();
  const steps = page.getByRole('region', { name: 'Connect Discord', exact: true });
  await expect(steps).toBeVisible(); await steps.getByRole('button', { name: 'All apps', exact: true }).click({ delay: 120 });
  await expect(appList).toBeVisible();
  await page.getByRole('button', { name: 'Close Connections', exact: true }).click({ delay: 120 });
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await page.getByRole('button',{name:'Research settings',exact:true}).click();await page.getByRole('button',{name:'Sources',exact:true}).click();await page.getByRole('checkbox',{name:/Send prompts to your signed-in engine/}).check();await page.getByRole('button',{name:'Close research settings'}).click();
  await page.getByRole('textbox', { name: 'Research question' }).fill('Hello.');
  await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.getByText('Chat works without a mailbox or social connection.', { exact: false })).toBeVisible();
  expect(await page.evaluate(() => window.externalResearchRequests[0]?.scope.providers)).toEqual([]);
  expect(await page.evaluate(() => window.externalResearchFixtureCalls.length)).toBe(0);
  await page.getByRole('button', { name: 'Expand research chat', exact: true }).click();
  await expect(page.locator('.external-apps-provider-column')).toBeHidden();
  await page.getByRole('button', { name: 'Dock research sidebar', exact: true }).click();
  await expect(page.locator('.external-apps-provider-column')).toBeVisible();
  await expect(page.locator('.external-research-dock')).toHaveCSS('flex-basis', 'clamp(280px, 24%, 300px)');
  await page.waitForTimeout(400); // Capture the settled dock, not its expansion animation.
  const dock = page.locator('.external-research-dock');
  const beforeWidth = (await dock.boundingBox())!.width;
  const handle = page.getByRole('separator', { name: 'Resize research sidebar' });
  await handle.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await dock.boundingBox())!.width).toBeGreaterThan(beforeWidth + 20);
  const grip = (await handle.boundingBox())!;
  await page.mouse.move(grip.x + 6, grip.y + 80);
  await page.mouse.down();
  await page.mouse.move(grip.x - 120, grip.y + 80, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await dock.boundingBox())!.width).toBeGreaterThan(beforeWidth + 120);
  expect(Number(await page.evaluate(() => localStorage.getItem('godseye.research.sidebar-width')))).toBeGreaterThan(.24);
  expect(await page.locator('.external-provider-tabs').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('external-chat-no-sources.png') });
});

test('Research desktop-to-mobile flow keeps provider readers intact and opens citations explicitly', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(fixture);
  await expect(page.getByRole('button', { name: 'Compose', exact: true })).toBeVisible();

  // Keep an actual draft open while a citation is selected: it must not retarget or replace the composer.
  await page.getByRole('button', { name: 'Compose', exact: true }).click();
  await page.locator('[aria-label="Gmail composer"] input').nth(3).fill('Pending fixture draft');
  await page.locator('[aria-label="Gmail composer"] textarea').fill('Do not replace this draft with a cited message.');
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await expect(page.locator('.external-apps-provider-column')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Research settings', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Model and reasoning picker', exact: true }).click();
  await expectEffort(page,'high');
  await page.getByRole('button', { name: 'Choose model', exact: true }).click();
  await expect(page.getByText('Signed in · Manage connection')).toBeVisible();
  await page.getByRole('button', { name: 'Close picker', exact: true }).click();
  await page.getByRole('button', { name: 'Sources picker', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Choose sources' })).toBeVisible();

  await page.getByRole('checkbox', { name: 'Use Gmail source' }).check();
  await expect(page.getByRole('combobox', { name: 'Approved Gmail label' })).toHaveValue('');
  await page.getByRole('combobox', { name: 'Approved Gmail label' }).selectOption('Label_team');
  await page.getByRole('button', { name: 'Close picker', exact: true }).click();
  await page.getByRole('button',{name:'Research settings',exact:true}).click();await page.getByRole('button',{name:'Sources',exact:true}).click();await page.getByRole('checkbox',{name:/Send prompts to your signed-in engine/}).check();await page.getByRole('button',{name:'Close research settings'}).click();
  await page.getByRole('textbox', { name: 'Research question' }).fill('Compare the selected email and X post.');
  await page.getByRole('button', { name: 'Run research' }).click();
  await expect(page.locator('.research-outcome-completed')).toHaveText('Completed');
  const run=page.getByTestId('research-run-card').last();
  await expect(run.getByText('Approved source lookup',{exact:true})).toBeHidden();
  await run.getByRole('button',{name:'All steps and sources'}).click();
  await expect(run.getByTestId('research-run-details').getByText('Approved source lookup',{exact:true})).toBeVisible();
  await run.getByRole('button',{name:'Hide details'}).click();
  await expect(page.getByRole('button', { name: 'Open source 1: Fixture X citation', exact: true })).toBeVisible();
  await expect(page.locator('.research-code-block')).toBeVisible();
  expect(await page.locator('iframe[title="Isolated artifact execution boundary"]').count()).toBe(0);
  await page.getByRole('button', { name: 'Run JavaScript', exact: true }).click();
  await expect(page.locator('iframe[title="SVG generated artifact preview"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download artifact', exact: true })).toBeVisible();
  await expect(page.locator('iframe[title="Isolated artifact execution boundary"]')).toHaveCount(0);
  const request = await page.evaluate(() => (window as Window & { externalResearchRequests: Array<{ scope: { providers: string[]; gmailLabel?: string; allowExternalProcessing: boolean }; model: string; effort?: string }> }).externalResearchRequests[0]);
  expect(request?.scope.providers).toEqual(['gmail', 'x']);
  expect(request?.scope.gmailLabel).toBe('Label_team');
  expect(request?.scope.allowExternalProcessing).toBe(true);
  expect(request?.model).toBe('fixture-model');
  expect(request?.effort).toBe('high');
  await page.locator('.research-panel-scroll').evaluate((element) => { element.scrollTop = 0; });
  await page.screenshot({ path: testInfo.outputPath('external-research-desktop.png'), fullPage: false });
  await page.getByRole('button', { name: 'Research settings', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('external-research-settings.png'), fullPage: false });
  await page.getByRole('button', { name: 'Close research settings', exact: true }).click();

  await page.getByRole('button', { name: 'Open source 1: Fixture X citation', exact: true }).click();
  await expect(page.getByText('Fixture X source post.')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as Window & { externalResearchFixtureCalls: Array<{ operation: string }> }).externalResearchFixtureCalls.some((call) => call.operation === 'x.post'))).toBe(true);
  expect(await page.evaluate(() => (window as Window & { externalResearchFixtureCalls: Array<{ operation: string }> }).externalResearchFixtureCalls.some((call) => call.operation === 'x.timeline'))).toBe(false);

  await page.getByRole('tab', { name: /Gmail/ }).click();
  await expect(page.getByLabel('Gmail composer')).toBeVisible();
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await page.getByRole('button', { name: 'Open source 2: Fixture Gmail citation', exact: true }).click();
  await expect(page.getByText('Close the Gmail composer before opening a research citation.', { exact: false })).toBeVisible();
  await expect(page.locator('[aria-label="Gmail composer"] input').nth(3)).toHaveValue('Pending fixture draft');
  await expect(page.locator('[aria-label="Gmail composer"] textarea')).toHaveValue('Do not replace this draft with a cited message.');
  const beforeOpen = await page.evaluate(() => (window as Window & { externalResearchFixtureCalls: Array<{ operation: string }> }).externalResearchFixtureCalls.filter((call) => call.operation === 'gmail.message.get').length);
  expect(beforeOpen).toBe(0);

  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await page.getByRole('button', { name: 'Open source 2: Fixture Gmail citation', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Fixture research source email', exact: true })).toBeVisible();
  await expect(page.getByText('Fixture source body opened only after the citation click.')).toBeVisible();
  const messageRead = await page.evaluate(() => (window as Window & { externalResearchFixtureCalls: Array<{ operation: string; input: Record<string, unknown> }> }).externalResearchFixtureCalls.find((call) => call.operation === 'gmail.message.get'));
  expect(messageRead?.input.messageId).toBe('research-mail-1');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await expect(page.locator('.external-apps-provider-column')).toBeHidden();
  await expect(page.locator('#external-apps-research')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to apps', exact: true })).toBeVisible();
  expect(await page.locator('.external-apps').evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  expect(await page.locator('body').evaluate((element) => element.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('external-research-mobile.png'), fullPage: false });
  await page.getByRole('button', { name: 'Research settings', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Research settings', exact: true })).toBeVisible();
  await expect(page.locator('.research-chat-canvas')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('external-research-mobile-settings.png'), fullPage: false });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('complementary', { name: 'Research settings', exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Research settings', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Back to apps', exact: true }).click();
  await expect(page.locator('.external-apps-provider-column')).toBeVisible();
});
