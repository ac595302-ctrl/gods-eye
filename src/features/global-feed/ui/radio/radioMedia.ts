import { useSyncExternalStore } from 'react';

/** The app's one radio media element (12 Dec 2026). It is a video element: it plays sound-only stations and shows a
 * station's picture when one arrives. RadioAudio creates it and owns its life; Now playing views borrow it to show the
 * picture. The element moves between its hidden home and the newest view that asks for it within one task, so playback
 * does not stop (a move inside one document keeps a playing element playing, picture-in-picture included). A view in a
 * moved-out window (another document) never takes it: moving it there would restart the stream. */
type Surface = { id: string; box: HTMLElement };

let element: HTMLVideoElement | null = null;
let home: HTMLElement | null = null;
let surfaces: Surface[] = [];
let holder: string | null = null;
let pip = false;
const listeners = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Puts the element in the newest view of its own document, or back home. */
function place() {
  if (!element || !home) return;
  const doc = element.ownerDocument;
  const top = [...surfaces].reverse().find((surface) => surface.box.ownerDocument === doc && surface.box.isConnected);
  const target = top?.box ?? home;
  if (element.parentNode !== target) target.appendChild(element);
  const next = top?.id ?? null;
  if (next !== holder) { holder = next; changed(); }
}

/** A view's box can join the document after the view's own effects run: Global Feed draws into a portal root that its
 * host attaches after them, so on a return from another feature the stage asks before its box is in the page. Such a
 * box is checked again on each of the next 30 frames (about half a second), before they paint. */
const waiting = (doc: Document) => surfaces.some((surface) => surface.box.ownerDocument === doc && !surface.box.isConnected);
let recheck = 0;
function settle() {
  place();
  const doc = element?.ownerDocument, view = doc?.defaultView;
  if (recheck || !doc || !view || !waiting(doc)) return;
  let frames = 30;
  const tick = () => {
    place();
    frames -= 1;
    recheck = element && frames > 0 && waiting(doc) ? view.requestAnimationFrame(tick) : 0;
  };
  recheck = view.requestAnimationFrame(tick);
}

/** RadioAudio hands over its element and the element's hidden home; the release forgets them. */
export function adoptRadioElement(video: HTMLVideoElement, homeBox: HTMLElement) {
  element = video; home = homeBox; place();
  return () => {
    if (element !== video) return;
    element = null; home = null; holder = null; pip = false; changed();
  };
}
export const radioElement = () => element;

/** A Now playing view shows the picture in `box`; the newest view holds it. Returns the release. */
export function borrowRadioElement(id: string, box: HTMLElement) {
  surfaces = [...surfaces.filter((surface) => surface.id !== id), { id, box }];
  settle();
  return () => { surfaces = surfaces.filter((surface) => surface.id !== id); settle(); };
}

export function setRadioPip(value: boolean) { if (pip !== value) { pip = value; changed(); } }
/** Opens or closes the picture-in-picture window (it needs the click that asks for it). */
export async function toggleRadioPip(): Promise<void> {
  const video = element;
  if (!video) return;
  const doc = video.ownerDocument;
  try {
    if (doc.pictureInPictureElement === video) await doc.exitPictureInPicture();
    else if (doc.pictureInPictureEnabled && !video.disablePictureInPicture) await video.requestPictureInPicture();
  } catch { /* the window refused; the picture stays where it is */ }
}
export const radioPipAvailable = () => Boolean(element?.ownerDocument.pictureInPictureEnabled);

export const useRadioHolder = () => useSyncExternalStore(subscribe, () => holder, () => null);
export const useRadioPip = () => useSyncExternalStore(subscribe, () => pip, () => false);
