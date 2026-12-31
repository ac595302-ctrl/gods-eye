/** A video, sound or document file named where a picture belongs: a publisher's articles with an .mp4 or .m4a kept an
 * empty frame on every page (22 Dec 2026). */
export const isOtherFile = (value: string) => /^[^?#]+\.(?:mp4|m4v|mov|webm|avi|mkv|m3u8|mp3|m4a|aac|wav|ogg|oga|opus|flac|pdf|zip|html?)(?:[?#]|$)/i.test(value);
/** A publisher logo/default card cannot illustrate an observed event. A feed's own video or sound file is no picture
 * either. */
export function isStoryImage(value?: string): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !/(?:favicon|apple-touch-icon|placeholder|transparent|default[-_/](?:image|wide)|(?:^|[\/_-])logo(?:[\/_.-]|$)|\/programs\/logos?\/)/i.test(url.pathname) && !isOtherFile(value);
  } catch { return false; }
}
