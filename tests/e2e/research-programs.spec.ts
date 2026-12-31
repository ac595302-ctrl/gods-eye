import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';

// A program that an answer's model wrote runs in this window, in a locked frame (26 Dec 2026). The page stands in for the
// server: it hands out five programs and keeps what the window sends back. Expected values were worked out by hand.
const id = (at: number) => `00000000-0000-4000-8000-00000000000${at}`;
const data = { C1: { market: {symbol:'TEST',exchangeTimezone:'UTC',basis:'provider_close'}, columns: ['date', 'close', 'volume'], rows: '2026-01-02,10.5,100\n2026-01-05,11,\n2026-01-06,12.25,300' }, C2: { text: 'four words of text' } };
const PROGRAMS: Record<string, { code: string; seconds: number }> = {
  [id(1)]: { seconds: 5, code: 'print(data.C1.length, data.C1[1].close + data.C1[2].close, data.C1[1].volume, data.C1[0].date); print(data.C1.market.symbol, data.C1.market.exchangeTimezone, data.C1.market.basis, Object.keys(data.C1).length); print(2n ** 127n - 1n); console.log({ big: 5n, map: new Map([[1, 2]]) }); return data.C2.split(" ").length;' },
  [id(2)]: { seconds: 1, code: 'print("started"); let n = 0; while (true) n++;' },
  [id(3)]: { seconds: 5, code: `for (const [name, run] of Object.entries({ api: () => fetch('/api/health'), web: () => fetch('https://example.test/'), load: async () => importScripts('https://example.test/a.js'), socket: () => new Promise((done, fail) => { const s = new WebSocket('wss://example.test/'); s.onopen = done; s.onerror = () => fail({ name: 'blocked' }); }) }))
    await run().then(() => print(name, 'WAS ALLOWED'), () => print(name, 'refused')); print(typeof Worker, typeof document, typeof localStorage);` },
  [id(4)]: { seconds: 5, code: 'print("before"); null.x;' },
  [id(5)]: { seconds: 5, code: 'for (let i = 0; i < 5000; i++) print("line", i);' },
};
const shown = { code: 'const rows = data.C1;\nlet wins = 0;\nfor (const row of rows) if (row.close > 11) wins++;\nprint("Sessions", rows.length, "above 11:", wins);', output: 'Sessions 3 above 11: 1', ms: 41 };

test('programs run in a locked frame, keep what they wrote at their time limit, and the step shows them whole', async ({ page }) => {
  const results: Record<string, { output: string; ms: number; error?: string; stopped?: boolean }> = {}, outside: string[] = []; let asked: Record<string, unknown> = {};
  page.on('request', request => { if (/example\.test|\/api\/health/.test(request.url())) outside.push(request.url()); });
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url()), program = /\/research\/programs\/([^/]+)(\/take)?$/.exec(url.pathname);
    if (program?.[2]) return route.fulfill({ json: { id: program[1], purpose: 'Check', data, ...PROGRAMS[program[1]] } });
    if (program) { results[program[1]] = route.request().postDataJSON(); return route.fulfill({ json: { received: true } }); }
    if (url.pathname.endsWith('/feed/run')) { asked = route.request().postDataJSON(); return route.fulfill({ contentType: 'application/x-ndjson', body: [
      ...Object.keys(PROGRAMS).map(at => ({ type: 'program', program: { id: at, purpose: 'Check' } })),
      { type: 'trace', trace: { id: 'T1', tool: 'run_program', summary: 'Ran a program: how often the close was above 11', state: 'completed', program: shown } },
      { type: 'completed', runId: 'programs-1', state: 'completed', answer: 'The app ran a program over 3 sessions: 1 closed above 11.' }].map(line => JSON.stringify(line)).join('\n') + '\n' }); }
    return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low'] }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } }, projects: [], conversations: [], text: '', enabled: false } });
  });
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.goto('/tests/e2e/fixtures/feed-research.html');
  await page.getByRole('button', { name: 'Toggle Ask Feed', exact: true }).click(); await page.getByRole('button', { name: 'Expand research chat', exact: true }).click();
  await page.getByRole('textbox', { name: 'Research question' }).fill('How often was the close above 11?'); await page.getByRole('button', { name: 'Run research', exact: true }).click();
  await expect.poll(() => Object.keys(results).length, { timeout: 20_000 }).toBe(5);
  expect(asked.programs).toBe(true);
  expect(results[id(1)]).toMatchObject({ output: '3 23.25 null 2026-01-02\nTEST UTC provider_close 3\n170141183460469231731687303715884105727\n{"big":"5","map":[[1,2]]}\n4' }); expect(results[id(1)].error).toBeUndefined();
  expect(results[id(2)]).toMatchObject({ output: 'started', stopped: true }); expect(results[id(2)].ms).toBeGreaterThanOrEqual(1000); expect(results[id(2)].ms).toBeLessThan(4000);
  expect(results[id(3)].output).toBe('api refused\nweb refused\nload refused\nsocket refused\nundefined undefined undefined'); expect(outside).toEqual([]);
  expect(results[id(4)].output).toBe('before'); expect(results[id(4)].error).toMatch(/null/);
  expect(results[id(5)].output).toMatch(/^line 0\nline 1\n[\s\S]*the rest is not shown\)$/); expect(results[id(5)].output.length).toBeLessThan(8200);
  await expect(page.locator('iframe[title="Program of an answer"]')).toHaveCount(0);

  // The step: the program and what it said, whole, in both looks.
  await page.getByRole('button', { name: /step/ }).first().click();
  const steps = page.getByText('Steps · 1'); if (await steps.count()) await steps.click();
  const receipt = page.locator('.research-program').first();
  await expect(receipt.locator('pre').first()).toHaveText(shown.output); await expect(receipt.locator('pre').last()).toHaveText(shown.code);
  if (process.env.GE_SHOTS) { mkdirSync(process.env.GE_SHOTS, { recursive: true });
    for (const dark of [false, true]) { await page.evaluate(on => document.documentElement.classList.toggle('theme-dark', on), dark); await receipt.scrollIntoViewIfNeeded(); await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.GE_SHOTS}/program-${dark ? 'dark' : 'blue'}.png` }); } }
});
