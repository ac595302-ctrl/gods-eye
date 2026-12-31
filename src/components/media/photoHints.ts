import { WindowCache } from '../../platform/windowCache';

/** Photos that this window has drawn. One that returns is drawn with the text around it: an asynchronous decode painted the
 * card first and the photo some frames later, on every return to a screen (22 Dec 2026). A new photo still decodes on its
 * own, so it never holds up the text. Addresses only, the newest 800 and at most 256 KB; empty after ten quiet minutes. */
const drawn = new WindowCache<true | 'whole'>('photos', 800, 256 * 1024);
/** Photos that did not load, and when: a record that opens again does not draw their place first and take it away. They are
 * asked for again when a screen opens five minutes later. */
const broken = new WindowCache<number>('broken-photos', 200, 64 * 1024), TRY_AGAIN_MS = 5 * 60_000;
/** `whole`: its shape is far from its place's, so it is shown whole. It is so in the first frame when it returns. */
export function notePhoto(src: string, whole = false) { broken.delete(src); if (src.length < 2000) drawn.set(src, whole || drawn.get(src) === 'whole' ? 'whole' : true); }
export const wholePhotoDrawn = (src: string) => drawn.get(src) === 'whole';
export function noteBrokenPhoto(src: string) { drawn.delete(src); if (src.length < 2000) broken.set(src, Date.now()); }
/** `opened` is when the screen opened, so the answer stays the same while it is on show. */
export const brokenPhoto = (src: string, opened = Date.now()) => (broken.get(src) ?? -Infinity) > opened - TRY_AGAIN_MS;
/** Reads the first of these photos that loads, ahead of the picture that shows it. */
export async function readPhotoAhead(sources: string[]) {
  for (const src of sources) {
    if (brokenPhoto(src)) continue;
    if (drawn.has(src)) return;
    const photo = new Image(); photo.src = src;
    if (await photo.decode().then(() => true, () => false)) return notePhoto(src);
    noteBrokenPhoto(src);
  }
}
/** This window has drawn this photo a moment ago: it is there with the text. */
export const drawnPhoto = (src: string) => drawn.has(src);
export const photoHints = (src: string, loading: 'eager' | 'lazy' = 'lazy') => drawn.has(src)
  ? { loading: 'eager' as const, decoding: 'sync' as const } : { loading, decoding: 'async' as const };
