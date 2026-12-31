import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { chromium, type Page } from '@playwright/test';
import { flowFixture } from './flowFixture';

/**
 * Workflows and automations for a person who tries it for the first time (22 Dec 2026): the real screen and
 * the app's own runner on SYNTHETIC stories, prices and model answers, in a browser that is driven over localhost with real mouse and key events.
 *
 *   node --import tsx tests/e2e/helpers/flowTester.ts <folder for pictures> <port>
 *   curl -s 'http://127.0.0.1:<port>/look'
 *
 * The app's fixture server starts by itself on FLOW_SERVER_PORT (3791) and stops with the tester that started it.
 */
const [, , folder = '/tmp/flow-tester', port = '3795'] = process.argv, serverPort = process.env.FLOW_SERVER_PORT || '3791', base = `http://127.0.0.1:${serverPort}`;
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
fs.mkdirSync(folder, { recursive: true });
const answers = () => fetch(`${base}/dashboard/tools`, { signal: AbortSignal.timeout(4_000) }).then(response => response.ok, () => false);
let server: ChildProcess | null = null;
if (!await answers()) {
  server = spawn(process.execPath, ['--import', 'tsx', 'scripts/startPlaywrightServer.mjs'], { env: { ...process.env, PORT: serverPort, DISABLE_HMR: 'true' }, stdio: 'ignore' });
  // It never outlives this tool, also when the browser cannot start.
  process.once('exit', () => server?.kill('SIGTERM'));
  for (let tries = 0; tries < 90 && !await answers(); tries += 1) await wait(1_000);
}
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
const look = process.env.FLOW_LOOK === 'blue' ? 'blue' as const : 'dark' as const;
let page: Page, errors: string[] = [], actions = 0, failNext = () => {};
async function fresh() {
  await page?.context().close().catch(() => undefined);
  // Each start is a first visit: no workflow of an earlier try is left.
  const { flows = [] } = await fetch(`${base}/api/tools/flows`).then(response => response.json()).catch(() => ({})) as { flows?: { id: string }[] };
  for (const flow of flows) await fetch(`${base}/api/tools/flows/${encodeURIComponent(flow.id)}`, { method: 'DELETE', headers: { Origin: base } }).catch(() => undefined);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // The TypeScript loader names inner functions with this helper; a page does not have it.
  await context.addInitScript('globalThis.__name = value => value');
  page = await context.newPage(); actions = 0;
  // The synthetic model takes some seconds, as a real one does.
  ({ errors, failNext } = await flowFixture(page, { look, wait: 6_000, runner: 'real', watchlist: ['AAPL', 'MSFT', 'NVDA', 'TSLA'] }));
  await page.goto(`${base}/dashboard/tools`);
  await page.getByRole('navigation', { name: 'Tactical Tools' }).getByRole('button', { name: 'Workflows and automations' }).click();
  await wait(900);
}
const list = () => page.evaluate(() => {
  const seen = (node: Element) => { const box = node.getBoundingClientRect(); return node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && box.width > 1 && box.height > 1 && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth; };
  const items = [...document.querySelectorAll<HTMLElement>('a[href],button,input,textarea,select,[role="switch"],[role="menuitemradio"]')].filter(seen).slice(0, 160);
  (globalThis as Record<string, unknown>).__items = items;
  return items.map((node, index) => `${index} ${node.getAttribute('role') || node.tagName.toLowerCase()} ${(node.getAttribute('aria-label') || node.innerText || (node as HTMLInputElement).placeholder || node.title || '').replace(/\s+/g, ' ').trim()}${(node as HTMLButtonElement).disabled ? ' (off)' : ''}${node.getAttribute('aria-checked') === 'true' ? ' (on)' : ''}`).join('\n');
});
const shot = async (name = 'now') => { const file = `${folder}/${name.replace(/[^a-z0-9-]/gi, '')}.png`; await page.screenshot({ path: file }); return file; };
const at = async (ask: URLSearchParams): Promise<[number, number]> => {
  if (!ask.has('n')) return [Number(ask.get('x')), Number(ask.get('y'))];
  const spot = await page.evaluate(index => { const node = (globalThis as unknown as { __items?: HTMLElement[] }).__items?.[index]; if (!node?.isConnected) return null; node.scrollIntoView({ block: 'nearest' }); const box = node.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2] as [number, number]; }, Number(ask.get('n')));
  if (!spot) throw new Error('This number is not on the screen any more. Use /look again.');
  return spot;
};
const after = async (ms: number) => { await wait(ms); const failed = errors.splice(0); return `actions so far ${actions}. Picture: ${await shot()}${failed.length ? `\nPAGE ERROR ${failed.join(' | ').slice(0, 400)}` : ''}`; };
const acts: Record<string, (ask: URLSearchParams) => Promise<string>> = {
  look: async () => `Picture: ${await shot()}\nCONTROLS\n${await list()}`,
  text: () => page.evaluate(() => document.body.innerText.replace(/\n{2,}/g, '\n').slice(0, 5000)),
  click: async ask => { const [x, y] = await at(ask); actions += 1; await page.mouse.move(x, y); await wait(120); await page.mouse.click(x, y); return after(600); },
  hover: async ask => { await page.mouse.move(...await at(ask)); return after(500); },
  type: async ask => { actions += 1; await page.keyboard.type(ask.get('text') || '', { delay: 25 }); return after(500); },
  key: async ask => { actions += 1; for (let index = 0; index < Math.min(20, Number(ask.get('times')) || 1); index += 1) await page.keyboard.press(ask.get('key') || 'Tab'); return after(500); },
  scroll: async ask => { await page.mouse.move(Number(ask.get('x')) || 480, Number(ask.get('y')) || 480); await page.mouse.wheel(0, Number(ask.get('by') || 500)); return after(400); },
  wait: ask => after(Math.min(15_000, Number(ask.get('ms')) || 3_000)),
  size: async ask => { await page.setViewportSize({ width: Number(ask.get('w')) || 1440, height: Number(ask.get('h')) || 900 }); return after(500); },
  shot: ask => shot(ask.get('name') || 'now'),
  /** The next report fails once: the model does not answer. */
  fail: async () => { failNext(); return 'The next run fails when it writes the report.'; },
  /** The app is closed and opened again: saved work stays. `restart` is a first visit with nothing saved. */
  reload: async () => { await page.goto(`${base}/dashboard/tools`); await wait(1_500); return after(300); },
  restart: async () => { await fresh(); return `fresh page. Picture: ${await shot()}`; },
  stop: async () => { setTimeout(() => { void browser.close().finally(() => { process.exit(0); }); }, 100); return 'stopped'; },
};
await fresh();
let turn = Promise.resolve(), last = Date.now();
setInterval(() => { if (Date.now() - last > 1_800_000) void acts.stop(new URLSearchParams()); }, 60_000);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void acts.stop(new URLSearchParams()));
http.createServer((req, res) => {
  last = Date.now();
  const url = new URL(req.url || '/', 'http://tester'), act = acts[url.pathname.slice(1)];
  turn = turn.then(async () => { try { res.end(`${act ? await act(url.searchParams) : `Use: ${Object.keys(acts).map(name => `/${name}`).join(' ')}`}\n`); } catch (error) { res.end(`That did not work: ${error instanceof Error ? error.message.split('\n')[0] : error}\n`); } });
}).listen(Number(port), '127.0.0.1', () => console.log(`ready http://127.0.0.1:${port}/look`));
