import assert from 'node:assert/strict';
import { isAppStockNewsImageUrl } from '../src/utils/newsImageProvenance';

const retiredAssets = [
  'https://images.unsplash.com/photo-1504711434969-e33886168f5c',
  'https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5',
  'https://images.unsplash.com/photo-1451187580459-43490279c0fa',
  'https://images.unsplash.com/photo-1518770660439-4636190af475',
  'https://images.unsplash.com/photo-1550751827-4bd374c3f58b',
  'https://images.pexels.com/photos/73833/rocket-launch-rocket-take-off-space-ship-73833.jpeg',
  'https://images.pexels.com/photos/6801648/pexels-photo-6801648.jpeg',
  'https://images.pexels.com/photos/208674/pexels-photo-208674.jpeg',
  'https://images.pexels.com/photos/373543/pexels-photo-373543.jpeg',
  'https://images.pexels.com/photos/518543/pexels-photo-518543.jpeg',
];
for (const url of retiredAssets) {
  assert.equal(isAppStockNewsImageUrl(url), true, url);
  assert.equal(isAppStockNewsImageUrl(`${url}?w=900&auto=format`), true, `${url} query variant`);
}
assert.equal(isAppStockNewsImageUrl('https://images.unsplash.com/photo-real-publisher'), false);
assert.equal(isAppStockNewsImageUrl('https://publisher.example.com/photos/518543/pexels-photo-518543.jpeg'), false);
assert.equal(isAppStockNewsImageUrl(''), false);
assert.equal(isAppStockNewsImageUrl('not-a-url'), false);
console.log('Retired news stock-image provenance tests passed.');
