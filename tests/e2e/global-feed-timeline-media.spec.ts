import { expect, test } from '@playwright/test';

// Timeline with retained videos and Bluesky posts (owner, 24 Nov 2026). SYNTHETIC Memory answer in the route's shape;
// the Timeline component itself makes no request (data-source-fetches="none").
const poster = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#1d3448"/></svg>');
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

test('Timeline shows retained videos and posts beside articles, filters them, and opens each in place', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const reads: string[] = [];
  await page.route('**/api/global-feed/timeline/retained?**', (route) => { reads.push(new URL(route.request().url()).searchParams.get('category')!); return route.fulfill({ json: {
    category: 'ALL', readAt: new Date().toISOString(),
    videos: [{ id: 'video-1', title: 'Giants film session', url: 'https://www.youtube.com/watch?v=abcDEF12345', publishedAt: minutesAgo(30), source: 'Fixture Channel', image: poster,
      meta: { key: 'video:youtube:abcDEF12345', platform: 'youtube', platformId: 'abcDEF12345', channel: { id: 'UCfixture', name: 'Fixture Channel', url: 'https://www.youtube.com/channel/UCfixture' }, live: 'none', hashtags: [], categories: ['SPORTS'] } }],
    posts: [{ id: 'post-1', title: 'Markets open higher on rate hopes.', url: 'https://bsky.app/profile/wire.example/post/p1', publishedAt: minutesAgo(10), source: 'Fixture Wire',
      meta: { uri: 'at://did:plc:wire/app.bsky.feed.post/p1', author: { did: 'did:plc:wire', handle: 'wire.example', displayName: 'Fixture Wire' }, stats: { likes: 4, reposts: 1, replies: 0 }, publisherRating: { lean: 'center', bias: 'center' } } }],
  } }); });
  await page.route('**/api/social/bluesky/thread?**', (route) => route.fulfill({ json: { post: { id: 'at://did:plc:wire/app.bsky.feed.post/p1', url: 'https://bsky.app/profile/wire.example/post/p1', handle: 'wire.example', publisher: 'Fixture Wire', lean: 'center', bias: 'center', text: 'Markets open higher on rate hopes.', createdAt: minutesAgo(10), likes: 4, reposts: 1, replies: 0 },
    parents: [], replies: [], likes: [], reposts: [], quotes: [], problems: [] } }));
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('/dashboard/global-feed');
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  const timeline = page.getByTestId('global-feed-timeline');
  await expect(timeline).toHaveAttribute('data-source-fetches', 'none');
  await expect(timeline.locator('[data-entry-kind=video]')).toContainText('Giants film session');
  await expect(timeline.locator('[data-entry-kind=post]')).toContainText('Markets open higher on rate hopes.');
  await page.screenshot({ path: info.outputPath('timeline-media.png') });

  const shownGroup = timeline.getByRole('group', { name: 'Show in the timeline' });
  await shownGroup.getByRole('button', { name: /^Videos/ }).click();
  await expect(timeline.locator('[data-entry-kind=video]')).toHaveCount(0);
  await shownGroup.getByRole('button', { name: /^Videos/ }).click();
  await page.getByPlaceholder('Search the feed').fill('markets');
  await expect(timeline.locator('[data-entry-kind=video]')).toHaveCount(0);
  await expect(timeline.locator('[data-entry-kind=post]')).toHaveCount(1);

  await timeline.locator('[data-entry-kind=post]').getByRole('button', { name: 'Open conversation' }).click();
  await expect(page.getByRole('dialog', { name: 'Post by Fixture Wire' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByPlaceholder('Search the feed').fill('');
  await timeline.locator('[data-entry-kind=video]').getByRole('button', { name: 'Play in Watch' }).click();
  await expect(page.getByRole('button', { name: 'Watch', exact: true })).toHaveClass(/is-active/);
  expect(reads[0]).toBe('ALL');
  expect(errors).toEqual([]);
});
