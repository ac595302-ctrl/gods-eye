import { captureRect, MIN_MAP_FRAME, type MapFrameSelection, type MapSnapFrame } from '../mapCaptureGeometry';

/** Resize the real renderer, never cut a rectangle out of a larger provider
 * image. Attribution in the bottom corners moves with the native viewport.
 * The optional strip has its own space above or below it, inside the final picture. */
export function prepareMapFrame(main: HTMLElement, options: {
  frame: MapSnapFrame; selection?: MapFrameSelection; hidePanels: boolean; title: boolean;
}) {
  const globe = main.querySelector<HTMLElement>(':scope > .world-globe-host');
  const map = globe?.querySelector<HTMLElement>('.world-globe-frame gmp-map-3d');
  const surface = map?.closest<HTMLElement>('.world-globe-frame');
  const title = options.title && main.querySelector<HTMLElement>(':scope > .world-capture-title');
  if (!globe || !map || !surface || main.querySelector('.world-map-availability-notice'))
    throw Error('Wait for the 3D map to load, then take the picture again.');
  if (surface.dataset.hologram === 'true') throw Error('Return to World Map before taking a picture.');
  const doc = main.ownerDocument;
  if (doc.querySelector('[data-snap-ancestor], main[data-snapping]') || main.dataset.snapping) throw Error('A picture is already being taken.');
  if (options.title && !title) throw Error('Wait for the title to appear and try again.');
  const start = main.getBoundingClientRect();
  const frame = captureRect(start, options.frame, options.selection);
  const x = frame.left - start.left, y = frame.top - start.top;
  const properties = ['--snap-left', '--snap-top', '--snap-width', '--snap-height', '--snap-map-height'];
  const ancestors: HTMLElement[] = [];
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    for (const ancestor of ancestors) delete ancestor.dataset.snapAncestor;
    delete main.dataset.snapping;
    for (const key of properties) main.style.removeProperty(key);
  };
  try {
    main.dataset.snapping = options.hidePanels ? 'map' : 'all';
    const set = (i: number, value: number) => main.style.setProperty(properties[i], value + 'px');
    set(0, x); set(1, y); set(2, frame.width); set(3, frame.height);
    // Let the map and the strip share the same sub-pixel edge. Rounding one side
    // independently can leave a seam on vertical frames at Retina density.
    const strip = title ? title.getBoundingClientRect().height : 0;
    const header = title && title.classList.contains('world-cinema-title') ? strip : 0;
    const height = frame.height - strip;
    if (header) set(1, y + header);
    if (frame.width < MIN_MAP_FRAME.width || height < MIN_MAP_FRAME.height || (title && (strip < 24 || strip > frame.height * .42)))
      throw Error('The map is too small for this frame. Enlarge it or choose a wider picture.');
    set(4, height);
    const look = surface.dataset.mapTheme;
    // A desktop capture also sees small notifications, drag previews and
    // pointer-transparent portals. Mask siblings of this path for the copy
    // itself, after any long tile wait, including siblings mounted mid-copy.
    const isolate = () => {
      if (restored || !main.isConnected) throw Error('Open World Map again before taking this picture.');
      for (let node = main.parentElement; node; node = node.parentElement) {
        node.dataset.snapAncestor = '';
        ancestors.push(node);
        if (node === doc.body) break;
      }
    };
    const assertFits = () => {
      const box = map.getBoundingClientRect(), bounds = main.getBoundingClientRect();
      if (restored || !map.isConnected || !main.isConnected || doc.hidden ||
          (ancestors.length && ancestors.some((parent, index) =>
            (index === 0 ? main : ancestors[index - 1]).parentElement !== parent || parent.dataset.snapAncestor === undefined)) ||
          doc.querySelector('dialog:modal, :popover-open') ||
          surface.dataset.hologram === 'true' || surface.dataset.mapTheme !== look ||
          main.querySelector('.world-map-availability-notice') ||
          [bounds.left - start.left, bounds.top - start.top, bounds.width - start.width, bounds.height - start.height,
            box.left - frame.left, box.top - frame.top - header, box.width - frame.width, box.height - height,
            title ? title.getBoundingClientRect().height - strip : 0].some(delta => Math.abs(delta) > 1))
        throw Error('The map frame moved. Wait for the map to settle and try again.');
    };
    return { restore, assertFits, isolate, look, rect: frame };
  } catch (error) {
    restore();
    throw error;
  }
}
