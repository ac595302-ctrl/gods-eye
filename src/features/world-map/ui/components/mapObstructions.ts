/** Sliding rails occupy their final slot from the moment they open. Measuring
 * the spring's intermediate translation shifts Fit and reflows the free lane
 * on every frame. Floating cards retain their actual, operator-chosen position. */
export function obstructionBounds(element: HTMLElement) {
  const rail = element.matches('.map-layer-rail, .map-geo-rail');
  const parent = element.offsetParent;
  if (!rail || !parent) return element.getBoundingClientRect();
  const frame = parent.getBoundingClientRect();
  const left = frame.left + element.offsetLeft, top = frame.top + element.offsetTop;
  const width = element.offsetWidth, height = element.offsetHeight;
  return { left, top, width, height, right: left + width, bottom: top + height };
}

/** How far the visible side panels ([data-map-obstruction="left"|"right"], data-visible="true") reach into the map
 * from each edge, in CSS px. Shared by the World View dock and the globe's news cards. */
export function mapObstructions(parent: ParentNode, bounds: DOMRect): { left: number; right: number; bottom: number } {
  let left = 0, right = 0, bottom = 0;
  for (const blocker of parent.querySelectorAll<HTMLElement>('[data-map-obstruction]')) {
    if (blocker.dataset.visible !== 'true' || !blocker.getClientRects().length) continue;
    const rect = obstructionBounds(blocker);
    if (blocker.dataset.mapObstruction === 'left') left = Math.max(left, rect.right - bounds.left);
    if (blocker.dataset.mapObstruction === 'right') right = Math.max(right, bounds.right - rect.left);
    if (blocker.dataset.mapObstruction === 'bottom') bottom = Math.max(bottom, bounds.bottom - rect.top);
  }
  return { left: Math.max(0, left), right: Math.max(0, right), bottom: Math.max(0, bottom) };
}

/** A translated card can move without resizing. Publish its committed geometry change to its
 * own map once after release, without observing styles or measuring during a drag. */
export const MAP_OBSTRUCTION_MOVED = 'world-map-obstruction-moved';
export function notifyMapObstructionMoved(card: HTMLElement | null) {
  const host = card?.ownerDocument.defaultView;
  if (card && host) card.dispatchEvent(new host.Event(MAP_OBSTRUCTION_MOVED, { bubbles: true }));
}

/** Both the dock and the globe share a parent with every marker and story. Only a panel joining,
 * leaving, sliding or resizing can change the free lane. Reconnecting a ResizeObserver for every
 * label change used to trigger layout twice, even with the camera in motion. */
export function observeMapObstructions(
  parent: HTMLElement, frame: HTMLElement, measure: () => void, includeCameraTray = false,
) {
  const host = parent.ownerDocument.defaultView!;
  const selector = includeCameraTray ? '[data-map-obstruction],.world-camera-tray' : '[data-map-obstruction]';
  const resize = new host.ResizeObserver(measure);
  const observed = new Set<Element>();
  const updateTargets = () => {
    const next = new Set(parent.querySelectorAll(selector));
    for (const node of observed) if (!next.has(node)) {
      resize.unobserve(node);
      observed.delete(node);
    }
    for (const node of next) if (!observed.has(node)) {
      resize.observe(node);
      observed.add(node);
    }
  };
  let pending = 0, settle = 0;
  const schedule = () => {
    if (!pending) pending = host.requestAnimationFrame(() => {
      pending = 0;
      measure();
    });
  };
  const includesPanel = (nodes: NodeList) => {
    for (const node of nodes) {
      if (node.nodeType !== 1) continue;
      const element = node as Element;
      if (element.matches(selector) || (element.childElementCount && element.querySelector(selector))) return true;
    }
    return false;
  };
  const changes = new host.MutationObserver(records => {
    let moved = false, joinedOrLeft = false;
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.attributeName === 'data-map-obstruction') joinedOrLeft = true;
        else if ((record.target as Element).matches(selector)) moved = true;
      } else if (!(record.target as Element).closest('.world-globe-frame')
        && (includesPanel(record.addedNodes) || includesPanel(record.removedNodes))) {
        joinedOrLeft = true;
      }
      if (joinedOrLeft) break;
    }
    if (!moved && !joinedOrLeft) return;
    if (joinedOrLeft) updateTargets();
    schedule();
    // A translated rail need not change size. Measure once more after its spring settles.
    host.clearTimeout(settle);
    settle = host.setTimeout(schedule, 500);
  });
  resize.observe(frame);
  updateTargets();
  const committed = (event: Event) => {
    if (observed.has(event.target as Element)) schedule();
  };
  parent.addEventListener(MAP_OBSTRUCTION_MOVED, committed);
  parent.addEventListener('transitionend', committed);
  changes.observe(parent, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['data-map-obstruction', 'data-visible', 'data-open'],
  });
  measure();
  return () => {
    parent.removeEventListener(MAP_OBSTRUCTION_MOVED, committed);
    parent.removeEventListener('transitionend', committed);
    changes.disconnect();
    resize.disconnect();
    host.clearTimeout(settle);
    host.cancelAnimationFrame(pending);
  };
}
