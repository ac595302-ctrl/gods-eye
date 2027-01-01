// The sidebar's expand/collapse motion (owner, 6 Dec 2026: "make sure the sidebar moves/button/expands/collapses at the
// same EXACT time in every scenario or app feature (fast, yet controlled with a nice animation THAT IS PERF FREE)").
//
// Measured in the packaged app before this change: the sidebar animated its width, so the page laid out again on every
// frame. Global Feed painted 6 to 8 frames of the 320 ms motion (gaps up to 149 ms), and a busy feature slowed the
// sidebar itself, because a width animation runs on the page's main thread.
//
// Now the page lays out once, in the frame of the click, at its new width. Every moving part then runs one clock, by
// transform and opacity only, so the compositor draws each frame and the motion keeps its time while the page is busy.
//
// Owner, 11 Dec 2026: "a textured expanded sidebar stays in place after the main one is closed and then shoots back".
// The glass, its shade and the footer were cut by animated clip-paths, and Chromium 152 (Electron 44) runs a clip-path
// animation on the page's main thread. With the page busy, the edge piece (a transform) closed on time while the glass
// stayed open, then jumped. Measured in a test Electron window with the page blocked for 300 ms: the open glass showed
// 42 to 111 px past the moving edge; a clipping box moved by transform stayed on the edge in every frame. So each cut is
// now a box with overflow hidden that slides with the edge while its contents slide back the same distance:
// - the glass is laid out at the open width inside such a box; the edge piece carries the right border and its shadow,
//   and a shade piece (in its own box, which ends where the edge piece begins) carries the rest of the outline;
// - the page content slides with the edge;
// - the selected row's highlight is drawn, while it moves, by a fill in its own box and a cap that carries its rounded
//   end; names fade;
// - the footer buttons glide between their row and their column, and the footer's ground slides with them.

export const SIDEBAR_MS = 320;
export const SIDEBAR_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** The open and closed widths, in px. */
export const SIDEBAR_OPEN = 13.5 * 16, SIDEBAR_CLOSED = 4.75 * 16;
/** The rounded end of the panel, and of a row's highlight. */
const PANEL_RADIUS = 36, PANEL_BORDER = 1, ROW_MARGIN = 8, ROW_CAP = 56;

export type SidebarFootPlace = { rects: DOMRect[]; height: number; rows: number[] };

/** Where the footer's buttons are now, before the state changes. */
export function measureSidebarFoot(root: HTMLElement | null): SidebarFootPlace | null {
  const foot = root?.querySelector<HTMLElement>('[data-sidebar-foot]');
  if (!foot || !root) return null;
  const rows = [...root.querySelectorAll('.sidebar-nav-row')].map(item => {
    const rect = item.getBoundingClientRect();
    return rect.top + rect.height / 2;
  });
  return { rows, rects: [...foot.querySelectorAll<HTMLElement>('[data-sidebar-foot-item]')].map(item => item.getBoundingClientRect()), height: foot.offsetHeight };
}

/** The least distance that is still drawn as a motion. */
export const SIDEBAR_REHEARSAL = 0.25;

/** `rehearse`: the motion plays where the sidebar stands, too small to be seen (platform/drawingRehearsal.ts). */
type Motion = { from: number; to: number; root: HTMLElement; foot: SidebarFootPlace | null; rehearse?: boolean };

// A cutting box is laid out at the open width; at width w its right end is at w, and what it holds is shifted back.
const cutPlace = (width: number) => `translateX(${width - SIDEBAR_OPEN}px)`;
const heldPlace = (width: number) => `translateX(${SIDEBAR_OPEN - width}px)`;
const edgePlace = (width: number) => `translateX(${width - 2 * PANEL_RADIUS}px)`;
// The selected row's highlight ends a border and a margin before the panel's edge.
const highlightEnd = (width: number) => width - 2 * PANEL_BORDER - 2 * ROW_MARGIN;
const rowCutPlace = (width: number) => `translateX(${highlightEnd(width) - highlightEnd(SIDEBAR_OPEN)}px)`;
const rowHeldPlace = (width: number) => `translateX(${highlightEnd(SIDEBAR_OPEN) - highlightEnd(width)}px)`;
const rowCapPlace = (width: number) => `translateX(${highlightEnd(width) - ROW_CAP}px)`;

/** Plays the motion after the state has changed (the DOM is in its moving form). `finished` resolves when every part has
 * finished; each part then holds its last frame until `release`. Call `release` in the same commit that puts the DOM back
 * in its rest form: released earlier, a frame shows the moving form with nothing on it (the open-width glass unclipped,
 * the edge piece at its start), which the owner saw as the sidebar ghosting and flickering after it moved (9 Dec 2026). */
export function playSidebarMotion({ from, to, root, foot, rehearse }: Motion): { finished: Promise<void>; finish: () => void; release: () => void } {
  const timing: KeyframeAnimationOptions = { duration: SIDEBAR_MS, easing: SIDEBAR_EASE, fill: 'both' };
  const animations: Animation[] = [];
  const play = (element: Element | null | undefined, keyframes: Keyframe[], options: KeyframeAnimationOptions = timing) => {
    if (element) animations.push(element.animate(keyframes, options));
  };
  const opening = to > from;

  const cut = (box: Element | null, held: Element | null | undefined) => {
    play(box, [{ transform: cutPlace(from) }, { transform: cutPlace(to) }]);
    play(held, [{ transform: heldPlace(from) }, { transform: heldPlace(to) }]);
  };
  cut(root.querySelector('[data-sidebar-cut]'), root.querySelector('[data-sidebar-glass]'));
  cut(root.querySelector('[data-sidebar-shade-cut]'), root.querySelector('[data-sidebar-shade]'));
  play(root.querySelector('[data-sidebar-edge]'), [{ transform: edgePlace(from) }, { transform: edgePlace(to) }]);
  // The page keeps its place beside the edge: laid out at the new width, it starts where it was and slides with the edge.
  play(document.querySelector('[data-sidebar-follower]'), [{ transform: `translateX(${from - to}px)` }, { transform: 'none' }]);

  for (const row of root.querySelectorAll<HTMLElement>('.sidebar-nav-item.liquid-active')) {
    play(row.querySelector('[data-sidebar-row-cut]'), [{ transform: rowCutPlace(from) }, { transform: rowCutPlace(to) }]);
    play(row.querySelector('[data-sidebar-row-fill]'), [{ transform: rowHeldPlace(from) }, { transform: rowHeldPlace(to) }]);
    play(row.querySelector('[data-sidebar-row-line-cut]'), [{ transform: rowCutPlace(from) }, { transform: rowCutPlace(to) }]);
    play(row.querySelector('[data-sidebar-row-line]'), [{ transform: rowHeldPlace(from) }, { transform: rowHeldPlace(to) }]);
    play(row.querySelector('[data-sidebar-row-cap]'), [{ transform: rowCapPlace(from) }, { transform: rowCapPlace(to) }]);
  }
  // Names come in behind the opening edge; closing plays the same fade backwards (owner, 19 Dec 2026: closing "moves faster
  // than expanding": the names were gone after a tenth of the motion).
  const names = rehearse ? to === SIDEBAR_OPEN
    ? [{ opacity: 0.985, transform: 'translateX(-0.25px)' }, { opacity: 1, transform: 'none' }]
    : [{ opacity: 0.003, transform: 'translateX(-0.25px)' }, { opacity: 0, transform: 'none' }]
    : opening
    ? [{ opacity: 0, transform: 'translateX(-6px)' }, { opacity: 0, transform: 'translateX(-6px)', offset: 0.12 }, { opacity: 1, transform: 'none' }]
    : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-6px)', offset: 0.88 }, { opacity: 0, transform: 'translateX(-6px)' }];
  for (const name of root.querySelectorAll('.sidebar-nav-name')) play(name, names);
  // The app's name and its mark change places by their own transition; here they only stand in for it.
  if (rehearse) for (const [part, shown] of [['.sidebar-head > span', to === SIDEBAR_OPEN], ['.sidebar-logo', to !== SIDEBAR_OPEN]] as const) {
    play(root.querySelector(part), [{ opacity: shown ? 0.96 : 0.003, scale: '.999' }, { opacity: shown ? 1 : 0, scale: '1' }], { ...timing, easing: 'linear' });
  }

  // The footer: each button glides from where it was; the footer's ground and its top rule move with them.
  const footer = root.querySelector<HTMLElement>('[data-sidebar-foot]');
  // Not in the rehearsal: its sample card draws such buttons, and the browser counts their return to rest as a layout shift.
  if (footer && foot && !rehearse) {
    // Grid tracks change with the available height. Move each center from
    // its previous position on the same clock as the footer.
    root.querySelectorAll('.sidebar-nav-row').forEach((row, index) => {
      const rect = row.getBoundingClientRect();
      const delta = foot.rows[index] - (rect.top + rect.height / 2);
      if (Math.abs(delta) > 0.5) play(row, [{transform:`translateY(${delta}px)`}, {transform:'translateY(0px)'}]);
    });
    const items = [...footer.querySelectorAll<HTMLElement>('[data-sidebar-foot-item]')];
    items.forEach((item, index) => {
      const before = foot.rects[index];
      if (!before) return;
      const now = item.getBoundingClientRect();
      // Centre to centre: a button is a little wider in the closed column than in the open row.
      const dx = before.left + before.width / 2 - now.left - now.width / 2, dy = before.top + before.height / 2 - now.top - now.height / 2;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      play(item, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0px, 0px)' }], { ...timing, composite: 'add' });
    });
    const tall = Math.max(foot.height, footer.offsetHeight), rise = (height: number) => Math.max(0, tall - height);
    const first = rise(foot.height), last = rise(footer.offsetHeight);
    const ground = [{ transform: `translateY(${first}px)` }, { transform: `translateY(${last}px)` }];
    play(footer.querySelector('[data-sidebar-foot-ground]'), ground);
    play(footer.querySelector('[data-sidebar-foot-glass]'), [{ transform: `translateY(${-first}px)` }, { transform: `translateY(${-last}px)` }]);
    play(footer.querySelector('[data-sidebar-foot-rule]'), [{transform:`translateY(${first-last}px)`}, {transform:'translateY(0px)'}]);
  }

  // One clock. The browser may start the parts a frame apart when the page is busy (seen on a slow machine, 22 Dec 2026):
  // the first part that starts gives its time to every other part.
  void Promise.race(animations.map(animation => animation.ready)).then(() => {
    const start = animations.find(animation => animation.startTime !== null)?.startTime;
    if (start !== undefined) for (const animation of animations) if (animation.playState === 'running' && animation.startTime !== start) animation.startTime = start;
  }, () => undefined);

  const finished = Promise.all(animations.map(animation => animation.finished.catch(() => undefined))).then(() => undefined);
  return {
    finished,
    finish: () => { for (const animation of animations) animation.finish(); },
    release: () => { for (const animation of animations) animation.cancel(); },
  };
}
