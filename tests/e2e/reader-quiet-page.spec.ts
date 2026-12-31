import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';

/** The publisher's page in the Reader shows its article only (desktop/quietPage.cjs; owner, 23 Dec 2026: "Please find a way
 * to NEVER see these"). Made-up pages of the kinds that real publishers send. Synthetic. */
const { tidyCode, SHEET } = createRequire(import.meta.url)('../../desktop/quietPage.cjs') as { tidyCode(whole: boolean): string; SHEET: string };
const line = (n: number) => `<p id="p${n}">Paragraph ${n}. The harbour authority said on Wednesday that the northern quay reopens after a week of repairs, and that the ferries return to their usual times.</p>`;
const story = [1, 2, 3, 4, 5].map(line);
const page = (body: string, head = '<meta property="og:type" content="article"><meta property="og:title" content="Harbour reopens after repairs">') => `<!doctype html><html><head>${head}<title>Harbour reopens after repairs</title><style>.bar{position:sticky;top:0;height:60px}.big{width:600px;height:300px;background:#246}.gap{height:250px}</style></head><body>${body}</body></html>`;
const bar = '<header class="bar site-header" id="bar"><a href="/">Paper</a><a href="/news">News</a><button>Sign In</button><button id="subscribe">Subscribe</button></header>';
const ad = (id: string) => `<div id="${id}" class="ad-slot-wrapper"><a href="https://cures.example.net/x"><img alt="" width="300" height="250" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></a><span>This one drop ends it</span></div>`;

test('an article shows without the site around it, its advertisements and its boxes', async ({ page: tab }) => {
  await tab.setContent(page(`${ad('top-ad')}${bar}<main><article><span id="kicker">City news</span><h1>Harbour reopens after repairs</h1><p id="deck">Ferries return on Thursday</p><div class="share-bar" id="share"><a href="#">Share</a></div>
    <figure id="hero" class="block-image-ads"><img alt="Quay" class="big" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><figcaption>The northern quay</figcaption></figure>
    <div id="text">${story[0]}${ad('mid-ad')}${story[1]}<div id="plain-label"><span>Advertisement</span><div class="gap"></div></div>${story[2]}<iframe id="unknown" src="about:blank" width="300" height="250"></iframe><div id="reserved" class="gap"></div>${story[3]}<div id="more"><h3>Recommended</h3><a href="/a">Another story</a></div>${story[4]}
      <a id="lead-away" href="https://cures.example.net/"><img alt="" width="300" height="200" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></a></div></article><aside id="rail">Most read</aside></main><footer id="foot"><a href="/about">About</a></footer>`));
  await tab.addStyleTag({ content: SHEET });
  expect(await tab.evaluate(tidyCode(false))).toEqual({ article: true, bars: true });
  for (const id of ['kicker', 'deck', 'hero', 'p1', 'p2', 'p3', 'p4', 'p5']) await expect(tab.locator(`#${id}`), id).toBeVisible();
  await expect(tab.getByRole('heading', { level: 1 })).toBeVisible();
  for (const id of ['top-ad', 'bar', 'share', 'mid-ad', 'plain-label', 'unknown', 'reserved', 'more', 'lead-away', 'rail', 'foot']) await expect(tab.locator(`#${id}`), id).toBeHidden();
  // What the page adds later is left out as well.
  await tab.evaluate(`document.body.insertAdjacentHTML('beforeend','<div id="late" style="position:fixed;bottom:0;height:90px;width:100%">Fungus dies from one drop</div>');document.getElementById('text').insertAdjacentHTML('beforeend','<div id="late-ad" class="adUnit">Buy</div>')`);
  await expect(tab.locator('#late')).toBeHidden(); await expect(tab.locator('#late-ad')).toBeHidden();
  // A subscriber gets the site's own bar for the sign-in, and still no advertisement.
  await tab.evaluate(tidyCode(true)); await expect(tab.locator('#subscribe')).toBeVisible(); await expect(tab.locator('#mid-ad')).toBeHidden();
  await tab.evaluate(tidyCode(false)); await expect(tab.locator('#bar')).toBeHidden();
});

test('a bar inside the part that holds the text goes too, and a page named after its paywall is still an article', async ({ page: tab }) => {
  await tab.setContent(page(`<div class="article-body article-body-paywall">${bar}<section><main><h1>Harbour reopens after repairs</h1></main></section><section>${story.slice(0, 2).join('')}</section><section>${story.slice(2).join('')}</section><footer id="foot"><a href="/a">A</a><a href="/b">B</a><a href="/c">C</a></footer></div>`));
  await tab.addStyleTag({ content: SHEET }); expect(await tab.evaluate(tidyCode(false))).toEqual({ article: true, bars: true });
  await expect(tab.locator('#bar')).toBeHidden(); await expect(tab.locator('#foot')).toBeHidden(); await expect(tab.locator('#p5')).toBeVisible();
});

test('a question to the reader and a subscriber notice stay, and a page without an article stays whole', async ({ page: tab }) => {
  await tab.setContent(page(`${bar}<article><h1>Harbour reopens after repairs</h1><div id="text">${story.slice(0, 2).join('')}</div><div id="wall" class="paywall-offer" style="height:200px">Continue reading with a subscription</div></article><div id="ask" role="dialog" class="cookie-consent" style="position:fixed;inset:auto 0 0 0;height:180px">We value your privacy <button>Reject</button></div>`));
  await tab.addStyleTag({ content: SHEET }); expect(await tab.evaluate(tidyCode(false))).toEqual({ article: true, bars: true });
  await expect(tab.locator('#wall')).toBeVisible(); await expect(tab.locator('#ask')).toBeVisible(); await expect(tab.locator('#bar')).toBeHidden();
  await tab.setContent(page('<h1>One moment</h1><p>Before you continue, please confirm that you are a person and not a program of any kind.</p><button id="go">I am a person</button>', ''));
  expect(await tab.evaluate(tidyCode(false))).toEqual({ article: false, bars: false }); await expect(tab.locator('#go')).toBeVisible();
  // A broadcast's page has no story text: it stays, without the site's bars.
  await tab.setContent(page(`${bar}<main><h1>Evening news</h1><div id="list">${Array.from({ length: 60 }, (_, n) => `<div>Item ${n} of the broadcast of Tuesday evening</div>`).join('')}</div></main>`, ''));
  expect(await tab.evaluate(tidyCode(false))).toEqual({ article: false, bars: true }); await expect(tab.locator('#list')).toBeVisible(); await expect(tab.locator('#bar')).toHaveCSS('display', 'block');
  await tab.addStyleTag({ content: SHEET }); await expect(tab.locator('#bar')).toBeHidden();
});
