import { expect, test, type Page } from '@playwright/test';

// Owner, 6 Dec 2026: "Running work should flag a user that things are running and switching sessions could have issues
// (there are many things that would need this so go feature by feature and subfeature to link this)."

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

test('opening another feature keeps a running answer: it finishes out of sight and is there on return; leaving the session asks', async ({ page }, info) => {
  const fixture = await holdAnswer(page);
  try {
    await startAnswer(page);
    await expect.poll(fixture.runs).toBe(1);
    const ring = page.getByTestId('sidebar-running-global-feed');
    await expect(ring).toBeVisible();
    await expect(page.getByTestId('sidebar-nav-global-feed')).toHaveAttribute('aria-label', 'Global Feed, work is running');

    // Another feature opens at once (owner, 6 Dec 2026: "I was referring to changing sessions not simple app switches").
    const prompt = page.getByRole('dialog', { name: /still running/ });
    await page.getByTestId('sidebar-nav-world-map').click();
    await expect(page).toHaveURL(/\/dashboard\/world-map$/);
    await expect(prompt).toHaveCount(0);
    // Global Feed stays open out of sight: hidden, inert, and its answer still runs (the sidebar ring shows it).
    const kept = page.locator('[data-route-screen="global-feed"]');
    await expect(kept).toHaveAttribute('data-kept', '');
    await expect(kept).toHaveAttribute('inert', '');
    await expect(page.locator('#global-feed-research')).toBeHidden();
    await expect(ring).toBeVisible();
    expect(fixture.runs()).toBe(1);
    // A third feature: still one answer, still running.
    await page.getByTestId('sidebar-nav-intel-search').click();
    await expect(page).toHaveURL(/\/dashboard\/intel-search$/);
    await expect(ring).toBeVisible();

    // It finishes while the person is elsewhere, and its result is on the screen when they come back.
    fixture.finish();
    await expect(ring).toHaveCount(0);
    await page.getByTestId('sidebar-nav-global-feed').click();
    await expect(page).toHaveURL(/\/dashboard\/global-feed$/);
    const panel = page.locator('#global-feed-research');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('What changed today?');
    await expect(panel).toContainText('Finished while World Map was open.');
    // Only the map rests for two minutes after it was left (keptScreens.ts); no screen waits for work any more.
    await expect(page.locator('[data-route-screen][data-kept]:not([data-route-screen="world-map"])')).toHaveCount(0);
    expect(fixture.runs()).toBe(1);

    // Leaving the session (the logo) stops routed work, so it asks: Stay keeps the answer, Escape is Stay too.
    await panel.getByRole('textbox', { name: /Research question|Ask a follow-up/ }).fill('And since this morning?');
    await panel.getByRole('button', { name: 'Run research' }).click();
    await expect.poll(fixture.runs).toBe(2);
    await expect(ring).toBeVisible();
    await page.getByRole('link', { name: 'God’s Eye home', exact: true }).click();
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText('You find it under Sessions, where you can open or stop it.');
    await expect(prompt.getByRole('listitem')).toContainText('Ask Feed answer');
    await expect(prompt.getByRole('listitem')).toContainText(/Global Feed · (just started|running for)/);
    await expect(prompt.getByRole('button', { name: 'Keep it working' })).toBeFocused();
    await page.waitForTimeout(150);
    await page.screenshot({ path: info.outputPath('running-work-leave-session.png') });
    await prompt.getByRole('button', { name: 'Stay' }).click();
    await expect(prompt).toBeHidden();
    await expect(page).toHaveURL(/\/dashboard\/global-feed$/);
    await page.getByRole('link', { name: 'God’s Eye home', exact: true }).click();
    await expect(prompt).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(prompt).toBeHidden();
    await expect(ring).toBeVisible();
    // Stop and continue ends the answer and goes on to the launch screen.
    await page.getByRole('link', { name: 'God’s Eye home', exact: true }).click();
    await prompt.getByRole('button', { name: 'Stop it and continue' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('button', { name: /INITIATE/ })).toBeVisible();
    await expect(page.locator('.launch-running')).toHaveCount(0);
    expect(fixture.runs()).toBe(2);
  } finally { fixture.finish(); }
});

test('without running work, screens change at once; closing the app window asks while work runs', async ({ page }) => {
  const fixture = await holdAnswer(page);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/global-feed');
    await page.getByTestId('sidebar-nav-world-map').click();
    await expect(page).toHaveURL(/\/dashboard\/world-map$/);
    await expect(page.getByRole('dialog', { name: /still running/ })).toHaveCount(0);

    await startAnswer(page);
    await expect.poll(fixture.runs).toBe(1);
    await expect(page.getByTestId('sidebar-running-global-feed')).toBeVisible();
    let asked = '';
    page.on('dialog', dialog => { asked = dialog.type(); void dialog.dismiss(); });
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => asked).toBe('beforeunload');
  } finally { fixture.finish(); }
});
