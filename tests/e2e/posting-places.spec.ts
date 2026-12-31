import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openShare } from './reportStudioActions';
import { SEASON_DRAWING } from './fixtures/reportDrawings';

/** Where a report goes: accounts set up in External Apps or in the Share panel, places kept with them, and the page that
 * opens. The sites, the sign-in and the sending are fakes; nothing leaves this computer. Synthetic report. */
const SHOTS = process.env.POSTING_SHOTS;
const report = { version: 1, id: '6b0f1f2e-52a8-4e53-9f57-2f6f1c1d7a01', title: 'Harbour crane count rises (test data)', question: 'How many cranes are in use?',
  answer: '# Harbour crane count rises (test data)\n\nThe port reported 14 cranes in use on Monday, up from 11 a week before. All values here are made up for a test. [C1]\n\n```godseye-scene\n' + SEASON_DRAWING.trim() + '\n```\n\n## What to watch\n\nThe next count is due on Friday. [C1]\n',
  citations: [{ id: 'C1', provider: 'news', remoteId: 'r1', title: 'Weekly port notice (test data)', url: 'https://example.com/port-notice', author: 'Test desk', date: '2026-12-21' }], createdAt: Date.UTC(2026, 11, 22, 8), updatedAt: Date.UTC(2026, 11, 22, 8) };
const X = '11111111-2222-4333-8444-555555555555';

async function start(page: Page, accounts: unknown[] = []) {
  const kept = { accounts }, bridge: Array<{ step: string; url?: string; id?: string }> = [], errors: string[] = [], sent: any[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.exposeFunction('postingStep', (step: string, value: any) => { bridge.push({ step, ...value }); });
  await page.addInitScript(() => {
    const signed = new Set<string>(), step = (name: string, value: any) => (window as any).postingStep(name, { id: value.id, url: value.url });
    (window as any).desktopPosting = {
      state: async (list: any[]) => list.map(row => ({ id: row.id, signedIn: signed.has(row.id) })),
      signIn: async (row: any) => { signed.add(row.id); await step('signIn', row); return { signedIn: true }; },
      open: async (row: any) => { await step('open', row); return { opened: true, signedIn: signed.has(row.id) }; },
      forget: async (row: any) => { signed.delete(row.id); await step('forget', row); return { signedIn: false }; },
    };
  });
  await page.route('**/api/posting', route => { if (route.request().method() === 'PUT') Object.assign(kept, route.request().postDataJSON()); return route.fulfill({ json: kept }); });
  await page.route('**/api/report-studio/publish/targets', route => route.fulfill({ json: { bluesky: { connected: true, handle: 'desk.example' }, webhook: { configured: false, host: null } } }));
  await page.route('**/api/report-studio/publish/bluesky', route => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: { url: 'https://bsky.app/profile/desk.example/post/3kabcdefgh2x', handle: 'desk.example' } }); });
  await page.route('**/api/hub/places/**', route => route.fulfill({ json: { owner: '00000000-0000-4000-8000-000000000006', groups: [{ id: 'g', name: 'Newsroom', unread: 0, places: [{ id: 'c1', name: 'alerts', kind: 'channel', canSend: true }, { id: 'c2', name: 'read only', kind: 'channel', canSend: false }] }] } }));
  await page.route('**/api/hub/send', route => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: { ok: true } }); });
  return { kept, bridge, errors, sent };
}
async function openPost(page: Page, source: unknown = report) {
  await page.goto('/dashboard/report-studio');
  await page.getByLabel('Import report JSON').setInputFiles({ name: 'report.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(source)) });
  await expect(page.locator('.studio-tab-panel:not([hidden]) .studio-document h1')).toContainText('Harbour crane count', { timeout: 20_000 });
  return openShare(page, 'Post');
}
const snap = async (page: Page, name: string) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); for (const look of ['blue', 'dark']) { await page.evaluate(dark => document.documentElement.classList.toggle('theme-dark', dark), look === 'dark'); await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${look}-${name}.png` }); } await page.evaluate(() => document.documentElement.classList.remove('theme-dark')); };

test('an account set up in the Share panel opens X at the right place with the text filled in', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  const { kept, bridge, errors } = await start(page), share = await openPost(page);
  await expect(share.getByRole('radio', { name: 'X', exact: true })).toBeVisible(); await snap(page, '01-post-first');
  await share.getByRole('button', { name: 'Set up accounts' }).click();
  await share.getByRole('button', { name: 'Add an account' }).click(); await snap(page, '02-add-account');
  const form = share.getByRole('form', { name: 'Add an account' });
  await form.getByRole('button', { name: 'Add', exact: true }).click(); await expect(form.getByRole('alert')).toHaveText(/name of the account/);
  await form.getByLabel('Account').fill('@example_desk'); await form.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(share.getByRole('button', { name: 'Sign in to X as @example_desk' })).toBeVisible();
  await share.getByRole('button', { name: 'Sign in to X as @example_desk' }).click(); await expect(share.getByText('Signed in')).toBeVisible(); await snap(page, '03-account-ready');
  await share.getByRole('button', { name: 'Back to the post' }).click();
  await share.getByRole('radio', { name: 'X, @example_desk' }).click();
  await share.getByRole('radio', { name: 'Reply', exact: true }).click();
  const go = share.getByRole('button', { name: 'Open X as @example_desk' });
  await go.click(); await expect(share.getByRole('alert')).toContainText('Paste the link of the post you answer'); expect(bridge.some(row => row.step === 'open')).toBe(false);
  await share.getByLabel('The post you answer').fill('https://x.com/example/status/2136706904235630658?s=46'); await share.getByLabel('X post text').fill('The port count is up.'); await share.getByRole('button', { name: 'Add source' }).click();
  await snap(page, '04-reply'); await go.click(); await expect(share.getByText(/You press Post there/).first()).toBeVisible();
  const opened = new URL(bridge.find(row => row.step === 'open')!.url!);
  expect([opened.host, opened.pathname, opened.searchParams.get('in_reply_to'), opened.searchParams.get('text')]).toEqual(['x.com', '/intent/post', '2136706904235630658', 'The port count is up.\n\nhttps://example.com/port-notice']);
  await share.getByRole('radio', { name: 'Community', exact: true }).click(); await share.getByLabel('Community', { exact: true }).last().fill('https://x.com/i/communities/1493446837214187523');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']); await go.click(); await expect(share.getByText(/The text is copied: paste it there/)).toBeVisible();
  expect((kept.accounts[0] as any).places).toEqual([{ kind: 'community', target: 'https://x.com/i/communities/1493446837214187523' }]);
  await share.getByRole('radio', { name: 'New post', exact: true }).click(); await share.getByRole('radio', { name: 'Community', exact: true }).click();
  await expect(share.getByRole('group', { name: 'Places you used' }).getByRole('button')).toHaveCount(1); expect(errors).toEqual([]);
});

test('Bluesky and a bot channel are sent only after a second press', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  const { sent, errors } = await start(page, [{ id: X, app: 'discord', name: 'Newsroom bot', opens: 'browser', places: [] }]), share = await openPost(page);
  await share.getByRole('radio', { name: /^Bluesky/ }).click(); await share.getByRole('radio', { name: 'Reply', exact: true }).click();
  await share.getByLabel('The post you answer').fill('https://bsky.app/profile/a.example/post/3kabcdefgh2x'); await share.getByRole('button', { name: 'Reply on Bluesky' }).click(); expect(sent).toEqual([]);
  await expect(share.getByText('This replies publicly as @desk.example. Post now?')).toBeVisible(); await snap(page, '05-bluesky-confirm');
  await share.getByRole('button', { name: 'Post publicly' }).click(); await expect(share.getByText('Posted to Bluesky as @desk.example.')).toBeVisible(); expect(sent[0]).toMatchObject({ confirmed: true, answers: 'https://bsky.app/profile/a.example/post/3kabcdefgh2x' });
  await share.getByRole('radio', { name: 'Discord, Newsroom bot' }).click(); await expect(share.getByLabel('Channel').locator('option')).toHaveText(['Choose a channel', 'Newsroom: alerts']);
  await share.getByLabel('Channel').selectOption('c1'); await share.getByRole('button', { name: 'Send to Discord' }).click(); expect(sent).toHaveLength(1);
  await share.getByRole('button', { name: 'Send', exact: true }).click(); await expect(share.getByText('Sent to Newsroom: alerts.')).toBeVisible(); expect(sent[1]).toMatchObject({ app: 'discord', placeId: 'c1', owner: '00000000-0000-4000-8000-000000000006' }); expect(errors).toEqual([]);
});

test('External Apps shows the same accounts, and a narrow panel cuts nothing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  const { kept, bridge, errors } = await start(page, [{ id: X, app: 'x', name: '@example_desk', opens: 'window', places: [{ kind: 'message', target: '@editor' }] }]);
  test.setTimeout(60_000); await page.goto('/dashboard/flash-wire'); await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByRole('button', { name: 'Set up accounts for your reports' }).click(); await expect(page.getByText('Where your reports go')).toBeVisible(); await snap(page, '06-external-apps');
  await page.getByRole('switch', { name: '@example_desk may write long posts' }).click(); await expect.poll(() => (kept.accounts[0] as any).long).toBe(true);
  await page.getByRole('button', { name: 'Remove X, @example_desk' }).click(); await page.getByRole('button', { name: 'Remove', exact: true }).click(); await expect.poll(() => kept.accounts.length).toBe(0); expect(bridge.map(row => row.step)).toContain('forget');
  await page.setViewportSize({ width: 760, height: 900 }); const share = await openPost(page);
  expect(await share.evaluate(panel => [...panel.querySelectorAll('button,p,label,span')].filter(item => (item as HTMLElement).offsetParent && item.scrollWidth > item.clientWidth + 1 && getComputedStyle(item).overflowX !== 'visible').length)).toBe(0); await snap(page, '07-narrow'); expect(errors).toEqual([]);
});

test('the X thread stays editable here and opens only its first text in the chosen composer', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  const copied: string[] = [];
  await page.exposeFunction('copyForTest', (text: string) => { copied.push(text); });
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: (value: string) => (window as any).copyForTest(value) },
  }));
  const { bridge, errors, sent } = await start(page, [{ id: X, app: 'x', name: '@example_desk', opens: 'window', places: [] }]);
  const share = await openPost(page);
  await share.getByRole('radio', { name: 'X, @example_desk' }).click();
  await share.getByLabel('X post text').fill('A separate single post.');
  const thread = share.getByRole('radio', { name: 'Thread', exact: true });
  await thread.click();
  const draft = share.getByRole('group', { name: 'X thread', exact: true });
  await expect(draft.getByLabel('X post 1 of 1')).toHaveValue(/Harbour crane count rises/);
  await expect(draft.getByLabel('Picture for post 1')).toHaveValue('0');
  await draft.getByRole('button', { name: 'Add a post' }).click();
  const first = draft.getByLabel('X post 1 of 2'), second = draft.getByLabel('X post 2 of 2');
  const open = draft.getByRole('button', { name: 'Open X with post 1 of 2' });
  await expect(second).toBeFocused();
  await expect(open).toBeDisabled();
  await second.fill('港'.repeat(141));
  await expect(open).toBeDisabled();
  await second.fill('Watch for the next count on Friday.');
  await expect(open).toBeEnabled();
  await draft.getByRole('button', { name: 'Move post 2 up' }).click();
  await expect(first).toHaveValue('Watch for the next count on Friday.');
  await expect(draft.getByLabel('Picture for post 1')).toHaveValue('-1');
  await expect(draft.getByLabel('Picture for post 2')).toHaveValue('0');
  await draft.getByRole('button', { name: 'Add source to post 2' }).click();
  await expect(second).toHaveValue(/https:\/\/example\.com\/port-notice/);
  await snap(page, '08-thread');
  await share.getByRole('tab', { name: 'File', exact: true }).click();
  await share.getByRole('tab', { name: 'Post', exact: true }).click();
  await expect(first).toHaveValue('Watch for the next count on Friday.');
  await share.getByRole('button', { name: 'Close share panel' }).click();
  await openShare(page, 'Post');
  await expect(second).toHaveValue(/https:\/\/example\.com\/port-notice/);
  await expect(draft.getByLabel('Picture for post 2')).toHaveValue('0');
  await share.getByRole('radio', { name: 'New post', exact: true }).click();
  await expect(share.getByLabel('X post text')).toHaveValue('A separate single post.');
  await thread.click();
  await expect(first).toHaveValue('Watch for the next count on Friday.');
  expect(bridge).toEqual([]);
  expect(copied).toEqual([]);
  await draft.getByRole('button', { name: 'Copy post 2' }).click();
  await expect.poll(() => copied.length).toBe(1);
  expect(copied[0]).toBe(await second.inputValue());
  await open.click();
  await expect.poll(() => bridge.length).toBe(1);
  const opened = new URL(bridge[0].url!);
  expect([bridge[0].step, bridge[0].id, opened.host, opened.pathname, opened.searchParams.get('text')])
    .toEqual(['open', X, 'x.com', '/intent/post', 'Watch for the next count on Friday.']);
  await page.setViewportSize({ width: 740, height: 880 });
  expect(await draft.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const status = share.locator('.studio-publish-result');
  await expect(status).toBeVisible();
  expect(await share.evaluate(panel => panel.querySelector('.studio-publish-body')!.getBoundingClientRect().bottom
    <= panel.querySelector('.studio-publish-result')!.getBoundingClientRect().top + 1)).toBe(true);
  await snap(page, '09-thread-narrow');
  await draft.getByRole('button', { name: 'Preview post 2', exact: true }).click();
  await open.scrollIntoViewIfNeeded();
  await expect(open).toBeInViewport();
  await snap(page, '10-thread-preview-narrow');
  await draft.getByRole('button', { name: 'Remove post 2' }).click();
  await draft.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(draft.getByLabel('X post 1 of 1')).toHaveValue('Watch for the next count on Friday.');
  expect(sent).toEqual([]);
  expect(errors).toEqual([]);
});

test('a changed map grant stops pending and subsequent Share actions in the open report', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  const copied: string[] = [];
  await page.exposeFunction('recordCopy', (value: string) => { copied.push(value); });
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: (value: string) => (window as any).recordCopy(value) },
  }));
  const { bridge, sent, errors } = await start(page, [{ id: X, app: 'x', name: '@example_desk', opens: 'window', places: [] }]);
  const objectId = 'wmobj_' + '8'.repeat(24), version = 'a'.repeat(64);
  const sourceApp = 'world-map-views', sourceId = 'wm_app_data_world-map-views_' + X;
  const policyEnvelope = {
    version: 1, approvedBy: 'server_policy_v1', approvedAt: '2026-12-26T10:00:00Z', retention: 'indefinite',
    sensitivity: 'internal', modelProcessing: 'local_only', exportPolicy: 'restricted', allowedApplications: [sourceApp],
  };
  const source = { id: sourceId, sourceKind: 'app_data', sourceApp, sensitivity: 'internal', contentHash: version,
    quarantineStatus: 'clear', metadata: { recordType: 'app_snapshot', policyEnvelope } };
  const object = { id: objectId, displayLabel: 'Harbour', revision: 4, subtype: 'app_snapshot', sensitivity: 'internal',
    reviewStatus: 'unreviewed', quarantineStatus: 'clear', deletedAt: null,
    metadata: { sourceApp, originSourceId: sourceId, librarySourceRevision: version, payloadNamespace: 'saved-file-' + version } };
  await page.route('**/api/world-memory/records/' + objectId, route => route.fulfill({ json: {
    object, selectedSource: sourceId, selectedSourceRecord: source, sources: [{ source }], sourceHasMore: false,
  } }));
  await page.route('**/api/report-studio/publish/targets', route => route.fulfill({ json: {
    bluesky: { connected: true, handle: 'desk.example' }, webhook: { configured: true, host: 'news.example' },
  } }));
  for (const path of ['report-studio/publish/webhook', 'gmail/drafts', 'studio-ai/**']) {
    await page.route('**/api/' + path, route => {
      if (route.request().method() === 'POST') sent.push(path);
      return route.fulfill({ status: 403, json: {} });
    });
  }
  const share = await openPost(page, { ...report, answer: report.answer.split('```')[0],
    citations: [...report.citations, { id: 'C2', provider: 'memory', remoteId: objectId, title: 'Saved situation · Harbour · revision 4' }],
    mapEvidence: { parents: [{ objectId, revision: 4, sources: [{ sourceId, version }] }], articles: [] } });
  const blocked = share.getByRole('alert');
  await share.getByRole('radio', { name: 'X, @example_desk' }).click();
  await share.getByLabel('X post text').fill('Local operator note.');
  const copy = share.getByRole('button', { name: 'Copy text' });
  await copy.click();
  await expect.poll(() => copied).toEqual(['Local operator note.']);
  await share.getByRole('button', { name: 'Open X as @example_desk' }).click();
  await expect(blocked).toContainText('local use only');
  // A model-allowed source could be revoked before a delayed Send. Do
  // not create unbound files, agent drafts or queued Gmail approvals.
  policyEnvelope.exportPolicy = policyEnvelope.modelProcessing = 'allowed';
  await openShare(page, 'Agent');
  await expect(share.getByRole('button', { name: 'Open in Codex' })).toHaveCount(0);
  await expect(share.getByRole('tabpanel')).toContainText('Agent drafts cannot recheck');
  await openShare(page, 'Email');
  await expect(share.getByRole('button', { name: 'Create Gmail draft' })).toHaveCount(0);
  await expect(share.getByRole('tabpanel')).toContainText('Gmail drafts cannot recheck');
  await share.getByRole('button', { name: 'Close share panel' }).click();
  await expect(page.getByRole('button', { name: 'Ask about this report' })).toHaveCount(0);
  await expect(page.locator('.studio-map-chat-note')).toContainText('Chat follow-ups are unavailable');
  const handoffs: unknown[] = [];
  await page.route('**/api/world-memory/handoff', route => {
    handoffs.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, json: { error: 'This saved version changed.' } });
  });
  await page.getByRole('button', { name: 'Handoff', exact: true }).click();
  const handoff = page.getByRole('dialog', { name: 'Universal record handoff' });
  await expect(handoff).toBeVisible();
  await expect(handoff.getByRole('button', { name: /Add to investigation|Use in a workflow|Grok Bot/ })).toHaveCount(0);
  await handoff.getByRole('button', { name: /Open in Unified Files/ }).click();
  await expect(handoff.getByRole('alert')).toContainText('This saved version changed.');
  expect(handoffs).toEqual([{ version: 1, origin: 'report-studio', intent: 'open', destination: 'files',
    records: [{ objectId, expectedRevision: 4, expectedSources: [{ sourceId, version }] }] }]);
  await handoff.getByRole('button', { name: 'Close handoff menu' }).click();
  await openShare(page, 'Post');
  await share.getByRole('radio', { name: /^Bluesky/ }).click();
  policyEnvelope.exportPolicy = 'allowed';
  await share.getByRole('button', { name: 'Post to Bluesky' }).click();
  const confirm = share.getByRole('button', { name: 'Post publicly' });
  await expect(confirm).toBeVisible();
  // The source changes while the operator is still reviewing confirmation.
  policyEnvelope.exportPolicy = 'prohibited';
  const withdrawn = 'saved map source changed or is unavailable';
  await confirm.click();
  await expect(blocked).toContainText(withdrawn);
  await share.getByRole('radio', { name: 'X, @example_desk' }).click();
  await copy.click();
  await expect(blocked).toContainText(withdrawn);
  await share.getByRole('button', { name: 'Send to news.example' }).click();
  await share.getByRole('button', { name: 'Send report' }).click();
  await expect(share.getByRole('group', { name: 'Confirm website delivery' })).toBeHidden();
  await expect(blocked).toContainText(withdrawn);
  await openShare(page, 'Email');
  await expect(share.getByRole('tabpanel')).toContainText('Gmail drafts cannot recheck');
  await share.getByRole('button', { name: 'Close share panel' }).click();
  await expect(page.getByRole('button', { name: 'Ask about this report' })).toHaveCount(0);
  await expect(page.locator('.studio-map-chat-note')).toContainText('source permissions');
  expect(copied).toEqual(['Local operator note.']);
  expect(bridge).toEqual([]);
  expect(sent).toEqual([]);
  expect(errors).toEqual([]);
});
