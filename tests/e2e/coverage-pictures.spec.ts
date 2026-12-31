import {readFileSync} from 'node:fs';
import {expect, test, type Page, type TestInfo} from '@playwright/test';
import {steadyPicture} from './steadyPicture';

// Pictures of Coverage Lens (SYNTHETIC FIXTURES: every publisher, rating, mark and event here is invented): the stories,
// one story, its sides, the four arrangements of the figure, figures and documents, and joins at three times their size.
test.use({serviceWorkers: 'block', viewport: {width: 1440, height: 900}, deviceScaleFactor: 3});
const PHOTOS = ['public/art/water.avif', 'tests/fixtures/public-media/webb-first-deep-field.jpg', 'public/art/city.avif', 'public/art/receiver.avif', 'public/art/wing.avif', 'public/art/delta.avif', 'public/art/ripple.avif', 'public/art/leaves.avif'];
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
type Side = 'left' | 'lean-left' | 'center' | 'lean-right' | 'right' | 'unknown';
const PUBLISHERS: Array<[name: string, side: Side, factuality: string, ownership: string, colour: string]> = [
  ['Northern Observer', 'left', 'high', 'private media company', '#c0392b'], ['City Paper', 'left', 'mostly-factual', 'trust-owned media', '#1f3a5f'], ['The Workbench', 'left', 'mixed', 'nonprofit', '#e67e22'],
  ['Harbour Gazette', 'lean-left', 'high', 'private media company', '#0b6e4f'], ['Lantern Weekly', 'lean-left', 'high', 'nonprofit', '#6c3483'],
  ['Delta Wire', 'center', 'very-high', 'nonprofit', '#e8590c'], ['Coast Wire', 'center', 'very-high', 'public company', '#1c7ed6'], ['Valley Radio', 'center', 'high', 'public broadcaster', '#2b8a3e'], ['The Meridian', 'center', 'high', 'public company', '#111111'],
  ['Ferris Courier', 'center', 'high', 'private media company', '#862e9c'], ['Open Ledger', 'center', 'high', 'nonprofit', '#0c8599'], ['Station Nine', 'center', 'mostly-factual', 'public company', '#d6336c'], ['The Almanac', 'center', 'high', 'private media company', '#5c940d'],
  ['Prairie Post', 'lean-right', 'high', 'private media company', '#364fc7'], ['The Standard Bearer', 'right', 'mostly-factual', 'private media company', '#a61e4d'], ['Liberty Dispatch', 'right', 'mixed', 'private media company', '#7f1d1d'],
  ['Rivertown Blog', 'unknown', 'unknown', '', '#495057'], ['Dam Watch', 'unknown', 'unknown', '', '#087f5b'], ['The Ferris Forum', 'unknown', 'unknown', '', '#5f3dc4'],
];
const host = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '-') + '.example';
const mark = (name: string, colour: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${colour}"/><text x="32" y="43" font-family="Georgia,serif" font-weight="700" font-size="${name.replace(/^The /, '').length % 2 ? 34 : 30}" fill="#fff" text-anchor="middle">${name.replace(/^The /, '').split(' ').map(word => word[0]).slice(0, 2).join('')}</text></svg>`;
let id = 0;
const article = (publisher: string, title: string, contentSnippet: string, hours: number, photo?: number) => {
  const [, bias, factuality, ownership] = PUBLISHERS.find(item => item[0] === publisher)!;
  return {id: 'c-' + id++, title, source: publisher, publisherDisplayName: publisher, link: `https://${host(publisher)}/${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, pubDate: ago(hours), contentSnippet, image: photo === undefined ? '' : `https://photos.example/${photo}.jpg`,
    biasRating: bias, factualityRating: factuality, ownership, category: 'WORLD', sourceProfile: {bias, factuality, owner: 'Invented for this test', ownership: ownership || 'Not documented', country: 'Unspecified', notes: 'Invented for this test'}};
};
const DAM = [
  article('Ferris Courier', 'Dam above Ferris fails; thousands told to leave the valley', 'The Northgate dam above Ferris gave way shortly after four in the morning. Governor Ada Quill told 3,000 people to leave the valley. No deaths have been confirmed.', 9, 0),
  article('Delta Wire', 'Thousands leave Ferris after the Northgate dam fails', 'Governor Ada Quill said that 3,000 people had left by noon. The Army Corps of Engineers sent boats and two helicopters.', 8.2, 5),
  article('Delta Wire', 'What is known about the Northgate dam', 'The dam was built in 1931 and held 40 million litres of water.', 5),
  article('Coast Wire', 'Northgate dam failure forces 3,000 from their homes', 'Water reached the lower streets of Ferris within an hour, the Army Corps of Engineers said.', 8, 6),
  article('Valley Radio', 'Listen: the morning the Northgate dam gave way', 'People in Ferris describe the sound of the water and the drive out of the valley.', 6.5),
  article('The Meridian', 'Why old dams like Northgate fail, and how many are left', 'Engineers count 214 dams of the same design. The Army Corps of Engineers inspects a third of them each year.', 3, 7),
  article('Open Ledger', 'Repair money for the Northgate dam was moved twice, records show', 'The state moved 12 million out of the repair fund in 2024 and again in 2025. Governor Ada Quill signed both budgets.', 4.2),
  article('Station Nine', 'Ferris residents return to flooded streets', 'The Army Corps of Engineers says that the lower streets stay closed until Friday.', 1.4),
  article('The Almanac', 'Ferris flood in pictures', 'Photographs from the valley, taken from the first light on.', 5.5),
  article('Northern Observer', 'Inspector warned Northgate Holdings twice before the dam failed', 'Inspector Ivo Tamm told Northgate Holdings in March and in May that the wall was moving. The company did not answer questions from this newspaper.', 6, 4),
  article('Northern Observer', 'The families of the lower streets', 'Forty families lost their homes in Ferris.', 2),
  article('City Paper', 'Company knew of cracks in the dam, letters show', 'Letters seen by City Paper show that Northgate Holdings knew of two cracks in the wall. Inspector Ivo Tamm had asked for repairs.', 5.2),
  article('The Workbench', 'Dam workers say they were told to keep quiet', 'Three workers say that managers at Northgate Holdings told them not to speak about the cracks.', 3.6),
  article('Harbour Gazette', 'After the flood, Ferris asks who pays', 'Northgate Holdings is insured for 60 million. The town expects to need three times as much.', 2.5),
  article('Lantern Weekly', 'The river comes back to Ferris', 'A long walk through a valley that the water has taken back.', 1),
  article('Prairie Post', 'Farmers below the broken dam lose a season', 'The water covered 900 hectares of fields. Farmers say that state permits delayed their own flood walls.', 4),
  article('The Standard Bearer', 'State permits held up dam repairs for two years', 'Repair plans for the dam waited for state permits from 2023 on, according to filings. Governor Ada Quill declined to comment.', 5, 2),
  article('Liberty Dispatch', 'Governor under fire as dam repairs waited for permits', 'Critics say that Governor Ada Quill let state permits pile up while the wall moved.', 3.3),
  article('Dam Watch', 'Water level data from the morning of the failure', 'Hour by hour readings from the gauge below the wall.', 7),
  article('The Ferris Forum', 'Where to find help in Ferris tonight', 'Two schools and the fairground take people in.', 6),
];
const story = (photo: number, lead: string, summary: string, reports: Array<[publisher: string, title: string, hours: number]>) => reports.map(([publisher, title, hours], index) => article(publisher, index ? title : lead, index ? '' : summary, hours, index ? undefined : photo));
const STORIES: Array<[title: string, summary: string, articles: ReturnType<typeof article>[]]> = [
  [DAM[0].title, DAM[0].contentSnippet, DAM],
  ...([[1, 'Telescope finds a galaxy older than any seen before', 'Its light left only 290 million years after the start of the universe.', [['Northern Observer', '', 5], ['Delta Wire', 'Oldest galaxy yet seen by the Mira telescope', 5.5], ['Coast Wire', 'Mira telescope sees light from 290 million years after the start', 6], ['The Meridian', 'A galaxy that is brighter than it should be', 3], ['Harbour Gazette', 'What the oldest galaxy tells us about the first stars', 2], ['Valley Radio', 'The astronomer who waited 65 hours', 4], ['Lantern Weekly', 'A light from the beginning', 1]]],
    [2, 'Night trains return to the coast line after two years', 'Two trains a night connect the capital with the coast again.', [['Coast Wire', '', 11], ['City Paper', 'Night trains are back', 10], ['Prairie Post', 'Coast line reopens at night, and over budget', 9], ['The Standard Bearer', 'Night trains return at twice the price', 9.5], ['Station Nine', 'First night train leaves full', 8]]],
    [3, 'Island radio station goes back on air after the storm', 'The mast was rebuilt by volunteers.', [['Valley Radio', '', 14], ['Harbour Gazette', 'Volunteers rebuild the island mast', 13], ['Open Ledger', 'Who paid for the island mast', 12]]],
    [4, 'City library opens its new wing', 'The wing holds 80,000 books and a hall for children.', [['City Paper', '', 20], ['The Almanac', 'Inside the new wing of the city library', 19], ['The Meridian', 'A library that grew by a third', 18], ['Rivertown Blog', 'The new reading room, visited', 16]]],
    [5, 'River delta gains land for the first time in ninety years', 'Satellite pictures show eleven square kilometres of new land.', [['Delta Wire', '', 22], ['Prairie Post', 'New land in the delta, and who owns it', 21]]],
    [7, 'Forest fires fall to the lowest number since 1998', 'Rain in the early summer kept the ground wet.', [['The Meridian', '', 26], ['Liberty Dispatch', 'Fewer fires after thinning rules were dropped', 25], ['Northern Observer', 'Wet summer spares the forests', 24]]],
  ] as Array<[number, string, string, Array<[string, string, number]>]>).map(([photo, lead, summary, reports]) => [lead, summary, story(photo, lead, summary, reports)] as [string, string, ReturnType<typeof article>[]]),
  ...([[6, 'Lake towns share one water plan for the first time', 'Open Ledger', 7], [undefined, 'A bakery that opens at midnight', 'Rivertown Blog', 8], [2, 'Bus drivers accept the new timetable', 'Station Nine', 12]] as Array<[number | undefined, string, string, number]>).map(([photo, title, publisher, hours]) => [title, '', [article(publisher, title, '', hours, photo)]] as [string, string, ReturnType<typeof article>[]]),
];
const ARTICLES = STORIES.flatMap(item => item[2]);
const FOUND = [article('Rivertown Blog', 'Northgate dam above Ferris fails and thousands leave the valley', 'What we saw from the ridge above Ferris.', 7.5)];
const analysis = {sourceMix: {left: 0, center: 0, right: 0, unknown: 0}, factualityMix: {}, clusters: STORIES.map(([leadTitle, summary, list], index) => ({id: 'story-' + index, leadTitle, summary, articleIds: list.map(item => item.id), sourceCount: list.length, topics: [], confidence: 1}))};

/** A feed's thumbnail, and a photo that is large enough for every place. */
const plate = (kind: string) => { const [width, height] = kind === 'small' ? [320, 180] : [1600, 900];
  return {contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="${kind === 'small' ? '#5b4a3a' : '#2c4a63'}"/><path d="M0 900V560L420 300 760 620 1100 380 1600 700V900Z" fill="${kind === 'small' ? '#8a715a' : '#4f7594'}"/></svg>`}; };
async function open(page: Page, feed = {articles: ARTICLES, analysis}, pagePhotos: Record<string, string> = {}) {
  const models: string[] = [];
  await page.addInitScript(() => { localStorage.setItem('gods-eye:canonical-news:auto-project:v1', '0'); (window as any).shifts = []; new PerformanceObserver(list => { for (const entry of list.getEntries() as any[]) if (!entry.hadRecentInput) { (window as any).shifts.push(entry.value); (window as any).moved = [...((window as any).moved || []), ...entry.sources.map((source: any) => `${entry.value.toFixed(4)} ${source.node?.className || source.node?.nodeName} ${Math.round(source.previousRect.x)},${Math.round(source.previousRect.y)} ${Math.round(source.previousRect.width)}x${Math.round(source.previousRect.height)} to ${Math.round(source.currentRect.x)},${Math.round(source.currentRect.y)} ${Math.round(source.currentRect.width)}x${Math.round(source.currentRect.height)}`)]; } }).observe({type: 'layout-shift', buffered: true}); });
  await page.route(/^https:\/\/photos\.example\/(\d)\.jpg/, route => { const file = PHOTOS[Number(route.request().url().match(/(\d)\.jpg/)![1])]; return route.fulfill({body: readFileSync(file), contentType: file.endsWith('jpg') ? 'image/jpeg' : 'image/avif'}); });
  await page.route('**/api/news/publisher-mark/*', route => { const asked = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop()!), found = PUBLISHERS.find(item => host(item[0]) === asked);
    // One publisher has no mark of its own: its name stands in the figure.
    return found && found[0] !== 'The Ferris Forum' ? route.fulfill({contentType: 'image/svg+xml', body: mark(found[0], found[4])}) : route.fulfill({status: 404, body: ''}); });
  await page.route('**/api/news/feed**', route => route.fulfill({json: {...feed, generatedAt: ago(0), pagination: {page: 0, pageSize: 60, hasMore: false, nextPage: null, imagesEnriched: true}}}));
  await page.route('**/api/news/new-reports**', async route => { await new Promise(done => setTimeout(done, 700)); return route.fulfill({json: {articles: new URL(route.request().url()).searchParams.get('q')!.startsWith('Dam') ? FOUND : []}}); });
  await page.route('**/api/connectors/research/image**', route => { const kind = decodeURIComponent(route.request().url()).match(/photos\.example\/(small|large)-/); return kind ? route.fulfill(plate(kind[1])) : route.fulfill({status: 404, body: ''}); });
  await page.route(/^https:\/\/photos\.example\/(small|large)-/, route => route.fulfill(plate(route.request().url().match(/(small|large)-/)![1])));
  await page.route('**/api/news/feed/articles/media', route => route.fulfill({json: {images: (route.request().postDataJSON().ids as string[]).map(one => ({id: one, image: pagePhotos[one] || ''}))}}));
  await page.route('**/api/global-feed/videos/story', route => route.fulfill({json: {videos: [], searched: false, keyConfigured: true, channelsRead: 58, quota: {used: 0, budget: 10_000}}}));
  await page.route('**/api/predictions/light-outlook/lookup', route => route.fulfill({json: {outlook: null}}));
  await page.route('**/api/predictions/story-facts/lookup', route => route.fulfill({json: {kept: null}}));
  await page.route('**/api/news/reader-bundle', route => { const url = route.request().postDataJSON().url as string, [name, side] = PUBLISHERS.find(item => url.includes(host(item[0])))!;
    const html = name === 'Lantern Weekly' ? '' : `<p>The Northgate dam above Ferris failed early in the morning, and the water reached the lower streets within an hour, officials told ${name}.</p><p>${ARTICLES.concat(FOUND).find(item => item.link === url)?.contentSnippet || ''}</p>`
      + (side.includes('left') ? '' : '<p>Governor Ada Quill called an inquiry into the failure on the same evening.</p>') + (side.includes('right') ? '' : '<p>Northgate Holdings, which owns the dam, gave no comment.</p>')
      + (name === 'Delta Wire' ? '<p>At least 3,000 people had left the valley by noon, Governor Ada Quill said.</p><p>The state published <a href="https://water.state.example.gov/northgate/inspection-2025.pdf">the inspection report of May 2025</a> on Tuesday.</p>' : name === 'Coast Wire' ? '<p>The dam held 40 million litres of water when it failed.</p><p>The <a href="https://water.state.example.gov/northgate/inspection-2025.pdf">inspection report</a> names two cracks.</p>' : name === 'Ferris Courier' ? '<p>The town counted 2,840 people at the shelters on the first night.</p>' : '<p>The company did not answer questions on the day of the failure, and the state said that it would publish its own findings in the coming weeks.</p>');
    return route.fulfill({json: html ? {parsed: {title: 'Report', extractionMethod: 'readability', htmlContent: html, content: html.replace(/<[^>]+>/g, '')}, blocked: false} : {parsed: {extractionMethod: 'fallback', content: ''}, blocked: true}}); });
  page.on('request', request => { if (/generate|research\/start|light-outlook$|story-facts$|summarize/.test(new URL(request.url()).pathname)) models.push(request.url()); });
  await page.goto('/dashboard/global-feed');
  const lens = page.getByRole('region', {name: 'Coverage Lens'});
  await page.getByRole('navigation', {name: 'Global Feed sections'}).getByRole('button', {name: 'Coverage Lens', exact: true}).click({timeout: 40_000});
  await expect(lens.getByRole('button', {name: 'Compare story: ' + feed.articles[0].title})).toBeVisible({timeout: 20_000});
  return {lens, models};
}
const settle = async (page: Page, dark: boolean) => { await page.evaluate(on => document.documentElement.classList.toggle('theme-dark', on), dark); await page.mouse.move(2, 2); await page.waitForTimeout(500);
  await expect.poll(() => page.locator('.coverage-view img').evaluateAll(nodes => nodes.filter(node => { const box = node.getBoundingClientRect(); return box.bottom > 0 && box.top < innerHeight; }).every(node => (node as HTMLImageElement).complete))).toBe(true); };
const top = (page: Page, selector: string, gap = 90) => page.evaluate(([target, room]) => { const node = document.querySelector(target as string)!, scroller = document.querySelector('.global-feed-scroll')!; scroller.scrollTop += node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - (room as number); }, [selector, gap]);
const shot = (page: Page, info: TestInfo, name: string) => steadyPicture(page, {path: info.outputPath(name + '.png'), scale: 'css'});

test('pictures: the stories of Coverage Lens', async ({page}, info) => {
  test.setTimeout(200_000);
  const {lens} = await open(page), cards = lens.getByRole('navigation', {name: 'Coverage stories'}).getByRole('button');
  await expect(cards).toHaveCount(STORIES.length);
  // The most covered story leads; the stories of one publisher come last, under their own line.
  await expect(cards.first()).toContainText('18 publishers'); await expect(cards.first()).toContainText('5 left, 8 center, 3 right, 2 not rated');
  await expect(lens.getByRole('heading', {name: 'Only one publisher so far'})).toBeVisible();
  for (const [size, width, height] of [['1440', 1440, 900], ['1111', 1111, 722]] as const) {
    await page.setViewportSize({width, height});
    for (const dark of [false, true]) { await settle(page, dark); await shot(page, info, `lens-${size}-stories-${dark ? 'dark' : 'blue'}`); }
  }
  await page.setViewportSize({width: 1440, height: 900}); await top(page, '.cv-card:nth-of-type(2)', 20); await settle(page, false); await shot(page, info, 'lens-1440-stories-more-blue');
  await page.setViewportSize({width: 700, height: 860}); await settle(page, false); await shot(page, info, 'lens-700-stories-blue');
  await page.setViewportSize({width: 760, height: 860}); await settle(page, false); await shot(page, info, 'lens-760-stories-blue'); expect(await enlarged(page)).toEqual([]);
  expect(await page.locator('.global-feed-scroll').evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
});

test('pictures: one story, its sides, its figures, and the joins', async ({page}, info) => {
  test.setTimeout(300_000);
  const {lens, models} = await open(page);
  await lens.getByRole('button', {name: 'Compare story: ' + DAM[0].title}).click();
  const field = lens.getByRole('region', {name: 'Who covered this story'}), sides = lens.getByRole('region', {name: 'Compare publishers'});
  await expect(lens.getByRole('heading', {level: 1, name: DAM[0].title})).toBeFocused();
  await expect(field.getByRole('heading', {name: '19 publishers cover this'})).toBeVisible();
  await expect(field).toContainText('5 on the left, 8 in the center, 3 on the right; 3 not rated.');
  await expect(lens.getByRole('status').filter({hasText: '1 of them found just now'})).toBeVisible();
  // Nothing is said to be left out before the articles themselves are read.
  await expect(sides.getByText('Not named in these')).toHaveCount(0); await expect(sides.getByText('Only in these')).toHaveCount(0);
  // What was found later moved nothing: the marks have their room before it arrives.
  const shifted = await page.evaluate(() => (window as any).shifts.reduce((sum: number, value: number) => sum + value, 0));
  info.annotations.push({type: 'layout shift', description: String(shifted)}); console.log('LAYOUT SHIFT', shifted, await page.evaluate(() => (window as any).moved));
  for (const [size, width, height] of [['1440', 1440, 900], ['1111', 1111, 722]] as const) {
    await page.setViewportSize({width, height});
    for (const dark of [false, true]) {
      await page.locator('.global-feed-scroll').evaluate(node => { node.scrollTop = 0; });
      await settle(page, dark); await shot(page, info, `lens-${size}-story-${dark ? 'dark' : 'blue'}`);
      await top(page, '.cv-field', 20); await settle(page, dark); await shot(page, info, `lens-${size}-sides-${dark ? 'dark' : 'blue'}`);
    }
  }
  // One press reads twelve of them, each side in turn; the next one reads the others. One article is behind a paywall.
  await page.setViewportSize({width: 1440, height: 900});
  await sides.getByRole('button', {name: 'Read 12 articles'}).click(); await expect(sides).toContainText('12 of 12 articles could be read in full.');
  await sides.getByRole('button', {name: 'Read 7 more'}).click(); await expect(sides).toContainText('18 of 19 articles could be read in full.');
  const left = sides.getByRole('region', {name: 'Left publishers'}), right = sides.getByRole('region', {name: 'Right publishers'});
  await expect(left).toContainText('4 of 5 publishers read'); await expect(left).toContainText('Only in theseInspector Ivo Tamm'); await expect(left).toContainText(/Not named in these[^.]*Ada Quill/);
  await expect(right).toContainText('All 3 publishers read'); await expect(right).toContainText(/Not named in these[^.]*Northgate Holdings/);
  for (const [size, width, height] of [['1440', 1440, 900], ['1111', 1111, 722]] as const) { await page.setViewportSize({width, height});
    for (const dark of [false, true]) { await top(page, '.cv-sides', 20); await settle(page, dark); await shot(page, info, `lens-${size}-read-${dark ? 'dark' : 'blue'}`); } }
  await page.setViewportSize({width: 1440, height: 900}); await top(page, '.cv-field', 20);
  // The same marks stand in another order; none is lost.
  for (const [name, says] of [['By time', 'Ferris Courier was first'], ['By reliability', 'rated publishers report facts reliably'], ['By owner', 'to private owners']] as const) {
    await field.getByRole('button', {name}).click(); await expect(field).toContainText(says); await expect(field.locator('.cv-mark')).toHaveCount(19);
    await settle(page, false); await steadyPicture(page, {path: info.outputPath(`lens-field-${name.slice(3)}-blue.png`), clip: (await field.boundingBox())!, scale: 'css'});
  }
  await field.getByRole('button', {name: 'By side'}).click(); await settle(page, false);
  // No mark stands on another one, and every mark stands in the figure.
  const overlaps = await field.locator('.cv-mark').evaluateAll(nodes => { const boxes = nodes.map(node => node.getBoundingClientRect()); let hits = 0; for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) if (boxes[a].left < boxes[b].right - 1 && boxes[b].left < boxes[a].right - 1 && boxes[a].top < boxes[b].bottom - 1 && boxes[b].top < boxes[a].bottom - 1) hits++; return hits; });
  expect(overlaps).toBe(0);
  const inspector = field.getByRole('button', {name: 'Show The Standard Bearer reporting, Right'});
  await inspector.hover(); await page.waitForTimeout(200); await steadyPicture(page, {path: info.outputPath('lens-field-hover-blue.png'), clip: (await field.boundingBox())!, scale: 'css'});
  // Joins at three times their size.
  const box = (await field.boundingBox())!, axis = (await field.locator('.cv-axis').boundingBox())!, columns = (await sides.locator('.cv-columns').boundingBox())!;
  for (const dark of [false, true]) {
    await settle(page, dark);
    for (const [name, x, y] of [['tabs', box.x + box.width - 300, box.y - 20], ['ground-line', axis.x + axis.width - 300, axis.y - 120], ['columns', columns.x + columns.width / 3 - 150, columns.y - 40]] as const)
      await steadyPicture(page, {path: info.outputPath(`lens-join-${name}-${dark ? 'dark' : 'blue'}.png`), clip: {x, y, width: 300, height: 200}, scale: 'device'});
  }
  // A pressed mark shows its report.
  await settle(page, false); await inspector.click();
  await expect(sides.getByRole('listitem').filter({hasText: 'State permits held up dam repairs for two years'})).toBeFocused();
  await sides.getByRole('button', {name: 'About The Standard Bearer'}).click(); await expect(sides.getByRole('region', {name: 'Publisher assessment'})).toBeVisible();
  await settle(page, false); await shot(page, info, 'lens-1440-found-blue');
  // One side alone, and back.
  await sides.getByRole('button', {name: /^Right 3/}).click(); await expect(sides.getByRole('region', {name: 'Left publishers'})).toHaveCount(0);
  await sides.getByRole('button', {name: /^Right 3/}).click(); await expect(sides.getByRole('region', {name: 'Left publishers'})).toBeVisible();
  // Figures and documents come from the same reading.
  const numbers = lens.getByRole('region', {name: 'Numbers each publisher reports'});
  await expect(numbers.getByRole('link', {name: 'the inspection report of May 2025'})).toHaveAttribute('href', 'https://water.state.example.gov/northgate/inspection-2025.pdf');
  await expect(numbers).toContainText('linked by Coast Wire, Delta Wire');
  for (const dark of [false, true]) { await top(page, '.cv-numbers', 20); await settle(page, dark); await shot(page, info, `lens-1440-figures-${dark ? 'dark' : 'blue'}`); }
  await page.locator('.global-feed-scroll').evaluate(node => { node.scrollTop = node.scrollHeight; }); await settle(page, false); await shot(page, info, 'lens-1440-end-blue');
  await page.setViewportSize({width: 700, height: 860}); await page.locator('.global-feed-scroll').evaluate(node => { node.scrollTop = 0; }); await settle(page, false); await shot(page, info, 'lens-700-story-blue'); expect(await enlarged(page)).toEqual([]);
  await page.setViewportSize({width: 760, height: 860}); await settle(page, false); await shot(page, info, 'lens-760-story-blue');
  expect(await page.locator('.global-feed-scroll').evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  // The next story is one press away, and opens at its top.
  await lens.getByRole('navigation', {name: 'Stories'}).getByRole('button', {name: /^Next story/}).click();
  await expect(lens.getByRole('heading', {level: 1})).toBeFocused(); await expect(lens.getByRole('heading', {level: 1})).not.toHaveText(DAM[0].title);
  expect(models, 'opening, arranging and comparing never start a model run').toEqual([]);
});

/** Every photo that is shown, and none of them larger than the picture itself. */
const enlarged = (page: Page) => page.locator('.coverage-view .cv-photo img').evaluateAll(nodes => (nodes as HTMLImageElement[]).filter(node => getComputedStyle(node).opacity !== '0' && (node.clientWidth > node.naturalWidth * 1.01 || node.clientHeight > node.naturalHeight * 1.01)).map(node => `${node.src} ${node.naturalWidth} in ${node.clientWidth}`));
function feedOf(list: Array<[title: string, publishers: number, photo: string]>) {
  const groups = list.map(([title, publishers, photo], at) => PUBLISHERS.slice(at, at + publishers).map(([name], index) => ({...article(name, index ? `${title}: report ${index}` : title, '', 2 + index), image: photo ? `https://photos.example/${photo}-${at}${index}.jpg` : ''})));
  return {articles: groups.flat(), analysis: {...analysis, clusters: groups.map((records, at) => ({id: 'plate-' + at, leadTitle: list[at][0], summary: '', articleIds: records.map(item => item.id), sourceCount: records.length, topics: [], confidence: 1}))}};
}
const photoOf = (page: Page) => page.locator('.cv-card[data-lead] .cv-photo img');

test('a photo is never drawn larger than it is: the publisher\'s page photo takes the large place', async ({page}) => {
  const feed = feedOf([['Harbour wall rebuilt after the winter storms', 5, 'small'], ['New ferry line opens in the north', 3, 'large']]);
  const {lens} = await open(page, feed, {[feed.articles[1].id]: 'https://photos.example/large-page.jpg'});
  const cards = lens.getByRole('navigation', {name: 'Coverage stories'}).getByRole('button');
  await expect(photoOf(page)).toHaveAttribute('src', /large-page/); await expect(photoOf(page)).toHaveCSS('opacity', '1');
  await expect(cards.first()).toContainText('Harbour wall rebuilt'); expect(await enlarged(page)).toEqual([]);
  await cards.first().click(); await expect(lens.getByRole('heading', {level: 1})).toBeFocused();
  await expect(page.locator('.cv-head .cv-photo img')).toHaveAttribute('src', /large-page/); expect(await enlarged(page)).toEqual([]);
});

test('a photo is never drawn larger than it is: the next story with a sharp photo leads, and World holds world stories only', async ({page}, info) => {
  const feed = feedOf([['Harbour wall rebuilt after the winter storms', 5, 'small'], ['New ferry line opens in the north', 4, 'large'], ['Town club wins the cup on penalties', 3, 'large']]);
  // The publishers' general feeds carry the match report as "World" too; its own section says what it is.
  for (const item of feed.articles.slice(9)) item.link = item.link.replace(/^(https:\/\/[^/]+)\//, '$1/sport/football/');
  const {lens} = await open(page, feed), cards = lens.getByRole('navigation', {name: 'Coverage stories'}).getByRole('button');
  await expect(cards.first()).toContainText('New ferry line opens'); await expect(photoOf(page)).toHaveCSS('opacity', '1');
  await expect(cards.nth(1)).toContainText('Harbour wall rebuilt'); await expect(cards.nth(1).locator('.cv-photo')).toHaveAttribute('data-small', ''); await expect(cards.nth(1).locator('.cv-photo')).toHaveCSS('width', '320px');
  expect(await enlarged(page)).toEqual([]); await settle(page, false); await shot(page, info, 'lens-1440-small-in-row-blue');
  await expect(cards).toHaveCount(2);
  await page.getByRole('button', {name: 'All', exact: true}).first().click();
  await expect(lens.getByRole('button', {name: 'Compare story: Town club wins the cup on penalties'})).toBeVisible();
});

test('a photo is never drawn larger than it is: with no sharp photo at all, the small one stands beside the headline', async ({page}, info) => {
  const feed = feedOf([['Harbour wall rebuilt after the winter storms', 5, 'small'], ['New ferry line opens in the north', 4, 'small']]);
  const {lens} = await open(page, feed), card = lens.locator('.cv-card[data-lead]');
  await expect(card).toContainText('Harbour wall rebuilt'); await expect(card.locator('.cv-photo')).toHaveAttribute('data-small', ''); await expect(photoOf(page)).toHaveCSS('opacity', '1');
  const [photo, words] = [(await card.locator('.cv-photo').boundingBox())!, (await card.locator('strong').first().boundingBox())!];
  expect(Math.round(photo.width)).toBe(320); expect(words.x).toBeGreaterThan(photo.x + photo.width + 10); expect(words.x).toBeLessThan(photo.x + photo.width + 60);
  expect(await enlarged(page)).toEqual([]); await settle(page, false); await shot(page, info, 'lens-1440-small-lead-blue');
  await card.click(); await expect(page.locator('.cv-head .cv-photo')).toHaveAttribute('data-small', ''); expect(await enlarged(page)).toEqual([]); await settle(page, false); await shot(page, info, 'lens-1440-small-story-blue');
});

test('an open story stays over a change of topic until another story is opened, and a cleared selection leaves no bar', async ({page}, info) => {
  // Every story but the dam is in Tech.
  const dam = new Set(DAM.map(item => item.id)), tech = ARTICLES.map(item => dam.has(item.id) ? item : {...item, category: 'TECHNOLOGY'});
  const {lens} = await open(page, {articles: tech, analysis}), title = lens.getByRole('heading', {level: 1});
  await lens.getByRole('button', {name: 'Compare story: ' + DAM[0].title}).click(); await expect(title).toHaveText(DAM[0].title);
  await page.getByRole('button', {name: 'Tech', exact: true}).first().click();
  const row = lens.getByRole('region', {name: 'Stories in Tech'}); await expect(row.getByRole('button')).toHaveCount(4);
  await expect(title).toHaveText(DAM[0].title); await expect(lens.getByRole('region', {name: 'Who covered this story'})).toBeVisible();
  await settle(page, false); await shot(page, info, 'lens-1440-topic-changed-blue');
  const next = (await row.getByRole('button').first().locator('strong').textContent())!;
  await row.getByRole('button').first().click(); await expect(title).toHaveText(next); await expect(row).toHaveCount(0);
  await page.getByRole('button', {name: 'World', exact: true}).first().click(); await expect(title).toHaveText(next);
  await lens.getByRole('button', {name: 'All World stories'}).click(); await expect(lens.getByRole('navigation', {name: 'Coverage stories'})).toBeVisible(); await expect(title).toHaveCount(0);
  await lens.getByRole('button', {name: 'Compare story: ' + DAM[0].title}).click(); await lens.getByRole('button', {name: 'Select this story'}).click();
  const bar = lens.getByRole('region', {name: 'Selected coverage articles'}); await expect(bar).toBeVisible();
  await bar.getByRole('button', {name: 'Clear'}).click(); await expect(bar).toHaveCount(0); await expect(lens.getByRole('button', {name: 'Select articles'})).toHaveAttribute('aria-pressed', 'false');
});

test('a story gets its own headline and summary from what two publishers report, and it can be removed and brought back', async ({page}, info) => {
  test.setTimeout(150_000);
  const {lens, models} = await open(page), title = lens.getByRole('heading', {level: 1}), said = (text: string, ...citations: string[]) => ({text, citations});
  const names = ['Ferris Courier', 'Delta Wire', 'Coast Wire', 'The Meridian'], reports = names.map((name, index) => { const item = DAM.find(article => article.source === name)!; return {id: `A${index + 1}`, link: item.link, title: item.title, publisher: name}; });
  const facts = {headline: 'Northgate dam above Ferris fails and 3,000 people leave the valley', leftOut: 1, model: 'gpt-6-luna', createdAt: ago(0.1), articles: reports,
    facts: [said('The Northgate dam above Ferris failed early in the morning.', 'A1', 'A2', 'A3', 'A4'), said('Governor Ada Quill told 3,000 people to leave.', 'A1', 'A2'), said('Water reached the lower streets of Ferris within an hour.', 'A2', 'A3')],
    differences: [{about: 'Deaths', versions: [said('No deaths are confirmed', 'A1', 'A3'), said('Two people are missing', 'A2')]}, {about: 'Who is responsible', versions: [said('The owner did not repair the wall', 'A4'), said('The state inspected the dam in May', 'A2', 'A3')]}]};
  let kept: unknown = null; const asked: any[] = [];
  await page.route('**/api/predictions/story-facts/lookup', route => route.fulfill({json: {kept}}));
  await page.route('**/api/predictions/story-facts', async route => { asked.push(route.request().postDataJSON()); if (asked.length === 1) return route.fulfill({status: 422, json: {error: 'No fact of this summary stands in the reports of two publishers. Nothing was saved.'}}); await new Promise(done => setTimeout(done, 400)); kept = {facts, recordId: 'wm_story'}; return route.fulfill({json: {kept}}); });
  await page.route('**/api/world-memory/saved-records/trash', route => { expect(route.request().postDataJSON().objectIds).toEqual(['wm_story']); kept = null; return route.fulfill({json: {moved: [{sourceId: 'src_story', title: 'Story summary'}], files: 0, kept: []}}); });
  await page.route('**/api/world-memory/restorable-records/restore', route => { kept = {facts, recordId: 'wm_story'}; return route.fulfill({json: {restored: 1, more: false}}); });
  await lens.getByRole('button', {name: 'Compare story: ' + DAM[0].title}).click(); await expect(title).toHaveText(DAM[0].title);
  await expect(lens.getByText(/^Headline and summary from Ferris Courier, the plainest wording of \d+ publishers\./)).toBeVisible();
  await lens.getByRole('button', {name: 'Write a neutral one'}).click(); const write = lens.getByRole('button', {name: 'Write', exact: true}); await expect(write).toBeEnabled();
  expect(models, 'opening the control asks no model').toEqual([]);
  await settle(page, false); await shot(page, info, 'lens-1440-write-blue');
  await write.click(); await expect(lens.getByRole('alert')).toContainText('Nothing was saved'); await expect(title).toHaveText(DAM[0].title);
  await write.click(); await expect(title).toHaveText(facts.headline); await expect(write).toHaveCount(0);
  expect(asked[1].articles.length).toBeGreaterThan(9); expect(new Set(asked[1].articles.map((item: any) => item.publisher)).size, 'one report of each publisher').toBe(asked[1].articles.length);
  const differ = lens.getByRole('region', {name: 'Reported differently'}); await expect(differ).toContainText('Two people are missing'); await expect(differ.getByRole('button', {name: /^Read Delta Wire/})).toHaveCount(2);
  for (const dark of [false, true]) { await settle(page, dark); await shot(page, info, `lens-1440-own-words-${dark ? 'dark' : 'blue'}`); }
  await page.setViewportSize({width: 620, height: 900}); await settle(page, false); await shot(page, info, 'lens-620-own-words-blue');
  expect(await page.evaluate(() => { const view = document.querySelector('.coverage-view')!, right = view.getBoundingClientRect().right + 1; return [...view.querySelectorAll('.cv-head *, .cv-differ, .cv-differ *')].filter(node => node.getBoundingClientRect().right > right).map(node => node.className || node.tagName); }), 'nothing of the headline or the differences leaves the window').toEqual([]);
  await page.setViewportSize({width: 1440, height: 900});
  await lens.getByRole('button', {name: 'Remove', exact: true}).click(); await expect(title).toHaveText(DAM[0].title); await expect(differ).toHaveCount(0);
  await lens.getByRole('button', {name: 'Undo', exact: true}).click(); await expect(title).toHaveText(facts.headline);
});
