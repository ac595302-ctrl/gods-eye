import type { Page } from '@playwright/test';

// All accounts, items and responses here are synthetic. The pictures live with the app.
const subjects = [
  ['Ledger', 'Factories in Oslo are testing a quieter night shift. The pilot will run on two lines this autumn.', 'city'],
  ['Dispatch', 'A new edition of the field guide has been released with notes from fifteen editors.', 'newsprint'],
  ['Observer', 'Library branches are staying open later on weekdays.', 'archive'],
  ['Newsroom', 'The book behind the exhibition has gone back to print for the third time.', 'binding'],
  ['Press', 'Two years into the survey, foresters are seeing the first signs of recovery along the valley floor.', 'leaves'],
  ['Signal', 'The trial will cover the whole coast by January.', 'receiver'],
  ['Bulletin', 'The project has released its daily counts for the first time.', 'delta'],
  ['Review', 'After a week of rain, the river is open to passenger boats again. Teams will stay on site until the end of the week.', 'water'],
];
export const area = { schema: 'gods-eye.media-source-area/v1', basis: 'publisher-country', countryCode: 'GB', label: 'United Kingdom',
  lat: 54.4027, lng: -2.1163, precision: 'country', eventLocation: false };

export async function postsFixture(page: Page, count = 18) {
  const posts = Array.from({ length: count }, (_, i) => {
    const [publisher, text, picture] = subjects[i % subjects.length];
    const image = '/art/' + picture + '.avif', media = i !== 6 && i !== 11;
    return { id: 'synthetic-' + i, handle: 'fixture-' + i + '.example', publisher: 'Example ' + publisher, url: 'https://example.com/post/' + i,
      lean: ['left', 'center', 'right'][i % 3], bias: ['lean-left', 'center', 'lean-right'][i % 3], text, createdAt: new Date(Date.now() - (i + 1) * 1200000).toISOString(),
      likes: i + 7, replies: i + 1, reposts: 0, sourceArea: i === 7 ? undefined : area,
      ...(media ? { image, images: [{ fullsize: image, thumb: image, alt: publisher, aspect: i % 2 ? 0.75 : 1.9 }] } : {}),
      ...(i % 3 ? {} : { link: { title: 'Read the findings in the full report', url: 'https://example.com/read/' + i } }) };
  });
  const counts = { left: 6, center: 6, right: 6 };
  await page.route('**/api/social/bluesky*', route => route.fulfill({ json: { posts, accounts: [], balance: counts, page: 0, pages: 1, total: posts.length, note: '' } }));
  await page.route('**/api/social/bluesky/seen', route => route.fulfill({ json: { accepted: 1 } }));
  await page.route('**/api/social/bluesky/thread?**', route => route.fulfill({ json: { post: posts[0], parents: [], likes: [], reposts: [], quotes: [], replies: [], problems: [] } }));
  return posts;
}

export function radioFixture() {
  return ['Harbour Radio', 'Coastal News', 'World Service', 'Daily Evening', 'Assembly FM', 'Community Radio'].map((name, i) => ({
    schema: 'gods-eye.radio-station/v1', id: '10000000-2000-3000-4000-00000000000' + i, name,
    country: 'United Kingdom', countryCode: 'GB', language: 'English', tags: ['news'], codec: 'MP3', bitrate: 96, votes: 1,
    homepage: 'https://example.com/' + i, stream: 'https://example.com/radio/' + i, favicon: '', logo: '/api/radio/logo/10000000-2000-3000-4000-00000000000' + i,
    ...(i % 2 ? { sourceArea: { ...area, basis: 'station-country' } } : { place: { lat: 51.5, lng: -0.125 } }),
  }));
}
