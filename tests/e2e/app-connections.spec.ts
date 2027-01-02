import { expect, test, type Page } from '@playwright/test';
import { overviewAnswers } from './overviewAnswers';

/** SYNTHETIC accounts (22 Dec 2026). Each connection says what it does, what is wrong and what repairs it: a refused key,
 * a service that does not answer, a server that does not answer, the way back, and leaving. No account is reached. */
type State = { app: string; connected: boolean; status: string; account?: string; problem?: string; trying?: boolean; inviteUrl?: string };
const DOWN = 'Discord does not answer. New messages appear when it does.', REFUSED = 'Slack does not accept the keys any more. Connect it again.';
const provider = (path: string, more: object = {}) => ({ connected: false, ready: true, clientConfigured: true, secretConfigured: true, refreshAvailable: true, needsReauth: false, readEnabled: false, startUrl: `/auth/${path}/start?origin=x`, issues: [], ...more });

async function services(page: Page, first: State[]) {
  await overviewAnswers(page);
  let states = first; const sent: Array<{ path: string; body: any }> = [], server = { answers: true, accepts: (_body: any): string | null => null };
  await page.route('**/api/hub/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/hub/', ''), body = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
    if (body) sent.push({ path, body });
    if (body && !server.answers) return route.abort('connectionrefused');
    if (path === 'agents') return route.fulfill({ json: { apps: [], activity: [] } });
    if (path === 'connect') {
      const problem = server.accepts(body);
      if (problem) return route.fulfill({ status: 400, json: { error: problem } });
      states = [...states.filter(state => state.app !== body.app), { app: body.app, connected: true, status: 'connected', account: 'Port desk' }];
      return route.fulfill({ json: {} });
    }
    if (path.startsWith('disconnect/')) { states = states.filter(state => state.app !== path.slice(11)); return route.fulfill({ json: { states } }); }
    return route.fulfill({ json: { rows: [], counts: { total: 0, mail: 0, messages: 0, mentions: 0 }, states, settings: { interrupt: { direct: true, people: true, mail: false, mentions: false }, people: [], mail: { newsletters: true, inbox: true, people: false } } } });
  });
  await page.route('**/api/integrations/oauth-health', route => route.fulfill({ json: { google: provider('google'), x: provider('x', { connected: true, username: 'portdesk', readEnabled: true }) } }));
  await page.route('**/api/integrations/reddit/status', route => route.fulfill({ json: { connected: true, ready: true, clientConfigured: true, secretConfigured: true, userAgentConfigured: true, needsReauth: false, readEnabled: true, username: 'portdesk', issues: [], startUrl: '/auth/reddit/start' } }));
  await page.route('**/api/integrations/x/status', route => route.fulfill({ json: { connected: true, username: 'portdesk', readRevision: 'd'.repeat(64) } }));
  await page.route('**/api/connectors/settings/x/read', route => route.fulfill({ json: { readEnabled: true, followingEnabled: true, readRevision: 'd'.repeat(64) } }));
  await page.route('**/api/connectors/invoke', route => route.fulfill({ status: 401, json: { code: 'not_authorized', error: 'token revoked' } }));
  return { sent, server };
}
const connections = (page: Page) => page.getByRole('region', { name: 'Connections' });
test.beforeEach(() => test.setTimeout(90_000));

test('the list says which app needs a look and which only does not answer now; a refused key opens its steps and is replaced', async ({ page }, info) => {
  const { sent, server } = await services(page, [
    { app: 'slack', connected: true, status: 'problem', account: 'Port desk', problem: REFUSED },
    { app: 'discord', connected: true, status: 'problem', account: 'God’s Eye bot', problem: DOWN, trying: true },
    { app: 'telegram', connected: true, status: 'connected', account: '@portdesk_bot' }]);
  await page.setViewportSize({ width: 1111, height: 722 });
  await page.goto('/dashboard/flash-wire'); await page.getByRole('button', { name: 'Connections', exact: true }).click();
  const list = connections(page);
  await expect(list.getByRole('button', { name: 'Slack: needs a look. Change it' })).toBeVisible({ timeout: 30_000 });
  await expect(list.getByText(REFUSED)).toBeVisible(); await expect(list.getByText(DOWN)).toBeVisible();
  await expect(list.getByRole('button', { name: 'Discord: does not answer now. Change it' })).toBeVisible(); await expect(list.getByText('Trying again', { exact: true })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Telegram: on. Change it' })).toBeVisible();
  for (const look of ['blue', 'dark'] as const) { await page.evaluate(value => document.documentElement.classList.toggle('theme-dark', value === 'dark'), look); await page.waitForTimeout(250); await page.screenshot({ path: info.outputPath(`connections-${look}.png`) }); }
  await list.getByRole('button', { name: 'Slack: needs a look. Change it' }).click();
  const slack = page.getByRole('region', { name: 'Connect Slack' });
  await expect(slack.getByText('It needs a look')).toBeVisible(); await expect(slack.getByText(REFUSED)).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('connection-refused.png') });
  await slack.getByRole('button', { name: 'Connect again', exact: true }).click();
  await slack.getByRole('button', { name: 'Next step' }).first().click();
  await slack.getByRole('button', { name: 'Next step' }).first().click();
  await slack.getByRole('textbox', { name: 'The bot key' }).fill('xoxb-synthetic'); await slack.getByRole('button', { name: 'Next step' }).click();
  // The new key is refused too: the words stand at the step, and the key can be written again.
  server.accepts = () => 'Slack does not accept this key. Copy it once more.';
  const key = slack.getByRole('textbox', { name: 'The connection key' }); await key.fill('xapp-synthetic'); await key.press('Enter');
  await expect(slack.getByRole('alert')).toHaveText('Slack does not accept this key. Copy it once more.');
  // This computer's own server does not answer: plain words, not the browser's.
  server.answers = false; await key.fill('xapp-synthetic'); await key.press('Enter');
  await expect(slack.getByRole('alert')).toHaveText('God’s Eye did not answer. Try again.');
  await page.screenshot({ path: info.outputPath('connection-steps.png') });
  server.answers = true; server.accepts = () => null; await key.fill('xapp-synthetic'); await key.press('Enter');
  await expect(slack.getByText('It works')).toBeVisible({ timeout: 15_000 });
  expect(sent.filter(call => call.path === 'connect').map(call => call.body)).toEqual(Array(3).fill({ app: 'slack', token: 'xoxb-synthetic', appToken: 'xapp-synthetic' }));
  await page.getByRole('button', { name: 'All apps' }).click();
  await expect(list.getByRole('button', { name: 'Slack: on. Change it' })).toBeVisible();
});

test('an app is left after one question and stands under the apps to add; Reddit has its own page', async ({ page }) => {
  const { sent } = await services(page, [{ app: 'telegram', connected: true, status: 'connected', account: '@portdesk_bot' }]);
  await page.goto('/dashboard/flash-wire'); await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await connections(page).getByRole('button', { name: 'Telegram: on. Change it' }).click({ timeout: 30_000 });
  const telegram = page.getByRole('region', { name: 'Connect Telegram' });
  await telegram.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({ hasText: 'Stop using Telegram here?' }).getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect.poll(() => sent.map(call => call.path)).toContain('disconnect/telegram');
  await page.getByRole('button', { name: 'All apps' }).click();
  await expect(connections(page).getByRole('button', { name: 'Connect Telegram' })).toBeVisible();
  await connections(page).getByRole('button', { name: 'Reddit: on. Change it' }).click();
  const reddit = page.getByRole('region', { name: 'Connect Reddit' });
  for (const name of ['Sign in again', 'Open Reddit', 'Disconnect']) await expect(reddit.getByRole('button', { name, exact: true })).toBeEnabled();
});

test('a sign-in that X does not take any more: the page says it, and one press opens the sign-in', async ({ page }, info) => {
  await services(page, []);
  await page.setViewportSize({ width: 1111, height: 722 });
  await page.goto('/dashboard/flash-wire'); await page.getByRole('tab', { name: /^X\b/ }).click();
  await page.getByRole('button', { name: 'Account tools', exact: true }).click();
  await page.getByRole('button', { name: 'Load home timeline', exact: true }).click({ timeout: 30_000 });
  await expect(page.getByText('The service refused the sign-in. Connect the account again on the Connections page.')).toBeVisible();
  await page.screenshot({ path: info.outputPath('x-refused.png') });
  await page.getByRole('button', { name: 'Sign in again', exact: true }).click();
  const x = page.getByRole('region', { name: 'Connect X' });
  await expect(x.getByText('It asks for a new sign-in')).toBeVisible({ timeout: 15_000 });
  await expect(x.getByRole('button', { name: 'Sign in with X', exact: true })).toBeEnabled();
  await page.screenshot({ path: info.outputPath('x-sign-in-again.png') });
});
