/** Never retry the same broken fallback from its own error event. */
export function tryImageFallback(image: HTMLImageElement, fallback: string) {
  const current = image.getAttribute('src') || '';
  const resolvedFallback = new URL(fallback, image.ownerDocument.baseURI).href;
  if (current === fallback || image.src === resolvedFallback) return false;
  image.src = fallback;
  return true;
}
