import { writeFileSync } from 'node:fs';
import { test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { inventory, textFaults, type C } from './checks';
import { mockWorld } from './world';

/** `after`: the buttons pressed first, by name or test id. `real`: the fixture server's own answers instead of the mocks. */
type Place = { path: string; window?: string; from?: string[]; after?: (string | RegExp)[]; real?: boolean };
const PLACES: Record<string, Place> = {
  alerts: { path: '/dashboard/alerts', window: 'alerts' },
  lens: { path: '/dashboard/lens', window: 'lens' },
  predictions: { path: '/dashboard/predictions', window: 'predictions' },
  analytics: { path: '/dashboard/analytics', window: 'analytics' },
  files: { path: '/dashboard/files', window: 'database' },
  'recycle-bin': { path: '/dashboard/recycle-bin', window: 'recycle-bin' },
  echo: { path: '/dashboard/echo', window: 'echo' },
  notepad: { path: '/dashboard/notepad', window: 'notepad' },
  'external-apps': { path: '/dashboard/flash-wire', window: 'flash-wire' },
  'stock-desk': { path: '/dashboard/alco', window: 'alco' },
  'stock-terminal': { path: '/dashboard/alco', window: 'alco', from: ['Terminal'] },
  'stock-screener': { path: '/dashboard/alco', window: 'alco', from: ['Screener'] },
  'stock-strategies': { path: '/dashboard/alco', window: 'alco', from: ['Strategies'] },
  'stock-watchlist': { path: '/dashboard/alco', window: 'alco', from: ['Watchlist'] },
  'stock-portfolio': { path: '/dashboard/alco', window: 'alco', from: ['Portfolio'] },
  'stock-calls': { path: '/dashboard/alco', window: 'alco', from: ['Calls'] },
  'stock-asset': { path: '/dashboard/alco?view=asset&symbol=AAPL' },
  settings: { path: '/dashboard' },
  'intel-search': { path: '/dashboard/intel-search', window: 'intel-search' },
  'investigations': { path: '/dashboard/notepad', after: ['sidebar-investigations'], real: true },
  'investigation-sample': { path: '/dashboard/notepad', after: ['sidebar-investigations', /Open the sample replay/], real: true },
  'investigation-scope': { path: '/dashboard/notepad', after: ['sidebar-investigations', /Open the sample replay/, 'Scope'], real: true },
  mail: { path: '/tests/e2e/fixtures/modal-hosts.html?feature=gmail-reader&width=900&height=600', window: 'gmail-reader' },
  'investigation-files': { path: '/dashboard/notepad', after: ['sidebar-investigations', /Open the sample replay/, 'Open the timeline'], real: true },
};
/** The app window, or the feature in a window of its own: 800 x 600, and a 420 px dock. */
const SIZES: Record<string, [number, number]> = { 1440: [1440, 900], 1111: [1111, 722], 1024: [1024, 720], 1000: [1000, 650] };
const WINDOWS: Record<string, [number, number]> = { 800: [800, 600], dock: [420, 660] };
const NEWS_TABS = /^(For You|Live Feed|Live Wire|Watch|Radio|Social Feed|Coverage Lens|Timeline|Review|Global Feed settings|Print feed report)( \d+)?$/;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const say = (line: string) => console.log('WALK ' + line.replace(/\n/g, ' '));
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
const sameKind = (key: string) => key.replace(/\d+/g, '0');

/** Notes the first change after a press, so that a press without any answer is seen. */
const watchChanges = (page: Page) => page.evaluate(() => {
  const host = window as any; host.__seen?.disconnect();
  const state = { at: performance.now(), first: 0, count: 0, what: '' }; host.__change = state;
  const note = (what: string) => { state.count++; if (!state.first) { state.first = performance.now(); state.what = what.slice(0, 80); } };
  host.__seen = new MutationObserver(list => { for (const change of list) { if (change.type === 'attributes' && /^(name|data-(liquid|sidebar-motion).*)$/.test(change.attributeName || '')) continue; note(`${change.type} ${change.attributeName || ''} ${(change.target as Element).getAttribute?.('class') || change.target.nodeName}`); } });
  host.__seen.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  addEventListener('scroll', () => note('scroll'), { capture: true, once: true });
  host.__focus = document.activeElement; host.__opened = ''; host.__copied = '';
});
const readChanges = (page: Page) => page.evaluate(() => {
  const host = window as any, state = host.__change;
  if (!state) return { first: 0, count: 1, what: 'page changed', focus: false, opened: '', copied: '' };
  return { first: state.first ? Math.round(state.first - state.at) : -1, count: state.count as number, what: state.what as string, focus: document.activeElement !== host.__focus, opened: String(host.__opened || ''), copied: String(host.__copied || '') };
}).catch(() => ({ first: 0, count: 1, what: 'left the page', focus: false, opened: '', copied: '' }));

/** GitHub's graphics software sometimes tears a large picture: the picture counts when two in a row are equal. */
async function picture(page: Page, file: string) {
  let last = Buffer.alloc(0);
  for (let tries = 0; tries < 5; tries++) { const now = await page.screenshot({ scale: 'css' }).catch(() => last); if (now.equals(last)) break; last = now; }
  if (last.length) writeFileSync(file, last);
}

async function start(page: Page, name: string, look: string, size: string, down = false) {
  const place = PLACES[name], own = WINDOWS[size], [width, height] = SIZES[size] || [1000, 720], errors: string[] = [], state = { delay: 0, log: [] as string[], down };
  if (!place.real) await mockWorld(page, state);
  await page.addInitScript(dark => {
    if (dark) localStorage.setItem('ge-app-look', 'dark');
    window.open = (url?: string | URL) => { (window as any).__opened = String(url); return null; };
    if (navigator.clipboard) navigator.clipboard.writeText = async text => { (window as any).__copied = text; };
  }, look === 'dark');
  page.on('pageerror', error => errors.push('PAGE ERROR ' + error.message.slice(0, 220)));
  page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource|net::ERR|ERR_FAILED/.test(message.text())) errors.push('CONSOLE ' + message.text().slice(0, 220)); });
  page.on('dialog', dialog => { errors.push('SYSTEM DIALOG ' + dialog.message().slice(0, 80)); void dialog.dismiss(); });
  let pending = 0; const api = (url: string) => url.includes('/api/');
  page.on('request', request => { if (api(request.url())) pending++; });
  const ended = (request: { url(): string }) => { if (api(request.url())) pending--; }; page.on('requestfinished', ended); page.on('requestfailed', ended);
  const quiet = async (most = 4000) => {
    const begun = Date.now(); let last = -1, same = 0;
    while (Date.now() - begun < most) { await wait(140); const now = await page.evaluate(() => document.getElementsByTagName('*').length).catch(() => 0); same = now === last && pending <= 1 ? same + 1 : 0; if (same >= 3) return; last = now; }
  };
  await page.setViewportSize({ width, height });
  const open = async () => {
    state.delay = 0;
    await page.goto(own && place.window ? `/tests/e2e/fixtures/modal-hosts.html?feature=${place.window}&width=${own[0]}&height=${own[1]}` : place.path, { waitUntil: 'load', timeout: 60_000 }).catch(error => say('NOT OPENED ' + String(error).slice(0, 100)));
    await quiet(9000);
    if (name === 'settings') { await page.getByRole('button', { name: /^Settings/ }).last().click().catch(() => say('NOT OPENED settings')); await quiet(3000); }
    for (const name of place.after || []) { await (typeof name === 'string' && name.startsWith('sidebar-') ? page.getByTestId(name) : page.getByRole('button', { name })).first().click({ timeout: 20_000 }).catch(() => say('NOT FOUND ' + name)); await quiet(8000); }
    for (const tab of place.from || []) { await page.getByRole('button', { name: tab, exact: true }).or(page.getByRole('tab', { name: tab, exact: true })).first().click({ timeout: 4000 }).catch(() => say('NOT FOUND ' + tab)); await quiet(3000); }
  };
  return { open, quiet, errors, state, height, width };
}

for (const name of Object.keys(PLACES)) for (const look of ['blue', 'dark']) for (const size of [...Object.keys(SIZES), ...Object.keys(WINDOWS)]) {
  if (WINDOWS[size] && !PLACES[name].window) continue;
  for (const kind of ['tabs', 'failed']) test(`${name} ${kind} ${look} ${size}`, async ({ page }, info) => {
    const { open, quiet, errors } = await start(page, name, look, size, kind === 'failed'), seen = new Set<string>(), said = new Set<string>(); let pictures = 0;
    await open(); await wait(500); say(`# ${name} ${kind} ${look} ${size}`);
    const view = async (label: string) => {
      const list = await inventory(page), faults = [...list.filter(control => !control.inShell || name === 'settings').flatMap(control => control.flags.filter(flag => !(name === 'settings' && flag.startsWith('COVERED'))).map(flag => `${flag} ${control.role} "${control.name}"`)), ...await textFaults(page)];
      const wider = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (wider > 1) faults.push(`PAGE WIDER by ${wider}`);
      say(`== ${label}`); for (const fault of faults) if (!said.has(sameKind(fault))) { said.add(sameKind(fault)); say('  ' + fault); }
      for (const error of errors.splice(0)) say('  ' + error);
      await picture(page, info.outputPath(`${name}-${kind}-${look}-${size}-${String(pictures++).padStart(2, '0')}-${plain(label)}.png`));
      return list;
    };
    const isTab = (control: C) => (control.role === 'tab' || /ge-tab|nav-button|settings-tab/.test(control.group)) && !control.inShell && !control.disabled && !(name.startsWith('stock') && (NEWS_TABS.test(control.name) || (PLACES[name].from && /^(Overview|Terminal|Screener|Strategies|Watchlist|Portfolio|Calls)/.test(control.name))));
    const queue = (await view('start')).filter(isTab).map(control => control.key);
    while (queue.length && pictures < 14) {
      const key = sameKind(queue.shift()!); if (seen.has(key)) continue; seen.add(key);
      const control = (await inventory(page)).find(item => sameKind(item.key) === key); if (!control) continue;
      await page.evaluate(found => { const element = (window as any).__els[found] as HTMLElement | undefined; element?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); element?.click(); }, control.key);
      await quiet(); await wait(150); queue.push(...(await view(control.name || key)).filter(isTab).map(item => item.key));
    }
  });
  test(`${name} press ${look} ${size}`, async ({ page }, info) => {
    const LONGEST = 9 * 60_000, DEEPEST = 3, begun = Date.now(), { open, quiet, errors, state, width, height } = await start(page, name, look, size);
    let choosers = 0, downloads = 0, pictures = 0, pressed = 0; page.on('filechooser', () => { choosers++; }); page.on('download', file => { downloads++; void file.cancel(); });
    await open(); say(`# ${name} press ${look} ${size}`);
    const visited = new Set<string>(), groups: Record<string, number> = {}, said = new Set<string>(), views = new Set<string>(), queue: { path: string[]; again?: boolean }[] = [];
    const kind = (control: C) => control.role + '|' + sameKind(control.name), base = await inventory(page), shell = new Set(base.filter(control => control.inShell).map(control => control.key)), home = new URL(page.url()).pathname;
    const fault = (line: string) => { if (!said.has(sameKind(line))) { said.add(sameKind(line)); say('  ' + line); } };
    const add = (list: C[], at: string[]) => { for (const control of list) {
      if ((control.inShell && name !== 'settings') || shell.has(control.key) || (name.startsWith('stock') && NEWS_TABS.test(control.name))) continue;
      for (const flag of control.flags) fault(`${flag} ${control.role} "${control.name}"`);
      const group = control.group + '@' + control.role; if (visited.has(kind(control)) || ((groups[group] || 0) >= (control.role === 'option' ? 2 : 6) && control.name.length > 22)) continue;
      groups[group] = (groups[group] || 0) + 1; visited.add(kind(control));
      if (control.disabled) say(`OFF ${control.role} "${control.name}"`); else queue.push({ path: [...at, control.key] });
    } };
    const place = async (key: string) => {
      let control = (await inventory(page)).find(item => item.key === key); if (!control) return null;
      if (control.y < 4 || control.y > height - 4 || control.x < 4 || control.x > width - 4 || (control as C & { clipped?: boolean }).clipped) { await page.evaluate(found => { (window as any).__els[found]?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); }, key); await wait(300); control = (await inventory(page)).find(item => item.key === key); }
      return control && control.y >= 0 && control.y <= height && control.x >= 0 && control.x <= width ? control : null;
    };
    const again = async (steps: string[]) => { await page.evaluate(() => sessionStorage.clear()).catch(() => undefined); await open(); for (const step of steps) { const control = await place(step).catch(() => null); if (!control) return; await page.mouse.click(control.x, control.y); await quiet(2500); } };
    add(base, []);
    while (queue.length && Date.now() - begun < LONGEST) {
      const step = queue.shift()!, key = step.path.at(-1)!, where = step.path.map(part => part.split('|').slice(1).join('|') || part).join(' > ');
      let control = await place(key).catch(() => null);
      for (let tries = 0; tries < 2 && !control; tries++) { await page.keyboard.press('Escape'); await wait(200); control = await place(key).catch(() => null); }
      if (!control) { await again(step.path.slice(0, -1)); control = await place(key).catch(() => null); }
      if (!control) { say('GONE ' + where); continue; } if (control.disabled) { say('OFF NOW ' + where); continue; }
      const before = new Set((await inventory(page)).map(kind)), url = page.url(), chosen = choosers, loaded = downloads; let requests = 0; const count = (request: { url(): string }) => { if (request.url().includes('/api/')) requests++; };
      state.delay = 500; await watchChanges(page); page.on('request', count);
      const field = /^(input:(text|search|number|email|url|password|date|time)|input$|textarea|combobox)/.test(control.role);
      if (control.role === 'select') await page.evaluate(found => { const element = (window as any).__els[found] as HTMLSelectElement; if (element?.options?.length > 1) { element.selectedIndex = (element.selectedIndex + 1) % element.options.length; element.dispatchEvent(new Event('change', { bubbles: true })); } }, key);
      else { await page.mouse.click(control.x, control.y).catch(() => undefined); if (field) await page.keyboard.type('harbour', { delay: 8 }); }
      pressed++; await wait(850); await quiet(3500); page.off('request', count); state.delay = 0;
      const seen = await readChanges(page), did = [requests ? `${requests} requests` : '', page.url() !== url ? 'to ' + new URL(page.url()).pathname : '', choosers > chosen ? 'file chooser' : '', downloads > loaded ? 'download' : '', seen.opened ? 'opens ' + seen.opened.slice(0, 60) : '', seen.copied ? 'copied' : ''].filter(Boolean).join(', ');
      if (!seen.count && !did && !(field && seen.focus) && !step.again) { queue.unshift({ ...step, again: true }); await again(step.path.slice(0, -1)); continue; }
      if (!seen.count && !did && !(field && seen.focus)) say(`NOTHING ${control.role} [${control.state}] ${where}`); else if (seen.first > 300 || (seen.first < 0 && requests > 0)) say(`WAIT WITHOUT A SIGN ${seen.first} ms ${where} (${did})`); else say(`ok ${where} (${did || seen.what})`);
      for (const error of errors.splice(0)) say(`  after "${where}" ${error}`); for (const line of await textFaults(page)) fault(line);
      const after = await inventory(page), fresh = after.filter(item => !before.has(kind(item))), sight = after.filter(item => !item.inShell).map(kind).sort().join('\n').slice(0, 4000);
      if (fresh.length && !views.has(sight) && pictures < 38) { views.add(sight); await picture(page, info.outputPath(`${name}-press-${look}-${size}-${String(pictures++).padStart(2, '0')}-${plain(control.name || control.role)}.png`)); }
      if (new URL(page.url()).pathname !== home) { await again([]); continue; }
      if (step.path.length < DEEPEST) add(fresh, step.path);
      if (field) await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    }
    say(`# pressed ${pressed}, left ${queue.length}, ${Math.round((Date.now() - begun) / 1000)} s`); if (queue.length) say('LEFT ' + queue.map(step => step.path.at(-1)).join(' ; ').slice(0, 1500));
  });
}

/** How the buttons of a feature look under the pointer: one of each kind at rest and pointed at, side by side, and the page's edge beside the sidebar, three times as large.
 * It names a kind that does not change at all, and a kind with a coloured light around it. */
test.describe('close', () => {
  test.use({ deviceScaleFactor: 3 });
  for (const name of Object.keys(PLACES)) for (const look of ['blue', 'dark']) test(`${name} hover ${look}`, async ({ page }, info) => {
    const { open } = await start(page, name, look, '1111'), W = 200, H = 64, SCALE = 3, cells: { input: Buffer; left: number; top: number }[] = [], done = new Set<string>(); await open(); await wait(600); say(`# ${name} hover ${look}`);
    const styles = (key: string) => page.evaluate(found => { const root = (window as any).__els[found] as Element | undefined; if (!root) return ''; const read = (element: Element) => { const s = getComputedStyle(element); return [s.backgroundColor, s.backgroundImage, s.borderColor, s.color, s.opacity, s.boxShadow, s.transform, s.filter, s.textDecorationLine].join('~'); }; return [root, ...[...root.querySelectorAll('*')].slice(0, 12)].map(read).join('\n'); }, key);
    for (const control of await inventory(page)) {
      if (done.has(control.group) || cells.length >= 40 || control.disabled || !/^(button|a|tab|\[)/.test(control.role) || (control as C & { clipped?: boolean }).clipped) continue; done.add(control.group);
      await page.mouse.move(2, 2); await wait(230); const box = { x: Math.max(0, control.x - W / 2), y: Math.max(0, control.y - H / 2), width: W, height: H }; box.x = Math.min(box.x, 1111 - W); box.y = Math.min(box.y, 722 - H);
      const rest = await styles(control.key), first = await page.screenshot({ clip: box }); await page.mouse.move(control.x, control.y); await wait(330);
      const under = await styles(control.key), second = await page.screenshot({ clip: box }), light = under.split('\n')[0].split('~')[5] || '';
      const at = cells.length / 2, left = (at % 2) * (W * SCALE * 2 + 24), top = Math.floor(at / 2) * (H * SCALE + 20); cells.push({ input: first, left, top }, { input: second, left: left + W * SCALE, top });
      say(`${rest === under ? 'SAME' : 'ok'}${/rgba?\((?!0, 0, 0|255, 255, 255)[^)]*\) 0px 0px (1\d|[2-9]\d)px/.test(light) ? ' GLOW ' + light.slice(0, 160) : ''} ${control.role} "${control.name.slice(0, 40)}" ${control.group.slice(0, 90)}`);
    }
    await page.mouse.move(700, 4); await wait(300); const edge = await page.locator('.sidebar-glass').first().boundingBox().catch(() => null);
    if (edge) for (const [part, y] of [['top', 0], ['middle', 330]] as const) await page.screenshot({ path: info.outputPath(`${name}-edge-${part}-${look}.png`), clip: { x: Math.max(0, edge.x + edge.width - 90), y, width: 240, height: 200 } });
    const rows = Math.ceil(cells.length / 2 / 2); if (cells.length) await sharp({ create: { width: 2 * (W * SCALE * 2 + 24), height: Math.max(1, rows) * (H * SCALE + 20), channels: 3, background: '#50565e' } }).composite(cells).png().toFile(info.outputPath(`${name}-hover-${look}.png`));
  });
});

/** The Reader at the sizes of the owner's window, with the publisher's photo and without one. */
for (const look of ['blue', 'dark']) for (const [width, height] of [[1111, 722], [1000, 650]]) test(`reader pictures ${look} ${width}`, async ({ page }, info) => {
  await mockWorld(page, { delay: 0, log: [], down: false }); await page.addInitScript(dark => { if (dark) localStorage.setItem('ge-app-look', 'dark'); }, look === 'dark');
  const photo = await sharp('tests/fixtures/public-media/webb-first-deep-field.jpg').resize(1280, 760, { fit: 'cover' }).jpeg({ quality: 82 }).toBuffer();
  await page.route(/fixture-photo|reader-media/, route => route.fulfill({ contentType: 'image/jpeg', body: photo }));
  await page.setViewportSize({ width, height }); await page.goto('/tests/e2e/fixtures/article-reader.html'); await page.locator('.reader-article-title').waitFor({ timeout: 60_000 }); await wait(1500);
  await picture(page, info.outputPath(`reader-plain-${look}-${width}.png`));
  await page.evaluate(() => (window as any).readerFixtureReplace({ image: 'https://images.example.com/fixture-photo.jpg' })); await wait(1800);
  await picture(page, info.outputPath(`reader-photo-${look}-${width}.png`));
  if (width === 1111) { await page.getByRole('button', { name: 'Page', exact: true }).click(); await wait(900); await picture(page, info.outputPath(`reader-page-${look}-${width}.png`)); }
});

/** Intel Search beside its side panel, after one question: every part of the panel, and the steps over the full width. */
for (const look of ['blue', 'dark']) for (const [width, height] of [[1440, 900], [1111, 722]]) test(`panel pictures ${look} ${width}`, async ({ page }, info) => {
  const project = { id: '053d9a60-b20b-4ef5-92da-12aaf9ac09bb', name: 'Investigations', workspace: 'Intel Search' }, answer = 'The harbour strike ended on Friday after a vote of 412 to 96 [C1]. Two reports give different numbers for the waiting ships [C2].';
  let chat: any = { id: '46b272bc-0341-4933-88c9-c4c89b717e6c', projectId: project.id, title: 'Harbour strike and the waiting ships', summary: '', turns: [], updatedAt: '2026-12-22T12:00:00Z' };
  const plan = { id: 'plan', kind: 'plan', text: '1. Read the reports of the vote\n2. Compare the numbers of waiting ships\n3. Say what is still open', state: 'completed' }, last = { id: 'final', kind: 'assistant', phase: 'final_answer', text: answer, state: 'completed' };
  const agents = ['Timeline', 'Numbers'].map((name, index) => ({ id: 'D' + (index + 1), name, task: index ? 'Compare the counts of waiting ships' : 'Put the reports in order of time', state: 'completed', summary: index ? 'The port says 14 ships, the union says 19.' : 'The vote came before the first ship left.' }));
  const citations = [{ id: 'C1', provider: 'news', remoteId: 'a', title: 'Harbour workers end a week-long strike after an overnight vote on pay and shifts', author: 'Reuters', date: '2026-12-18' }, { id: 'C2', provider: 'memory', remoteId: 'b', title: 'Waiting ships at the north terminal', date: '2026-12-19' }];
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/feed/run')) {
      const input = route.request().postDataJSON();
      chat = { ...chat, turns: [{ id: input.requestKey, engine: 'codex', model: 'fixture', question: input.question, answer, state: 'completed', messages: [plan, last], agents, citations, traces: [], intelWorkflow: input.intelWorkflow }], investigation: { version: 'intel-investigation/v1', revision: 2, annotations: [
        { id: '5b272b9a-0341-4933-88c9-c4c89b717e01', kind: 'claim', text: 'The strike cost the port five working days.', evidence: [{ turnId: input.requestKey, citationId: 'C1' }] },
        { id: '5b272b9a-0341-4933-88c9-c4c89b717e02', kind: 'question', text: 'Which count of the waiting ships is right?', evidence: [] }] } };
      return route.fulfill({ contentType: 'application/x-ndjson', body: [{ type: 'message', message: plan }, ...agents.map(agent => ({ type: 'agent', agent })), ...citations.map(citation => ({ type: 'citation', citation })), { type: 'message', message: last }, { type: 'completed', runId: 'fixture', state: 'completed', answer }].map(event => JSON.stringify(event)).join('\n') + '\n' });
    }
    if (path.endsWith('/conversations')) return route.fulfill({ json: route.request().method() === 'GET' ? { projects: [project], conversations: [chat] } : chat });
    if (path.includes('/conversations/')) return route.fulfill({ json: chat });
    return route.fulfill({ json: { engines: [{ id: 'codex', installed: true, authenticated: true, models: [{ id: 'fixture', name: 'Fixture', efforts: ['low', 'high'], defaultEffort: 'low' }] }], scope: { gmail: { granted: false, labelIds: [] }, x: { granted: false } }, text: '', enabled: false, items: [], servers: [], tools: [], automations: [] } });
  });
  await page.addInitScript(dark => { localStorage.setItem('intel-evidence-panel-open', 'true'); if (dark) localStorage.setItem('ge-app-look', 'dark'); }, look === 'dark');
  await page.setViewportSize({ width, height }); await page.goto('/tests/e2e/fixtures/intel-search.html'); await page.getByRole('textbox', { name: 'Research question' }).waitFor({ timeout: 60_000 }); await wait(900);
  await picture(page, info.outputPath(`panel-start-${look}-${width}.png`));
  await page.getByRole('textbox', { name: 'Research question' }).fill('How did the harbour strike end, and how many ships still wait?'); await page.getByRole('button', { name: 'Run research' }).click(); await page.locator('.research-outcome-completed').waitFor({ timeout: 30_000 }).catch(() => say('NOT FINISHED')); await page.reload(); await wait(2500);
  const tabs = page.locator('.intel-state-tabs [role=tab]'), count = await tabs.count(); say(`# panel pictures ${look} ${width}: ${count} parts`);
  for (let index = 0; index < count; index++) { const name = await tabs.nth(index).getAttribute('aria-label') || String(index); await tabs.nth(index).click(); await wait(350); await picture(page, info.outputPath(`panel-${look}-${width}-${index}-${plain(name)}.png`)); for (const line of await textFaults(page)) say(`  ${name}: ${line}`); }
});
