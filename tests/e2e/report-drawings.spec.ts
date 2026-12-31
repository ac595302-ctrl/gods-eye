import { expect, test, type Page } from '@playwright/test';
import JSZip from 'jszip';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scriptStudioAi } from './helpers/studioAiFixture';
import { CHANGE_DRAWING, PITCH_DRAWING, PLAYER_REPORT, SEASON_DRAWING } from './fixtures/reportDrawings';

/** AI Assist draws in a report (25 Dec 2026): the panel, its one-row message field, a drawing in its change card, and the
 * same drawing in the report. The model is a scripted stand-in; the player and every value are made up. */
const SHOTS = process.env.SHEET_SHOTS_DIR || '';
const snap = async (page: Page, name: string) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };
const drawer = (page: Page) => page.getByRole('complementary', { name: 'AI Assist preview' });

async function open(page: Page, changes: unknown[]) {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addLocatorHandler(page.locator('.app-notification-stack .app-notification-dismiss').first(), async button => { await button.click({ timeout: 2_000 }).catch(() => undefined); });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname)) return route.abort();
    if (url.pathname.endsWith('/research/engines')) return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'GPT-6.3-Astra', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }] }], scope: 'operator' } });
    if (url.pathname.includes('/research/preferences/')) return route.fulfill({ json: { text: '', enabled: false } });
    if (url.pathname.endsWith('/research/conversations')) return route.fulfill({ json: { projects: [], conversations: [] } });
    return route.continue();
  });
  await scriptStudioAi(page, { answers: { report: { summary: 'Draws the seasons again and adds two drawings.', changes } } });
  await page.setViewportSize({ width: Number(process.env.SHOT_WIDTH) || 1440, height: 900 });
  await page.goto('/dashboard/report-studio');
  await page.getByLabel('Import report JSON').setInputFiles({ name: 'report.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PLAYER_REPORT)) });
  await expect(page.locator('.studio-document .research-amounts, .studio-document .research-course').first()).toBeVisible({ timeout: 20_000 });
  if (process.env.SHOT_DARK) await page.evaluate(() => document.documentElement.classList.add('theme-dark'));
  return errors;
}

test('AI Assist draws an older visual again, adds drawings, and shows each one before it goes in', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page, [
    { kind: 'drawing', replaces: 'V1', title: 'Output and minutes by season', code: SEASON_DRAWING },
    { kind: 'drawing', section: 3, at: 'start', title: 'Where the touches were', code: PITCH_DRAWING },
    { kind: 'drawing', section: 4, at: 'end', title: 'Rank among wingers', code: CHANGE_DRAWING },
    { kind: 'drawing', section: 4, title: 'A program with an error', code: 'return {html:' },
  ]);
  await page.locator('.studio-document [data-report-section]').nth(1).scrollIntoViewIfNeeded();
  await snap(page, '01-older-visual');
  await page.locator('.studio-read-bar').getByRole('button', { name: 'AI Assist' }).click();
  const starts = drawer(page).getByRole('region', { name: 'Suggestions' });
  await expect(starts.getByRole('button', { name: 'Redraw the older visual in this report' })).toBeVisible();
  await expect(starts.getByRole('button', { name: /Draw the figures in “Rank in the league”/ })).toContainText('no drawing');
  // Web, model and send stand in one row directly under the words.
  const middle = async (name: string) => { const box = (await drawer(page).getByRole('button', { name, exact: true }).boundingBox())!; return box.y + box.height / 2; };
  const web = await middle('Web'), model = await middle('Model and reasoning'), send = await middle('Preview');
  expect(Math.abs(web - model)).toBeLessThan(3); expect(Math.abs(send - model)).toBeLessThan(3);
  await expect(page.locator('.studio-reading-followup')).toBeHidden();
  await snap(page, '02-assist');

  await starts.getByRole('button', { name: 'Redraw the older visual in this report' }).click();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ai-change-row')).toHaveCount(3, { timeout: 10_000 });
  await expect(drawer(page).locator('.ge-ai-summary')).toContainText('One drawing was left out: “A program with an error”: its program has an error.');
  // Each frame paints when it is on the screen.
  for (let index = 2; index >= 0; index--) {
    const card = drawer(page).locator('.ge-ai-card').nth(index);
    await expect(async () => {
      await card.locator('.ge-ai-drawing').evaluate(element => element.scrollIntoView({ block: 'center' }));
      await expect(card.locator('.ask-scene-canvas[data-built="true"]')).toHaveCount(1, { timeout: 1_500 });
    }).toPass({ timeout: 20_000 });
    await snap(page, `03-change-${index + 1}`);
  }
  await expect(drawer(page).locator('.ge-ai-drawing-note').first()).toContainText('Not stated in the report');

  await page.getByRole('button', { name: 'Apply 3 changes', exact: true }).click();
  await expect(page.locator('.studio-document .research-course, .studio-document .research-amounts')).toHaveCount(0);
  const chapters = page.locator('.studio-document [data-report-section]');
  for (const [index, name] of [[1, '04-seasons'], [2, '05-pitch'], [3, '06-rank']] as const) {
    await chapters.nth(index).scrollIntoViewIfNeeded();
    await chapters.nth(index).evaluate(element => element.scrollIntoView({ block: 'start' }));
    await expect(chapters.nth(index).locator('.ask-scene-canvas[data-built="true"]')).toHaveCount(1, { timeout: 20_000 });
    await page.waitForTimeout(250);
    await snap(page, name);
  }
  expect(errors).toEqual([]);
});

test('the files of a report hold its drawings as pictures, not their code', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page, []);
  const drawnReport = { ...PLAYER_REPORT, id: '0e6f7c55-2a94-4f0b-8d27-9b1f3c5a7e60', title: 'A young winger with drawings (test data)', answer: PLAYER_REPORT.answer
    .replace(/```godseye-ui[\s\S]*?```/, () => '```godseye-scene\n' + SEASON_DRAWING.trim() + '\n```')
    .replace('## Rank in the league', () => '```godseye-scene\n' + PITCH_DRAWING.trim() + '\n```\n\n## Rank in the league') + '\n```godseye-scene\n' + CHANGE_DRAWING.trim() + '\n```\n' };
  await page.getByLabel('Import report JSON').setInputFiles({ name: 'drawn.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(drawnReport)) });
  await expect(page.locator('.studio-tab-panel:not([hidden]) .studio-document h1')).toContainText('with drawings', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const share = page.getByRole('complementary', { name: 'Share report' });
  const file = async (name: string, extension: string) => {
    const waiting = page.waitForEvent('download', { timeout: 25_000 });
    await share.getByRole('button', { name, exact: true }).click();
    const path = SHOTS ? join(SHOTS, `report.${extension}`) : test.info().outputPath(`report.${extension}`);
    await (await waiting).saveAs(path); return readFileSync(path);
  };
  const word = await JSZip.loadAsync(await file('Word', 'docx'));
  expect(Object.keys(word.files).filter(name => /^word\/media\/.+\.png$/.test(name))).toHaveLength(3);
  const words = await word.file('word/document.xml')!.async('string');
  expect(words.match(/<w:drawing>/g)).toHaveLength(3); expect(words).not.toContain('data.width');
  const slides = await JSZip.loadAsync(await file('PowerPoint', 'pptx'));
  expect(Object.keys(slides.files).filter(name => /^ppt\/media\/.+\.png$/.test(name))).toHaveLength(3);
  const pdf = (await file('PDF', 'pdf')).toString('latin1');
  expect(pdf.match(/\/Subtype \/Image/g)!.length).toBeGreaterThanOrEqual(3);
  const web = (await file('Download web page', 'html')).toString('utf8');
  expect(web.match(/<figure><img src="data:image\/png;base64,/g)).toHaveLength(3); expect(web).not.toContain('data.width');
  expect(errors).toEqual([]);
});
