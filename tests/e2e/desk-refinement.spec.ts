import { expect, test } from '@playwright/test';
import { intelChats, intelMore, intelNewChat, intelPlace } from './helpers/intelBar';

const quote = { c:123.45, d:1.25, dp:1.02, h:124, l:121, o:122, pc:122.2, v:1_000_000, provider:'Isolated fixture', sourceQuality:'delayed', delayed:true, name:'Fixture instrument' };
test('stock overview defers secondary providers and fits desktop and narrow hosts', async ({ page }, info) => {
  const requests:string[] = [], errors:string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!['localhost','127.0.0.1'].includes(url.hostname)) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    requests.push(url.pathname);
    if (url.pathname === '/api/alco/market/quotes') return route.fulfill({ json:Object.fromEntries((url.searchParams.get('symbols') || '').split(',').map(symbol => [symbol,quote])) });
    if (url.pathname === '/api/news') return route.fulfill({ json:[{ id:1, headline:'Fixture market report — synthetic test data', source:'Fixture publisher', summary:'Used only for layout verification.', datetime:1780000000, url:'https://example.com/market', image:'', category:'finance', related:'SPY' }] });
    return route.fulfill({ status:503, json:{ error:'Outside isolated fixture' } });
  });
  await page.setViewportSize({ width:1600,height:980 });
  await page.goto('/tests/e2e/fixtures/desk-refinement.html');
  await expect(page.getByRole('heading',{ name:'Stock Desk overview',exact:true })).toBeVisible();
  await expect(page.locator('.stock-movers tbody tr')).toHaveCount(4);
  await expect(page.locator('.stock-movers')).toContainText('123.45');
  await page.waitForTimeout(2100);
  expect(requests.filter(path => /earnings|ipo|calendar|alternative|analysis/.test(path))).toEqual([]);
  await page.screenshot({ path:info.outputPath('stock-overview.png') });
  await page.getByRole('button',{ name:'Terminal',exact:true }).first().click();
  await expect(page.getByRole('heading',{ name:'Market terminal',exact:true })).toBeVisible();
  await page.screenshot({ path:info.outputPath('stock-terminal.png') });
  await page.getByRole('button',{ name:'Overview',exact:true }).click();
  await page.getByRole('button',{ name:'Calendar',exact:true }).click();
  await expect(page.getByRole('heading',{ name:'Earnings & IPOs',exact:true })).toBeVisible();
  await expect.poll(() => requests.some(path => /earnings|ipo|calendar/.test(path))).toBe(true);
  await page.getByRole('button',{ name:'News',exact:true }).click();
  await page.setViewportSize({ width:820,height:680 });
  await expect(page.locator('.stock-overview')).toBeVisible();
  expect(await page.locator('.stock-overview').evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(820);
  await page.screenshot({ path:info.outputPath('stock-overview-compact.png') });
  expect(errors).toEqual([]);
});

test('sports game details fit their host rather than the full screen', async ({ page }, info) => {
  await page.route('**/api/**', route => route.fulfill({ json:{} }));
  for (const width of [1180,760]) {
    await page.setViewportSize({ width,height:720 });
    await page.goto('/tests/e2e/fixtures/sports-dialog.html');
    const dialog = page.locator('.sports-detail-dialog');
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box!.height).toBeLessThanOrEqual(624);
    expect(box!.width).toBeLessThanOrEqual(Math.min(1000,width - 60));
    expect(box!.y + box!.height).toBeLessThanOrEqual(720);
    await page.screenshot({ path:info.outputPath(`sports-game-${width}.png`) });
    await page.getByRole('button',{ name:'Close game details',exact:true }).click();
    await expect(page.getByText('Game closed',{exact:true})).toBeVisible();
  }
});

test('Intel has one toolbar, complete navigation and no consent footer', async ({ page }, info) => {
  const errors:string[]=[]; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', route => route.fulfill({ json:{ engines:[{ id:'codex', installed:true, authenticated:true, models:[{ id:'fixture',name:'Fixture model',efforts:['low'],defaultEffort:'low' }] }], scope:{ gmail:{ granted:false,labelIds:[] },x:{granted:false} }, projects:[],conversations:[],text:'',enabled:false,items:[],servers:[],automations:[] } }));
  await page.setViewportSize({ width:1600,height:980 });
  await page.goto('/tests/e2e/fixtures/desk-refinement.html?feature=intel');
  await expect(page.locator('.intel-search-toolbar')).toHaveCount(1);
  await expect(page.locator('.intel-terminal-heading,.research-panel-header')).toHaveCount(0);
  await expect(page.locator('.research-composer-consent')).toHaveCount(0);
  await expect(intelNewChat(page)).toBeVisible();
  const chats=await intelChats(page); await chats.getByRole('button',{ name:'New project',exact:true }).click();
  await expect(page.getByRole('textbox',{ name:'Project name' })).toBeVisible();
  await page.getByRole('button',{ name:'Chats',exact:true }).click();
  await (await intelMore(page)).getByRole('menuitem',{ name:'Sources and settings',exact:true }).click();
  await expect(page.getByText('Send prompts to your signed-in engine',{exact:true})).toBeVisible();
  await page.screenshot({ path:info.outputPath('intel-sources.png') });
  await page.getByRole('button',{ name:'Close research settings',exact:true }).click();
  await page.screenshot({ path:info.outputPath('intel-workspace.png') });
  await intelPlace(page,'Tasks').click();
  await expect(page.getByRole('region',{ name:'Research automations' })).toBeVisible();
  expect(errors).toEqual([]);
});
