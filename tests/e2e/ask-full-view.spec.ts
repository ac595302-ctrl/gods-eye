import { expect, test } from '@playwright/test';

/** The full view of Ask Feed is the whole answer (22 Dec 2026). Before, an answer with a drawing showed only the drawing
 * there: a few bars on an empty page, under a bar with five buttons, and none of its words. */
const answer = `Both unions accepted the offer, so the berths open on Tuesday [C1].

\`\`\`godseye-scene
return {state:{},html:'<h3>Ships that waited, 18 to 22 December</h3><div class="ge-bars"><div><span>Friday</span><i style="width:100%"></i><b>41 ships</b></div><div><span>Tuesday</span><i style="width:22%"></i><b>9 ships</b></div></div>'};
\`\`\`

The operator gives no date for the normal timetable.`;

for (const [width, height] of [[1440, 900], [1000, 650]]) {
  test(`the full view shows the words and the drawing of an answer at ${width}`, async ({ page }, info) => {
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url());
      if (/(?:scene|artifact)-frame\.html$/.test(url.pathname)) return route.continue();
      if (url.pathname.endsWith('/feed/run')) return route.fulfill({ contentType: 'application/x-ndjson', body: [{ type: 'citation', citation: { id: 'C1', provider: 'news', remoteId: 'one', title: 'Harbour strike ends', author: 'Fixture Desk', url: 'https://example.test/1' } }, { type: 'completed', runId: 'full', state: 'completed', answer }].map(item => JSON.stringify(item)).join('\n') + '\n' });
      return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } }, projects: [], conversations: [], text: '', enabled: false } });
    });
    await page.setViewportSize({ width, height });
    await page.goto('/tests/e2e/fixtures/feed-research.html');
    await page.getByRole('button', { name: 'Toggle Ask Feed', exact: true }).click();
    await page.getByRole('button', { name: 'Expand research chat', exact: true }).click();
    await page.getByRole('textbox', { name: 'Research question' }).fill('Show me how the strike ended');
    await page.getByRole('button', { name: 'Run research', exact: true }).click();

    const first = page.getByText('Both unions accepted the offer', { exact: false }), last = page.getByText('The operator gives no date', { exact: false });
    const bar = page.frameLocator('iframe[title="Model-authored interactive scene"]').getByText('41 ships', { exact: true });
    // The drawing comes last, so what stands on the screen now is what stays there.
    await expect(bar).toBeVisible();
    await expect(first).toBeInViewport(); await expect(last).toBeInViewport();
    const [above, drawing, below] = [(await first.boundingBox())!, (await page.locator('iframe[title="Model-authored interactive scene"]').boundingBox())!, (await last.boundingBox())!];
    expect(above.y + above.height, 'the words come first').toBeLessThanOrEqual(drawing.y);
    expect(drawing.y + drawing.height, 'and go on below the drawing').toBeLessThanOrEqual(below.y + 1);
    await expect(page.getByRole('button', { name: 'Dock research sidebar', exact: true }), 'one way back').toHaveCount(1);
    for (const name of ['Back to feature', 'Conversation', 'Visual view', 'Code']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`full-view-${width}.png`) });
  });
}
