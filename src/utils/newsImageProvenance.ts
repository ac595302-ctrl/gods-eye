/** Exact media assets formerly assigned by God's Eye as article fallbacks. */
const APP_STOCK_IMAGE_KEYS = new Set([
  'images.unsplash.com/photo-1504711434969-e33886168f5c',
  'images.unsplash.com/photo-1526374965328-7f61d4dc18c5',
  'images.unsplash.com/photo-1451187580459-43490279c0fa',
  'images.unsplash.com/photo-1518770660439-4636190af475',
  'images.unsplash.com/photo-1550751827-4bd374c3f58b',
  'images.pexels.com/photos/73833/rocket-launch-rocket-take-off-space-ship-73833.jpeg',
  'images.pexels.com/photos/6801648/pexels-photo-6801648.jpeg',
  'images.pexels.com/photos/208674/pexels-photo-208674.jpeg',
  'images.pexels.com/photos/373543/pexels-photo-373543.jpeg',
  'images.pexels.com/photos/518543/pexels-photo-518543.jpeg',
]);

/** Query strings can change resolution; the original asset path identifies it. */
export function isAppStockNewsImageUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    return APP_STOCK_IMAGE_KEYS.has(`${url.hostname.toLowerCase()}${url.pathname.replace(/\/+$/, '')}`);
  } catch {
    return false;
  }
}
