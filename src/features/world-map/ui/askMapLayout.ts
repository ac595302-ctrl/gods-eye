export const ASK_MAP_DEFAULT_WIDTH = 740;
/** The narrowest map that holds Ask Map's full view; below it, Expand gives a tall dock. */
export const ASK_MAP_FULL_VIEW_WIDTH = 960;

/** Keep research in the free lane between the map's live panels. */
export function askMapLayout(width: number, height: number, left: number, right: number, requestedWidth: number, expanded: boolean) {
  const margin = 12;
  const laneStart = Math.max(margin, left + margin);
  const laneEnd = Math.min(width - margin, right - margin);
  const laneWidth = Math.max(0, laneEnd - laneStart);
  // Three panels cannot fit on narrow screens. Use a bounded bottom sheet,
  // never push the map or silently hide its existing controls.
  const narrow = laneWidth < 300;
  const available = narrow ? Math.max(0, width - margin * 2) : laneWidth;
  // In the middle of the map, with the wider rail's width kept clear on both sides (owner, 29 Nov 2026: it looked uneven
  // over the closed rail's side); wider than the middle only when both rails are closed. Too narrow a middle: the lane.
  const side = Math.max(left, width - right), middle = width - 2 * (side + margin), centred = !narrow && middle >= 420;
  const panelWidth = Math.min(centred ? middle : available, expanded ? 800 : requestedWidth);
  // A landscape dock leaves most of the globe visible. Narrow docks need
  // more vertical room for wrapped controls; expansion still offers the full
  // research workspace. Neither mode changes the mounted chat or its state.
  const compactHeight = panelWidth < 480 ? 520 : Math.min(380, Math.max(300, height * .44));
  return {
    // The globe fills the map viewport, not the lane between overlays. Keep
    // research beneath its center unless the open panel would hit an overlay.
    // The pill remains at 50% even when the panel needs this collision offset.
    left: narrow || centred ? width / 2 : Math.max(laneStart + panelWidth / 2, Math.min(width / 2, laneEnd - panelWidth / 2)),
    width: panelWidth,
    height: Math.max(0, Math.min(expanded ? 760 : compactHeight, height - 100)),
    narrow,
  };
}
