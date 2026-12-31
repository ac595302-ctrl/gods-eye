const SIZED = /^\/api\/(?:connectors\/research\/image\?url=|news\/canonical\/revisions\/[^/?]+\/photo$)/;
/** The thumbnail address of a picture the app itself serves, for a list row, a card strip or a map node. Any other address
 * is returned as it is. The full picture stays at the original address. */
export function smallPictureUrl(url: string): string {
  return SIZED.test(url) ? url + (url.includes('?') ? '&' : '?') + 'size=small' : url;
}
