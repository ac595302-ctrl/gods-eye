import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { appendFileSync, writeFileSync } from 'node:fs';
import { keepStrips, openingDetail, openingHead, openingRow, recordOpening, serverReloads, type OpeningResult } from './helpers/openingRecorder';

/** Every feature opens with one picture (owner, 22 Dec 2026: "No flickering, no stuttering ... make sure everything loads in
 * instantly"): no part that appears and goes, no part that moves after it was drawn, no repainted background.
 *
 * Each group runs in the blue look with the sidebar open and in the dark look with the sidebar folded, under a minute each:
 *   OPENING_SIZE=1111x722 (the owner's window at the app's 0.9 zoom) OPENING_LOOK=blue|dark OPENING_RAIL=open|folded (only this one)
 *   OPENING_COLD=1 (the code is not read before)   OPENING_ONLY=notepad,intel-search   OPENING_TABLE=<file> (adds the table there)   OPENING_REPORT=1 (measures, no limits) */
const [width, height] = (process.env.OPENING_SIZE || '1111x722').split('x').map(Number);
type State = { look: 'blue' | 'dark'; folded: boolean };
const STATES: State[] = process.env.OPENING_LOOK || process.env.OPENING_RAIL
  ? [{ look: process.env.OPENING_LOOK === 'dark' ? 'dark' : 'blue', folded: process.env.OPENING_RAIL === 'folded' }]
  : [{ look: 'blue', folded: false }, { look: 'dark', folded: true }];
const named = ({ look, folded }: State) => `${look}, sidebar ${folded ? 'folded' : 'open'}`;
const only = process.env.OPENING_ONLY?.split(',');
const GROUPS = {
  'home and research': ['notepad', 'intel-search', 'dashboard', 'lens', 'predictions', 'alerts'],
  'feed and desk': ['global-feed', 'alco', 'analytics', 'report-studio', 'files'],
  'tools and maps': ['echo', 'recycle-bin', 'flash-wire', 'tools', 'neural-map', 'world-map'],
};
/** The owner named these; their first painted pictures are always kept to look at. */
const LOOKED_AT = ['notepad', 'intel-search', 'world-map'];
/** A layout shift over this is seen; the browser's own "good" limit is ten times higher. */
const SHIFT = 0.01;

test.use({ viewport: { width, height } });
test.describe.configure({ timeout: 120_000 });

const notes = [
  { id: 'note_1', kind: 'note', title: 'Port strike: who confirms the end date', body: 'Two unions named Friday. The operator gave no date.\nAsk for the written agreement.', tags: ['ports', 'labour'], attachments: [], sourceRefs: [], pinned: true, completed: false, createdAt: 1766100000000, updatedAt: 1766300000000 },
  { id: 'note_2', kind: 'goal', title: 'Compare the three grain forecasts', body: 'Same crop year, same unit.', tags: ['grain'], attachments: [], sourceRefs: [], pinned: false, completed: false, createdAt: 1766000000000, updatedAt: 1766200000000 },
  { id: 'note_3', kind: 'note', title: 'Questions for the harbour call', body: 'Which berths are closed?', tags: [], attachments: [], sourceRefs: [], pinned: false, completed: false, createdAt: 1765900000000, updatedAt: 1766100000000 },
];

/** SYNTHETIC market answers, 120 ms after they are asked for: what a section shows does not depend on this computer's speed
 * or on an outside source. */
async function answerMarkets(page: Page) {
  const later = () => new Promise(done => setTimeout(done, 120)), day = 86_400;
  await page.route('**/api/alco/market/quotes**', async route => {
    const symbols = (new URL(route.request().url()).searchParams.get('symbols') || '').split(',').filter(Boolean); await later();
    await route.fulfill({ json: Object.fromEntries(symbols.map((symbol, index) => [symbol, { c: 120 + index, d: 1.25, dp: 1.02, h: 124 + index, l: 118 + index, o: 119 + index, pc: 118.75 + index, v: 1_000_000, name: `Test company ${symbol}`, provider: 'Test source', sourceQuality: 'delayed', delayed: true }])) });
  });
  await page.route(/\/api\/chart\?/, async route => {
    const url = new URL(route.request().url()), to = Number(url.searchParams.get('to')), from = Number(url.searchParams.get('from')), step = url.searchParams.get('resolution') === 'D' ? day : 300;
    const t = Array.from({ length: Math.min(900, Math.floor((to - from) / step)) }, (_, index) => Math.floor(from / step) * step + index * step), at = (index: number) => 100 + Math.sin(index / 9) * 8; await later();
    await route.fulfill({ json: { s: 'ok', source: 'Test price history', t, c: t.map((_, i) => at(i)), o: t.map((_, i) => at(i - 1)), h: t.map((_, i) => at(i) + 2), l: t.map((_, i) => at(i) - 2), v: t.map(() => 1_000) } });
  });
  await page.route('**/api/calendar/earnings**', async route => {
    const days = Array.from({ length: 12 }, (_, index) => new Date(Date.now() + index * day * 1000)).filter(at => at.getUTCDay() % 6).map(at => at.toISOString().slice(0, 10)); await later();
    await route.fulfill({ json: days.flatMap((date, index) => ['AAA', 'BBB', 'CCC'].map(name => ({ symbol: `${name}${index}`, name: `Test company ${name}${index}`, date, isoDate: date, source: 'Test earnings calendar' }))) });
  });
}

/** SYNTHETIC models: what the model buttons say does not depend on the engines of this computer. */
async function answerEngines(page: Page) {
  const model = (name: string) => ({ id: `synthetic-6.1-${name.toLowerCase()}`, name: `GPT-6.1 ${name}`, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' });
  await page.route('**/api/connectors/research/engines**', async route => { await new Promise(done => setTimeout(done, 40));
    await route.fulfill({ json: { scope: {}, engines: [{ id: 'codex', installed: true, authenticated: true, health: 'healthy', models: ['Terra', 'Sol'].map(model) }] } }); });
}
/** The app was used before: an earlier start left the words of its model buttons, and nothing else, for this one. */
async function earlierStart(page: Page, features: string[]) {
  const context = await page.context().browser()!.newContext({ viewport: { width, height }, baseURL: new URL(test.info().project.use.baseURL!).origin }), earlier = await context.newPage();
  await answerMarkets(earlier); await answerEngines(earlier); await earlier.goto('/dashboard/recycle-bin'); await expect(earlier.getByTestId('sidebar-settings')).toBeVisible();
  for (const feature of features) if (await earlier.getByTestId(`sidebar-nav-${feature}`).count()) { await press(earlier, feature); await earlier.waitForTimeout(700); }
  const words = await earlier.evaluate(() => localStorage.getItem('gods-eye:shown-models:v1') || '{}');
  await context.close();
  await page.addInitScript(words => { if (!localStorage.getItem('gods-eye:shown-models:v1')) localStorage.setItem('gods-eye:shown-models:v1', words); }, words);
}

async function start(page: Page, features: string[], { look, folded }: State) {
  // Global Feed also embeds Stock Desk. Isolate both the setup and measured visits.
  await answerMarkets(page); await answerEngines(page); await earlierStart(page, features);
  if (!reloadsOf.has(page)) reloadsOf.set(page, serverReloads(page));
  await page.addInitScript(([look, notes]) => {
    if (look === 'dark') localStorage.setItem('ge-app-look', 'dark');
    if (!localStorage.getItem('gods-eye-notepad-store')) localStorage.setItem('gods-eye-notepad-store', JSON.stringify({ state: { notes, activeNoteId: 'note_1' }, version: 2 }));
  }, [look, notes] as const);
  await page.goto(features[0] === 'dashboard' ? '/dashboard/recycle-bin' : '/dashboard');
  await expect(page.getByTestId('sidebar-settings')).toBeVisible();
  if (folded) await page.getByTestId('sidebar-toggle').click();
  await page.waitForTimeout(2_000);
  // The packaged app reads each feature's code from its own disk in some tens of ms; the test server compiles hundreds of
  // files at a first request. The code is read here, so a first visit shows how the feature itself comes, without its data.
  if (!process.env.OPENING_COLD) await page.evaluate(async features => {
    const { preloadRouteModule } = await import(/* @vite-ignore */ String('/src/platform/navigation/routePreloader.ts'));
    for (const feature of features) await preloadRouteModule(feature).catch(() => undefined);
  }, [...features, 'recycle-bin', 'notepad']);
  await page.waitForTimeout(500);
}

const reloadsOf = new WeakMap<Page, () => number>();
/** One opening. When the development server reloaded the page in the middle of it, the opening is measured again. */
async function open(page: Page, client: CDPSession, feature: string, visit: string, away: string, ms: number): Promise<OpeningResult> {
  const reloads = reloadsOf.get(page)!;
  for (let left = 2; ; left -= 1) {
    const before = reloads();
    try { const result = await recordOpening(page, client, feature, visit, () => press(page, feature), ms); if (reloads() === before) return result; }
    catch (error) { if (reloads() === before) throw error; }
    if (!left) throw new Error(`${feature}: the development server reloaded the page three times.`);
    console.log(`(the development server reloaded the page: ${feature}, ${visit}, is measured again)`);
    await expect(page.getByTestId('sidebar-settings')).toBeVisible(); await page.waitForTimeout(1_500);
    await press(page, away); await page.waitForTimeout(500);
  }
}

/** The pointer comes to the row and presses it, as a person does; the app reads the code when the pointer arrives. */
async function press(page: Page, feature: string) {
  const row = page.getByTestId(`sidebar-nav-${feature}`);
  await row.scrollIntoViewIfNeeded();
  const box = (await row.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(90);
  await page.mouse.down(); await page.mouse.up();
}

/** Prints the table, keeps it, and holds each opening to the limits. A section keeps the header above it, so a part of the
 * section before is not a part that came and went. */
function report(results: OpeningResult[], file: string, sections: boolean, state: State, late = false) {
  const table = [openingHead, ...results.map(openingRow)].join('\n'), detail = results.map(result => `${result.feature}, ${result.visit}\n${openingDetail(result) || '  nothing moved'}\n  painted at ${result.earlyTimes.join(', ')} ms`).join('\n');
  console.log(`\n${table}\n\n${detail}`);
  writeFileSync(file, `${table}\n\n${detail}\n`);
  if (process.env.OPENING_TABLE) appendFileSync(process.env.OPENING_TABLE, `\n${width}x${height} ${named(state)}${sections ? ', sections' : ''}\n${table}\n\n${detail}\n`);
  if (process.env.OPENING_REPORT) return;
  for (const result of results) {
    expect.soft(result.shift, `${result.feature} (${result.visit}): layout shift after the first picture`).toBeLessThan(SHIFT);
    if (!sections) expect.soft(result.roots, `${result.feature} (${result.visit}): the screen was mounted again`).toBe(0);
    // Before a late first answer a feature may say that it waits; after a visit it has nothing to wait for.
    expect.soft(result.flashes.filter(flash => flash.box[2] * flash.box[3] > 2_000 && !(late && result.visit === 'first' && flash.waits)).map(flash => `${flash.part} ${flash.from}-${flash.to} ms`), `${result.feature} (${result.visit}): parts that appeared and went`).toEqual([]);
  }
}

for (const state of STATES) for (const [group, features] of Object.entries(GROUPS)) {
  const chosen = features.filter(feature => !only || only.includes(feature));
  if (!chosen.length) continue;
  test(`opening ${group} shows one picture that stays (${named(state)})`, async ({ page }, info) => {
    await start(page, chosen, state);
    const client = await page.context().newCDPSession(page), results: OpeningResult[] = [];
    for (const feature of chosen) {
      if (!await page.getByTestId(`sidebar-nav-${feature}`).count()) { console.log(`(no sidebar row for ${feature})`); continue; }
      const away = feature === 'recycle-bin' || feature === 'dashboard' ? 'notepad' : 'recycle-bin';
      // An opening starts from another feature, also when the one before left this one on the screen.
      await press(page, away); await page.waitForTimeout(500);
      for (const [visit, ms] of [['first', 2_500], ['again', 1_300]] as const) {
        const result = await open(page, client, feature, visit, away, ms);
        results.push(result);
        await keepStrips(result, info.outputPath(`${feature}-${visit}`), Boolean(only) || LOOKED_AT.includes(feature));
        await press(page, away); await page.waitForTimeout(500);
      }
    }
    report(results, info.outputPath('opening.md'), false, state);
  });
}

/** The same openings with every answer of the app held back by 700 ms: whether a part waits does not depend on the speed of
 * the computer that runs the test. The second visit has everything in its first frame although its answers come late. */
const HELD_MS = 700;
for (const [group, features] of Object.entries(GROUPS)) {
  const chosen = features.filter(feature => !only || only.includes(feature));
  if (!chosen.length) continue;
  test(`late answers move nothing in ${group}`, async ({ page }, info) => {
    test.setTimeout(180_000);
    await start(page, chosen, STATES[0]);
    await page.route('**/api/**', async route => { if (route.request().method() === 'GET') await new Promise(done => setTimeout(done, HELD_MS)); await route.fallback().catch(() => undefined); });
    const client = await page.context().newCDPSession(page), results: OpeningResult[] = [];
    for (const feature of chosen) {
      if (!await page.getByTestId(`sidebar-nav-${feature}`).count()) continue;
      const away = feature === 'recycle-bin' || feature === 'dashboard' ? 'notepad' : 'recycle-bin';
      await press(page, away); await page.waitForTimeout(500);
      for (const [visit, ms] of [['first', 4_000], ['again', 2_000]] as const) {
        const result = await open(page, client, feature, visit, away, ms);
        results.push(result);
        await keepStrips(result, info.outputPath(`late-${feature}-${visit}`), Boolean(only));
        await press(page, away); await page.waitForTimeout(500);
      }
    }
    report(results, info.outputPath('late.md'), false, STATES[0], true);
  });
}

/** The sections inside Global Feed and Stock Desk open by the same rules. */
const SECTIONS = {
  'global-feed': { path: '/dashboard/global-feed', nav: 'Global Feed sections' },
  alco: { path: '/dashboard/alco', nav: 'Stock Desk sections' },
};
for (const state of STATES) for (const [feature, { path, nav }] of Object.entries(SECTIONS)) {
  if (only && !only.includes(`${feature}-sections`)) continue;
  test(`the sections of ${feature} show one picture that stays (${named(state)})`, async ({ page }, info) => {
    await start(page, [feature], state);
    await page.goto(path);
    const bar = page.getByRole('navigation', { name: nav, exact: true });
    await expect(bar).toBeVisible();
    await page.waitForTimeout(1_500);
    const client = await page.context().newCDPSession(page), results: OpeningResult[] = [];
    const tab = (name: string) => bar.locator('button').filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) });
    // A section without room stands in the menu at the end of the row. The menu is opened before the measure.
    const more = bar.getByRole('button', { name: 'More sections' }), reach = async (name: string) => { if (await tab(name).count()) return; await more.click(); await expect(tab(name)).toBeVisible(); await page.waitForTimeout(200); };
    const go = async (name: string) => { expect(await tab(name).count(), `${name} stands in the row or in the open menu`).toBe(1); await tab(name).scrollIntoViewIfNeeded(); const box = (await tab(name).boundingBox())!; await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.waitForTimeout(90); await page.mouse.down(); await page.mouse.up(); };
    if (await more.count()) await more.click();
    const shown = (await bar.locator('button').allInnerTexts()).map(text => text.trim()).filter(Boolean);
    if (await more.count()) await page.keyboard.press('Escape');
    expect(shown.length).toBeGreaterThan(3);
    // Every section once, so its code is there; then away, then the measured visits.
    for (const name of shown) { await reach(name); await go(name); await page.waitForTimeout(700); }
    for (const [index, name] of shown.entries()) {
      const away = shown[(index + 1) % shown.length];
      await reach(away); await go(away); await page.waitForTimeout(500); await reach(name); await page.waitForTimeout(300);
      const result = await recordOpening(page, client, name, 'again', () => go(name), 1_300);
      results.push(result);
      const file = `${feature}-${name.toLowerCase().replaceAll(' ', '-')}`;
      await keepStrips(result, info.outputPath(file), Boolean(only));
    }
    report(results, info.outputPath('sections.md'), true, state);
  });
}
