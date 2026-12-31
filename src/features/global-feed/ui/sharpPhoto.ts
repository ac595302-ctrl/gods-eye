import {isStoryImage} from '../../../shared/newsStoryImage';
import {retainRecoveredNewsMedia} from '../runtime/recoveredNewsMedia';

/** A photo is never drawn larger than it is (22 Dec 2026: a feed's thumbnail filled the large place of Coverage Lens).
 * This file knows how large a photo is, which address to try first, and asks for the publisher's own page photo when the
 * feed's photo is too small for its place. */
export interface PhotoSize { width: number; height: number }

/** Photos this window has loaded, by address: the newest 400 (about 60 KB of text and numbers, no picture). */
const sizes = new Map<string, PhotoSize>();
export function noteSize(address: string, size: PhotoSize) {
  sizes.delete(address); sizes.set(address, size);
  if (sizes.size > 400) sizes.delete(sizes.keys().next().value!);
}
export const sizeOf = (address: string) => sizes.get(address);

/** It covers its place without being enlarged (a hair of tolerance for places with a fraction of a pixel). */
export const covers = (photo: PhotoSize, place: PhotoSize) => photo.width >= place.width * 0.99 && photo.height >= place.height * 0.99;

/** The width that a publisher writes into the photo's address, when it does. Only an order to try in: the photo itself is
 * measured before it is shown. */
export function widthInAddress(address: string): number | null {
  const found = [/[?&](?:w|width|imwidth|resize)=(\d{2,4})\b/i, /\/ace\/standard\/(\d{2,4})\//i, /[=_-]w(\d{2,4})(?:[=&?/-]|$)/i, /[/_-](\d{2,4})x\d{2,4}(?:[./?_-]|$)/i, /_16x9_(\d{3,4})\./i]
    .map(rule => address.match(rule)).find(Boolean);
  return found ? Number(found[1]) : null;
}

/** Sharp enough for this screen first, then unknown, then just large enough, then too small. Equal ones keep their order. */
export function photoOrder(addresses: string[], width: number, density: number): string[] {
  const rank = (address: string) => {
    const known = sizes.get(address)?.width ?? widthInAddress(address);
    if (known === null) return 2;
    return known > 3200 ? 1 : known >= width * Math.min(density, 2) ? 3 : known >= width ? 1 : 0;
  };
  return addresses.map((address, at) => ({address, at, rank: rank(address)})).sort((a, b) => b.rank - a.rank || a.at - b.at).map(item => item.address);
}

/** The page photo of an article, through the app's bounded recovery owner (eight addresses at a time, one request at a
 * time). '' when it has none. The newest 120 answers are kept in this window; a failed request is not an answer. */
const found = new Map<string, string>(), waiting = new Map<string, Array<(image: string) => void>>();
let running = false;
export const pagePhotoNow = (id: string) => found.get(id);
export function pagePhoto(id: string): Promise<string> {
  const known = found.get(id);
  if (known !== undefined) return Promise.resolve(known);
  return new Promise(resolve => {
    waiting.set(id, [...(waiting.get(id) || []), resolve]);
    if (!running) { running = true; setTimeout(() => void ask(), 40); }
  });
}
async function ask() {
  while (waiting.size) {
    const batch = [...waiting].slice(0, 8); for (const [id] of batch) waiting.delete(id);
    let images: Array<{id: string; image: string}> | undefined;
    try {
      const response = await fetch('/api/news/feed/articles/media', {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ids: batch.map(([id]) => id), larger: true}), signal: AbortSignal.timeout(12_000)});
      if (response.ok) images = ((await response.json()) as {images?: Array<{id: string; image: string}>}).images || [];
    } catch { images = undefined; }
    for (const [id, listeners] of batch) {
      const image = images?.find(row => row.id === id)?.image || '', usable = isStoryImage(image) ? image : '';
      if (images) { found.delete(id); found.set(id, usable); while (found.size > 120) found.delete(found.keys().next().value!); }
      listeners.forEach(listener => listener(usable));
    }
  }
  running = false;
}
/** An article that came without any photo keeps the recovered one in the open feed, as its own cards do. */
export const keepRecovered = (id: string, image: string) => retainRecoveredNewsMedia([{id, image}]);
