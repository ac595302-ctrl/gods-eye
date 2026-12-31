import { expect, test, type Page, type TestInfo } from '@playwright/test';

// Owner, 26 Dec 2026: "sessions should be able to work in the background ... there should be the option to, like, keep it
// working. And then in the sessions menu, I can see if something's working and what ... if I want to cancel it or open that."
// The windows themselves are the desktop app's (desktop/backgroundSessions.cjs, tests/desktopBackgroundSessions.test.ts):
// here a stand-in for its bridge takes the page's reports and answers with a list. Synthetic sessions; no model or account.

const engines = { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } };

/** Isolated: Ask Feed answers that keep running until the test lets them finish. No model, account or provider is used. */
async function holdAnswer(page: Page) {
  let runs = 0;
  const waiting: Array<() => void> = [];
  const finish = () => { for (const release of waiting.splice(0)) release(); };
  const project = { id: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', name: 'News', workspace: 'Global Feed' };
  const chat = { id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: project.id, title: 'Running work', summary: '', turns: [], updatedAt: new Date().toISOString() };
  await page.route('**/*', async route => {
    const url = new URL(route.request().url()), method = route.request().method();
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.pathname === '/api/news/feed') return route.fulfill({ json: { articles: [], pagination: { hasMore: false }, generatedAt: new Date().toISOString() } });
    if (url.pathname === '/api/news/sources') return route.fulfill({ json: { sources: [] } });
    if (url.pathname.endsWith('/research/engines')) return route.fulfill({ json: engines });
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: method === 'GET' ? { projects: [project], conversations: [chat] } : chat });
    if (url.pathname.includes('/research/conversations/')) return route.fulfill({ json: chat });
    if (url.pathname.endsWith('/research/feed/run')) {
      runs++;
      await new Promise<void>(resolve => waiting.push(resolve));
      return route.fulfill({ contentType: 'application/x-ndjson', body: JSON.stringify({ type: 'completed', runId: 'fixture', state: 'completed', answer: 'Finished while World Map was open.' }) + '\n' }).catch(() => undefined);
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Outside the isolated running-work fixture' } });
    return route.continue();
  });
  return { finish, runs: () => runs };
}

async function startAnswer(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Ask Feed about Global News', exact: true }).click();
  const panel = page.locator('#global-feed-research');
  await panel.getByRole('textbox', { name: 'Research question' }).fill('What changed today?');
  await panel.getByRole('button', { name: 'Run research' }).click();
  return panel;
}

const HARBOUR = '6f2c8a10-1d3e-4b5f-8a9b-0c1d2e3f4a5b';
/** Stands for the desktop shell. `rows` are the other sessions; every call is noted in `window.sessionCalls`. */
async function shell(page: Page, rows: unknown[] = []) {
  await page.addInitScript(others => {
    const scope = window as unknown as Record<string, any>;
    let mine: unknown = {}, list = others as Array<{ id: number; running: Array<{ id: string }> }>;
    const listeners = new Set<() => void>(), stops = new Set<(work: string | null) => void>();
    scope.sessionCalls = [];
    scope.changeSessions = (next: typeof list) => { list = next; for (const listener of listeners) listener(); };
    scope.stopHere = (work: string | null) => { for (const listener of stops) listener(work); };
    scope.desktopSessions = {
      report: (state: unknown) => { mine = state; scope.reported = state; for (const listener of listeners) listener(); },
      list: async () => [{ id: 1, background: false, draft: false, doneAt: null, ...(mine as object), here: true }, ...list],
      keep: async (address: string) => { scope.sessionCalls.push(['keep', address]); return scope.refuse ? { kept: false, reason: scope.refuse } : { kept: true }; },
      show: async (id: number, inPlace: boolean) => { scope.sessionCalls.push(['show', id, inPlace]); return true; },
      stop: async (id: number, work: string | null) => { scope.sessionCalls.push(['stop', id, work]); if (scope.refuseStop) return false; scope.changeSessions(list.map(item => item.id === id ? { ...item, running: item.running.filter(one => work && one.id !== work) } : item)); return true; },
      onChange: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
      onStop: (listener: (work: string | null) => void) => { stops.add(listener); return () => stops.delete(listener); },
    };
  }, rows);
}
/** Kept with the test's results; GE_SHOTS names a folder to look at them after a run. */
const shot = (info: TestInfo, name: string) => process.env.GE_SHOTS ? `${process.env.GE_SHOTS}/${name}` : info.outputPath(name);
const calls = (page: Page) => page.evaluate(() => (window as unknown as { sessionCalls: unknown[] }).sessionCalls);
const work = (id: string, label: string, minutes: number, feature = 'intel-search') => ({ id, label, feature, startedAt: Date.now() - minutes * 60_000 - 5_000, stoppable: true });
const others = () => [
  { id: 7, session: HARBOUR, page: 'a', name: 'Harbour strike timeline', here: false, background: true, draft: false, doneAt: null, running: [work('answer', 'Intel Search answer', 12), work('build', 'Neural Map Build: supply routes', 3, 'neural-map')] },
  { id: 9, session: null, page: 'b', name: 'Evening markets', here: false, background: true, draft: false, doneAt: Date.now() - 20_000, running: [] },
];
const look = (page: Page, dark: boolean) => page.evaluate(on => document.documentElement.classList.toggle('theme-dark', on), dark);

test('leaving a session with running work can keep it working: it gets a name, and its new window opens where the person was going', async ({ page }, info) => {
  const fixture = await holdAnswer(page); await shell(page);
  try {
    await startAnswer(page);
    await expect.poll(fixture.runs).toBe(1);
    // The shell knows what the session works on.
    await expect.poll(() => page.evaluate(() => (window as any).reported?.running?.map((item: any) => `${item.label} ${item.feature} ${item.stoppable}`))).toEqual(['Ask Feed answer global-feed true']);
    const prompt = page.getByRole('dialog', { name: /still running/ });
    await page.getByRole('link', { name: /GOD'S EYE/ }).click();
    await expect(prompt).toContainText('goes on out of sight');
    await expect(prompt.getByRole('button')).toHaveText(['Stop it and continue', 'Stay', 'Keep it working']);
    for (const dark of [false, true]) { await look(page, dark); await page.waitForTimeout(200); await page.screenshot({ path: shot(info, `keep-${dark ? 'dark' : 'blue'}.png`) }); }
    // A refusal is told in the question, and the session stays.
    await page.evaluate(() => { (window as any).refuse = 'At most 4 sessions work in the background at once. Open or stop one first.'; });
    await prompt.getByRole('button', { name: 'Keep it working' }).click();
    await expect(prompt.getByRole('alert')).toContainText('At most 4 sessions');
    await page.evaluate(() => { (window as any).refuse = ''; });
    await prompt.getByRole('button', { name: 'Keep it working' }).click();
    await expect(prompt).toBeHidden();
    expect((await calls(page)).at(-1)).toEqual(['keep', '/']);
    // This page goes on with its answer; it is a named session now, at the place it was left.
    await expect(page).toHaveURL(/\/dashboard\/global-feed$/);
    await expect(page.getByTestId('sidebar-running-global-feed')).toBeVisible();
    const kept = await page.evaluate(() => { const stored = JSON.parse(localStorage.getItem('gods-eye:workspace-sessions:v1')!); return { id: sessionStorage.getItem('gods-eye:window-session'), found: stored.sessions.find((item: any) => item.id === sessionStorage.getItem('gods-eye:window-session')) }; });
    expect(kept.found?.route).toBe('/dashboard/global-feed');
    await expect.poll(() => page.evaluate(() => [(window as any).reported.session, (window as any).reported.name])).toEqual([kept.id, kept.found.name]);
    // The list of another window stops it.
    await page.evaluate(() => (window as any).stopHere(null));
    await expect(page.getByTestId('sidebar-running-global-feed')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as any).reported.running.length)).toBe(0);
  } finally { fixture.finish(); }
});

test('the start screen, Sessions and the sidebar show each session that works, what it does, Open and Stop', async ({ page }, info) => {
  await holdAnswer(page); await shell(page, others());
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const start = page.getByRole('region', { name: 'Working now' });
  const harbour = start.getByRole('listitem').filter({ hasText: 'Harbour strike timeline' }).first();
  await expect(harbour).toContainText('Working out of sight');
  await expect(harbour).toContainText('Intel Search answer'); await expect(harbour).toContainText('12 min');
  await expect(start).toContainText('Done. Its window closes by itself');
  for (const dark of [false, true]) { await look(page, dark); await page.waitForTimeout(250); await page.screenshot({ path: shot(info, `start-${dark ? 'dark' : 'blue'}.png`) }); }
  // Nothing of the list stands over the name, the cards or the lower buttons, in a wide, a small and a narrow window.
  for (const [width, height] of [[1440, 900], [1200, 760], [980, 860], [800, 600], [390, 640]]) {
    await page.setViewportSize({ width, height }); await page.waitForTimeout(150);
    const list = (await start.boundingBox())!;
    for (const part of [page.locator('.launch-cards'), page.locator('.launch-logo-btn'), page.getByRole('heading', { name: "GOD'S EYE" }), page.getByRole('button', { name: 'Settings' })]) {
      const box = (await part.boundingBox())!;
      expect(list.x >= box.x + box.width || list.x + list.width <= box.x || list.y >= box.y + box.height || list.y + list.height <= box.y, `${width} x ${height}: ${JSON.stringify([list, box])}`).toBe(true);
    }
    if (width < 1000) {
      const summary = start.getByRole('button', { name: 'Working now 2 tasks' });
      await expect(summary).toBeVisible();
      await expect(start.getByRole('button', { name: /^Stop / })).toHaveCount(0);
      for (const dark of [false, true]) {
        await look(page, dark);
        await page.waitForTimeout(180);
        await page.screenshot({ path: shot(info, `start-narrow-${width}-${dark ? 'dark' : 'blue'}.png`) });
      }
      await summary.click();
      const sessionList = page.getByRole('dialog', { name: 'Sessions' });
      await expect(sessionList.getByRole('button', { name: 'Open Harbour strike timeline' }).first()).toBeVisible();
      await expect(sessionList.getByRole('button', { name: 'Stop Neural Map Build: supply routes in Harbour strike timeline' })).toBeVisible();
      await expect(sessionList.getByRole('region', { name: 'Working now' })).toBeVisible();
      expect(await sessionList.evaluate(list => [list, ...list.querySelectorAll('.launch-session-list, .open-sessions, .launch-session-controls nav')]
        .every(panel => panel.scrollWidth <= panel.clientWidth + 1))).toBe(true);
      await expect(sessionList.getByRole('button', { name: /^Stop / }).last()).toBeInViewport({ ratio: 0.99 });
      await expect(sessionList.getByRole('button', { name: /^Research/ }).first()).toBeInViewport({ ratio: 0.99 });
      await page.screenshot({ path: shot(info, `work-list-${width}.png`) });
      await page.keyboard.press('Escape');
      await expect(sessionList).toHaveCount(0);
      await expect(summary).toBeFocused();
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  const buildStop = start.getByRole('button', { name: 'Stop Neural Map Build: supply routes in Harbour strike timeline' });
  await page.evaluate(() => { (window as any).refuseStop = true; });
  await buildStop.click();
  await expect(start.getByText(/Could not stop work in/)).toBeVisible();
  await expect(buildStop).toBeEnabled();
  await page.evaluate(() => { (window as any).refuseStop = false; });
  await buildStop.click();
  await expect(harbour).not.toContainText('supply routes');
  expect((await calls(page)).at(-1)).toEqual(['stop', 7, 'build']);
  await look(page, false);
  await page.getByRole('button', { name: /SESSIONS/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Sessions' });
  await expect(dialog.getByRole('region', { name: 'Working now' })).toContainText('Harbour strike timeline');
  await page.waitForTimeout(250); await page.screenshot({ path: shot(info, 'sessions-dialog.png') });
  await dialog.getByRole('button', { name: 'Open Harbour strike timeline', exact: true }).first().click();
  expect((await calls(page)).at(-1)).toEqual(['show', 7, true]);
  await expect(dialog).toHaveCount(0);

  // In a session: the sidebar's button turns while another session works.
  await page.goto('/dashboard/notepad');
  const button = page.getByTestId('sidebar-sessions');
  await expect(button).toHaveAccessibleName('Open sessions, another one is working');
  // Rings move in steps (26 Dec 2026): with the focus 15 a second at their own speed, without it one eighth of a turn a second.
  const ring = button.locator('.sidebar-running-ring'), state = () => ring.evaluate(node => { const turn = node.getAnimations()[0]; return { state: turn.playState, at: Number(turn.currentTime) }; });
  await page.evaluate(() => { (document as any).hasFocus = () => (window as any).__focus; (window as any).__focus = true; window.dispatchEvent(new Event('focus')); });
  await expect.poll(async () => (await state()).state).toBe('paused');
  let from = (await state()).at; await page.waitForTimeout(1000); let moved = (await state()).at - from; expect(moved).toBeGreaterThan(700); expect(moved).toBeLessThan(1300);
  await page.evaluate(() => { (window as any).__focus = false; window.dispatchEvent(new Event('blur')); });
  from = (await state()).at; await page.waitForTimeout(1300); moved = (await state()).at - from; expect(moved).toBeGreaterThan(100); expect(moved).toBeLessThan(300);
  await page.evaluate(() => { (window as any).__focus = true; window.dispatchEvent(new Event('focus')); });
  await button.click();
  const panel = page.getByTestId('sidebar-sessions-panel');
  await expect(panel).toContainText('3 open on this device');
  for (const dark of [false, true]) { await look(page, dark); await page.waitForTimeout(300); await page.screenshot({ path: shot(info, `panel-${dark ? 'dark' : 'blue'}.png`) }); }
  await panel.getByRole('button', { name: 'Stop Intel Search answer in Harbour strike timeline' }).click();
  // The page was loaded again, so the stand-in lists both pieces of work once more: the button turns until both have ended.
  await expect(button).toHaveAccessibleName('Open sessions, another one is working');
  await panel.getByRole('button', { name: 'Stop Neural Map Build: supply routes in Harbour strike timeline' }).click();
  await expect(button).toHaveAccessibleName('Open sessions');
  await panel.getByRole('button', { name: 'Open Evening markets' }).click();
  expect((await calls(page)).at(-1)).toEqual(['show', 9, false]);
  await expect(panel).toHaveCount(0);
  await page.evaluate(() => (window as any).changeSessions([]));
  // The button stays: from here a person opens a second session.
  await expect(button).toHaveAccessibleName('Open sessions'); await button.click();
  await expect(panel).toContainText('Only this session is open'); await expect(panel.getByRole('button', { name: 'New session window' })).toBeVisible();
});

test('in a browser, another tab names the running work and can stop it', async ({ context }) => {
  const first = await context.newPage(), second = await context.newPage();
  const fixture = await holdAnswer(first); await holdAnswer(second);
  try {
    await startAnswer(first);
    await expect.poll(fixture.runs).toBe(1);
    await second.goto('/');
    const start = second.getByRole('region', { name: 'Working now' });
    await expect(start).toContainText('Ask Feed answer');
    await start.getByRole('button', { name: /^Open / }).click();
    await expect(second.getByRole('status').filter({ hasText: 'another tab' })).toContainText('Choose that tab');
    await start.getByRole('button', { name: /^Stop Ask Feed answer/ }).click();
    await expect(first.getByTestId('sidebar-running-global-feed')).toHaveCount(0);
    await expect(start).toHaveCount(0);
  } finally { fixture.finish(); }
});
