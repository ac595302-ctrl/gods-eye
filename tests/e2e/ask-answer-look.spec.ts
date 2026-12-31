import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** An answer with a table, drawings and sources reads well at every width (owner, 22 Dec 2026): words in a drawing keep a
 * readable size docked and in the full view, one source title of any length stands whole, and nothing moves sideways. */
const sources = [
  { title: 'Harbour strike ends', author: 'Fixture Desk' },
  { title: 'Two unions accept the operator’s offer after nine days of closed berths and night talks in the port office', author: 'Fixture Wire' },
  { title: 'What the agreement says about pay, night shifts and the new crane team, which parts the operator still disputes, and why the smaller of the two unions will ask its members again before the end of January', author: 'Fixture Review' },
  { title: 'Ship traffic at the outer anchorage, counted each morning', author: 'Fixture Data' },
].map((item, index) => ({ id: `C${index + 1}`, provider: 'news', remoteId: `fixture-${index + 1}`, url: `https://example.test/${index + 1}`, date: '2026-12-2' + index, ...item }));
const bars = `return {state:{},html:\`<h3>Ships that waited each morning, 18 to 22 December</h3><div class="ge-bars"><div><span>Friday</span><i style="width:100%"></i><b>41 ships</b></div><div><span>Monday</span><i style="width:63%"></i><b>26 ships</b></div><div><span>Tuesday, first day after the vote</span><i style="width:22%;background:var(--second)"></i><b>9 ships</b></div></div>\`};`;
const wide = `<svg viewBox="0 0 680 240"><line x1="40" y1="200" x2="660" y2="200" stroke="var(--line)"/><path d="M40 60L195 80L350 120L505 150L660 180" fill="none" stroke="#2fb58f" stroke-width="3"/><text x="40" y="40" font-size="13" fill="var(--ink-2)">41 on Friday</text><text x="560" y="165" font-size="13" fill="var(--ink-2)">9 on Tuesday</text><text x="40" y="222" font-size="13" fill="var(--ink-3)">18 December</text><text x="590" y="222" font-size="13" fill="var(--ink-3)">22 December</text></svg>`;
const answer = `The strike is over: both unions accepted the offer on Monday night, and the first ships went in on Tuesday morning [C1][C2]. The larger union has signed; the smaller one asks its members again in January, so a second stop is possible but not likely [C3].

\`\`\`godseye-scene
${bars}
\`\`\`

The terms differ from the offer of 12 December in three places:

| Point | First offer | Agreement | Still open |
|---|---|---|---|
| Pay | 3.1% for two years | 4.4% in the first year, then 2.5% | No |
| Night shifts | No change | At most two in a row | The start date |
| Crane team | One team less | Four teams until 2028 | The operator disputes the number |

\`\`\`svg
${wide}
\`\`\`

The operator gives no date for the return to the normal timetable [C4]. The next sign is the count at the outer anchorage on Thursday.`;

async function ask(page: Page, look: 'blue' | 'dark', width: number, height: number, full: boolean) {
  await page.addInitScript(look => { if (look === 'dark') localStorage.setItem('ge-app-look', 'dark'); }, look);
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (/(?:scene|artifact)-frame\.html$/.test(url.pathname)) return route.continue();
    if (url.pathname.endsWith('/feed/run')) return route.fulfill({ contentType: 'application/x-ndjson', body: [...sources.map(citation => ({ type: 'citation', citation })), { type: 'completed', runId: 'look', state: 'completed', answer }].map(item => JSON.stringify(item)).join('\n') + '\n' });
    return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } }, projects: [], conversations: [], text: '', enabled: false } });
  });
  await page.setViewportSize({ width, height });
  await page.goto('/tests/e2e/fixtures/feed-research.html');
  await page.getByRole('button', { name: 'Toggle Ask Feed', exact: true }).click();
  if (full) await page.getByRole('button', { name: 'Expand research chat', exact: true }).click();
  await page.getByRole('textbox', { name: 'Research question' }).fill('Show me how the harbour strike ended and what it means for ships');
  await page.getByRole('button', { name: 'Run research', exact: true }).click();
  await expect(page.getByText('The strike is over', { exact: false })).toBeVisible();
}

for (const [name, look, width, height, full] of [['docked', 'blue', 1440, 900, false], ['full view', 'blue', 1440, 900, true], ['full view, small window', 'dark', 1000, 650, true], ['narrow', 'dark', 420, 800, true]] as const) {
  test(`an answer with a table, drawings and sources: ${name}`, async ({ page }, info) => {
    await ask(page, look, width, height, full);
    const file = (part: string) => info.outputPath(`${name.replace(/\W+/g, '-')}-${part}.png`);
    const drawings = page.locator('iframe[title="Model-authored interactive scene"]');
    await expect(drawings.first()).toBeVisible();
    await page.screenshot({ path: file('start') });
    for (let index = 0; index < await drawings.count(); index += 1) {
      await drawings.nth(index).scrollIntoViewIfNeeded();
      const frame = page.frameLocator('iframe[title="Model-authored interactive scene"]').nth(index);
      await expect(frame.locator('#scene *').first()).toBeAttached();
      const read = await frame.locator('body').evaluate(body => ({
        small: [...body.querySelectorAll('span,b,h3,p,text,button')].filter(node => node.textContent!.trim()).map(node => {
          const scale = node instanceof SVGGraphicsElement ? node.getScreenCTM()!.a : 1;
          return { text: node.textContent!.trim().slice(0, 30), size: Math.round(parseFloat(getComputedStyle(node).fontSize) * scale * 10) / 10 };
        }).filter(item => item.size < 11.5 || item.size > 24),
        sideways: document.documentElement.scrollWidth - window.innerWidth,
      }));
      expect(read, `drawing ${index + 1}`).toEqual({ small: [], sideways: 0 });
      await page.screenshot({ path: file(`drawing-${index + 1}`) });
    }
    if (full) await expect(page.getByText('The strike is over', { exact: false }), 'the full view keeps the words').toBeAttached();
    const open = page.getByRole('button', { name: '4 sources', exact: true });
    if (await open.count()) { await open.first().scrollIntoViewIfNeeded(); await open.first().click(); }
    for (const source of sources) await expect(page.getByText(source.title, { exact: true }).last()).toBeVisible();
    await page.getByText(sources[2].title, { exact: true }).last().scrollIntoViewIfNeeded();
    const cut = await page.getByText(sources[2].title, { exact: true }).last().evaluate(node => { const row = node.closest('li') || node; return node.scrollWidth > node.clientWidth + 1 || row.scrollHeight > row.clientHeight + 1; });
    expect(cut, 'a long source title stands whole').toBe(false);
    await page.screenshot({ path: file('sources') });
  });
}

/** The same answer in the app itself, beside a feed with photos: pictures of the start, the answer and the full view for a
 * person to judge in both looks. SYNTHETIC: invented headlines under real publisher names, the photos are the app's own art. */
const ART = ['water', 'delta', 'city', 'junction', 'newsprint', 'receiver', 'wing', 'leaves'];
const PRESS = [['Reuters', 'reuters.com', 'center'], ['BBC News', 'bbc.com', 'lean-left'], ['AP', 'apnews.com', 'center'], ['The Wall Street Journal', 'wsj.com', 'lean-right']] as const;
const HEADLINES = ['Port cities agree on a shared plan for higher tides', 'Farmers near the delta plant earlier as the rains move', 'City closes its centre to cars on the first Sunday of each month', 'A night train returns to the mountain line after thirty years', 'Library finds a lost atlas between two garden books', 'Observatory hears a repeating signal from a quiet star', 'Engineers test a longer wing for quieter regional flights', 'Hospitals share one record system from January'];
const stories = Array.from({ length: 16 }, (_, index) => {
  const [name, host, biasRating] = PRESS[index % PRESS.length], url = `https://${host}/ask/${index}`;
  return { id: `ask-${index}`, title: HEADLINES[index % 8] + (index > 7 ? ': what we know' : ''), contentSnippet: 'The first contracts are due in March, and the lowest streets come first. Two towns ask who pays for the part that the plan leaves out.', link: url, url, source: name, publisherDisplayName: name, publisherResolution: 'registered-feed', sourceId: `ask-${index % 4}`, provider: 'configured-feed', pubDate: new Date(Date.now() - index * 2_800_000).toISOString(), image: `/look-photo-${index % ART.length}.avif`, category: 'WORLD', biasRating, factualityRating: 'high', language: 'en', tags: ['Harbours'] };
});
async function app(page: Page, look: 'blue' | 'dark') {
  await page.addInitScript(look => { if (look === 'dark') localStorage.setItem('ge-app-look', 'dark'); }, look);
  await page.route('**/look-photo-*.avif', route => route.fulfill({ contentType: 'image/avif', body: readFileSync(path.join(process.cwd(), 'public/art', `${ART[Number(/photo-(\d+)/.exec(route.request().url())![1])]}.avif`)) }));
  await page.route('**/api/**', route => {
    const at = new URL(route.request().url()).pathname;
    if (!at.startsWith('/api/') || /(?:scene|artifact)-frame\.html$/.test(at)) return route.fallback();
    if (at === '/api/news/feed') return route.fulfill({ json: { articles: stories, analysis: { sourceMix: {}, factualityMix: {}, clusters: [], blindSpots: [], ownershipInsights: [], generatedAt: new Date().toISOString() }, generatedAt: new Date().toISOString(), pagination: { hasMore: false, imagesEnriched: true, page: 0, pageSize: 36 } } });
    if (at.endsWith('/feed/run')) return route.fulfill({ contentType: 'application/x-ndjson', body: [...sources.map(citation => ({ type: 'citation', citation })), { type: 'completed', runId: 'look', state: 'completed', answer }].map(item => JSON.stringify(item)).join('\n') + '\n' });
    if (at.endsWith('/research/engines')) return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low', 'medium'], defaultEffort: 'medium' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } } } });
    if (at.startsWith('/api/news/publisher-mark/')) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ json: { items: [], articles: [], reports: [], sources: [], engines: [], providers: [], keys: [], conversations: [], projects: [], topics: [], text: '', enabled: false } });
  });
}
test.describe('in the app', () => {
  test.use({ deviceScaleFactor: 3 });
  for (const look of ['blue', 'dark'] as const) for (const [width, height] of [[1440, 900], [1000, 650]] as const) {
    test(`the start, an answer beside the feed and the full view, ${look}, ${width}`, async ({ page }, info) => {
      const shoot = async (name: string) => {
        await page.mouse.move(2, 2);
        await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].filter(image => !image.complete).map(image => new Promise(done => { image.onload = image.onerror = done; setTimeout(done, 2_000); }))); });
        await page.waitForTimeout(500); await page.screenshot({ path: info.outputPath(`${look}-${width}-${name}.jpg`), type: 'jpeg', quality: 94 });
      };
      await app(page, look); await page.setViewportSize({ width, height }); await page.goto('/dashboard/global-feed');
      await page.getByRole('navigation', { name: 'Global Feed sections' }).getByRole('button', { name: 'Live Feed', exact: true }).click();
      await expect(page.locator('.global-article-card').first()).toBeVisible();
      await page.locator('.feed-ask-button').click(); const pane = page.locator('#ask-feed-pane');
      await expect(pane).toHaveAttribute('data-open', 'true'); await expect(pane.getByRole('textbox', { name: 'Research question' })).toBeVisible();
      await page.waitForTimeout(700); await shoot('start');
      await pane.getByRole('textbox', { name: 'Research question' }).fill('How did the harbour strike end, and what does it mean for ships?');
      await pane.getByRole('button', { name: 'Run research', exact: true }).click();
      const first = page.getByText('The strike is over', { exact: false }), drawing = page.locator('iframe[title="Model-authored interactive scene"]').first();
      await expect(first).toBeVisible(); await expect(drawing).toBeVisible();
      await expect(page.getByRole('region', { name: 'Goal of this chat' }), 'a goal that cannot be read is not mentioned').toHaveCount(0);
      await first.scrollIntoViewIfNeeded(); await shoot('answer');
      await page.getByRole('button', { name: 'Expand research chat', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Dock research sidebar', exact: true })).toHaveCount(1);
      await first.scrollIntoViewIfNeeded(); await expect(first).toBeInViewport(); await expect(drawing).toBeVisible();
      await shoot('full');
      await page.getByTestId('sidebar-toggle').click(); await page.waitForTimeout(400); await shoot('full-sidebar-folded');
    });
    test(`the start of Intel Search, ${look}, ${width}`, async ({ page }, info) => {
      await app(page, look); await page.setViewportSize({ width, height }); await page.goto('/dashboard/intel-search');
      await expect(page.getByRole('textbox', { name: 'Research question' })).toBeVisible(); await page.waitForTimeout(700); await page.mouse.move(2, 2);
      await page.screenshot({ path: info.outputPath(`${look}-${width}-intel-start.jpg`), type: 'jpeg', quality: 94 });
    });
  }
});
