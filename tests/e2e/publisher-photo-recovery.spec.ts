import { expect, test } from '@playwright/test';
import { overviewAnswers, STORIES } from './overviewAnswers';

test('For You recovers the exact edition in place and never borrows an older picture', async ({ page }, info) => {
  const errors: string[] = [], requests: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({width:1440, height:900});
  await overviewAnswers(page);
  const rows = STORIES.slice(0, 2).map((story, i) => ({
    ...story, image: '',
    canonicalArticleId: 'news_article_photo_' + i, canonicalRevisionId: 'news_revision_photo_' + i,
    ...(i === 0 && {source:'Al Jazeera', contentSnippet:'The new contract comes after several weeks of talks at the port.'}),
  }));
  let resolve: (() => void) | undefined;
  const wait = new Promise<void>(done => { resolve = done; });
  await page.route('**/api/news/feed?**', route => route.fulfill({json:{articles:rows, pagination:{hasMore:false,imagesEnriched:true}}}));
  await page.route('**/api/news/feed/articles/media', async route => {
    const {ids, revisions} = route.request().postDataJSON() as {ids:string[], revisions?:{id:string,revision:string}[]};
    requests.push(...ids);
    await wait;
    await route.fulfill({json:{ images:(revisions || []).map(({id, revision}) => ({
      id, revision:id === rows[0].canonicalArticleId ? revision : 'a_retired_edition',
      image:'https://pictures.test/photo-' + (id === rows[0].canonicalArticleId ? '2' : '4') + '.jpg',
    }))}});
  });
  await page.goto('/dashboard');
  const lead = page.locator('.cw-lead'), second = page.locator('.cw-side-story').filter({ hasText: rows[1].title });
  try {
    await expect(lead).toContainText(rows[0].title);
    await expect(lead).toContainText(rows[0].contentSnippet);
    await expect.poll(() => requests.includes(rows[1].canonicalArticleId)).toBe(true);
    await expect(lead).toHaveAttribute('data-picture','none');
    await expect(second).toHaveAttribute('data-picture','none');
    await page.screenshot({path:info.outputPath('synthetic-missing.png')});
  } finally { resolve!(); }
  await expect(lead.locator('.cw-story-pic img')).toHaveAttribute('src',/photo-2/);
  await expect(lead).not.toHaveAttribute('data-picture','none');
  await expect(second).toHaveAttribute('data-picture','none');
  await expect(second.locator('.cw-story-pic img')).toHaveCount(0);
  expect(requests.filter(id => id === rows[0].canonicalArticleId)).toHaveLength(1);
  await page.screenshot({path:info.outputPath('synthetic-recovered.png')});
  expect(errors).toEqual([]);
});

// Optional playback of the public RSS audit. No model, sign-in, live article or third-party
// request by the browser. Synthetic IDs stand in for the isolated store. Publisher URLs,
// titles and full-size / thumbnail bytes must be from the same production-adapter sample.
test('Command Center decodes the exact Al Jazeera report photographs when RSS omitted them', async ({page},info) => {
  const directory=process.env.GODS_EYE_AJ_RECORDING;
  test.skip(!directory,'Requires a recent public audit recording');
  const {readFileSync}=await import('node:fs');
  const read=(name:string)=>JSON.parse(readFileSync(directory+'/'+name+'.json','utf8'));
  const reports=read('aljazeera-isolated').articles.slice(0,4) as Array<{image:string,link:string,title:string}>;
  const photos=reports.map((report,i)=>{
    const record=read('aj-photo-'+i);
    expect(record.url).toBe(report.image);
    expect(new URL(record.url).hostname).toBe('www.aljazeera.com');
    return record;
  });
  const articles=reports.map((r,i)=>({...r,image:'',canonicalArticleId:'news_article_audit_'+i,canonicalRevisionId:'news_revision_audit_'+i}));
  await overviewAnswers(page);
  await page.route('**/api/news/feed?**',route=>route.fulfill({json:{articles,pagination:{hasMore:false,imagesEnriched:true}}}));
  await page.route('**/api/news/feed/articles/media',route=>{
    const {revisions}=route.request().postDataJSON() as {revisions:{id:string;revision:string}[]};
    const images=revisions.flatMap(({id,revision})=>{
      const i=articles.findIndex(a=>a.canonicalArticleId===id && a.canonicalRevisionId===revision);
      return i<0 ? [] : [{id,revision,image:photos[i].url}];
    });
    return route.fulfill({json:{images}});
  });
  await page.route('**/api/connectors/research/image?**',route=>{
    const query=new URL(route.request().url()).searchParams;
    const file=photos.find(p=>p.url===query.get('url'))?.sizes[query.get('size')==='small'?1:0];
    return file?route.fulfill({contentType:file.mime,body:Buffer.from(file.base64,'base64')}):route.fallback();
  });
  await page.setViewportSize({width:1680,height:1100});
  await page.goto('/dashboard');
  for(const article of reports){
    const story = page.locator('.cw-story').filter({hasText:article.title});
    await expect(story).toHaveCount(1);
    await story.scrollIntoViewIfNeeded();
    const img=story.locator('.cw-story-pic img');
    await expect(img).toHaveCount(1);
    await expect.poll(()=>img.evaluate((el:HTMLImageElement)=>el.naturalWidth)).toBeGreaterThan(0);
    expect(new URL((await img.getAttribute('src'))!,page.url()).searchParams.get('url')).toBe(article.image);
    await expect(story).not.toHaveAttribute('data-picture','none');
  }
  await page.screenshot({path:info.outputPath('public-editions-isolated.png')});
});
