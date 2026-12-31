import type { IconSetName } from '../shared/sheetDocument';

/** The icons of format rule icon sets (F-407 C1d-4b), drawn by the app in a 16 × 16 box: arrows, lights, signs,
 * symbols, flags, stars, ratings, quarters and boxes, each set from its lowest icon to its highest, as Excel orders
 * them. Each icon is layers of SVG path data with a fill, so the grid (canvas Path2D) and the panel (SVG) draw the same
 * shapes. */

export type IconLayer = { d: string; fill: string };
export type IconGlyph = IconLayer[];

const GREEN = '#1aa55a', YELLOW = '#f2b705', RED = '#e0383e', GREY = '#8a96a3', BLACK = '#2b2f33', PINK = '#f4a3a8', GOLD = '#f5b301', BLUE = '#4f86c6', PALE = '#c9d1da', DARK = '#3d4652', WHITE = '#ffffff';

const SHAPE = {
  up: 'M8 1.5 L14.5 8 H10.2 V14.5 H5.8 V8 H1.5 Z',
  down: 'M8 14.5 L14.5 8 H10.2 V1.5 H5.8 V8 H1.5 Z',
  right: 'M14.5 8 L8 1.5 V5.8 H1.5 V10.2 H8 V14.5 Z',
  upRight: 'M13.5 2.5 V11.6 L10.5 8.6 L5.2 13.9 L2.1 10.8 L7.4 5.5 L4.4 2.5 Z',
  downRight: 'M13.5 13.5 H4.4 L7.4 10.5 L2.1 5.2 L5.2 2.1 L10.5 7.4 L13.5 4.4 Z',
  circle: 'M8 1.5 A6.5 6.5 0 1 0 8 14.5 A6.5 6.5 0 1 0 8 1.5 Z',
  smallCircle: 'M8 3 A5 5 0 1 0 8 13 A5 5 0 1 0 8 3 Z',
  ring: 'M8 1 A7 7 0 1 0 8 15 A7 7 0 1 0 8 1 Z',
  housing: 'M2.5 1 H13.5 Q15 1 15 2.5 V13.5 Q15 15 13.5 15 H2.5 Q1 15 1 13.5 V2.5 Q1 1 2.5 1 Z',
  triangle: 'M8 1.8 L15 14.2 H1 Z',
  smallUp: 'M8 3.5 L13.5 12 H2.5 Z',
  smallDown: 'M8 12.5 L13.5 4 H2.5 Z',
  dash: 'M2.5 6.6 H13.5 V9.4 H2.5 Z',
  diamond: 'M8 1 L15 8 L8 15 L1 8 Z',
  flag: 'M3 1.5 H4.6 V15 H3 Z M4.6 2 H13.5 L10.8 5.3 L13.5 8.6 H4.6 Z',
  star: 'M8 1 L10.1 5.6 L15 6.1 L11.3 9.4 L12.4 14.3 L8 11.8 L3.6 14.3 L4.7 9.4 L1 6.1 L5.9 5.6 Z',
  halfStar: 'M8 1 L5.9 5.6 L1 6.1 L4.7 9.4 L3.6 14.3 L8 11.8 Z',
  check: 'M1.8 8.6 L4.1 6.3 L6.6 8.8 L11.9 3.5 L14.2 5.8 L6.6 13.4 Z',
  cross: 'M3.6 1.6 L8 6 L12.4 1.6 L14.4 3.6 L10 8 L14.4 12.4 L12.4 14.4 L8 10 L3.6 14.4 L1.6 12.4 L6 8 L1.6 3.6 Z',
  exclaim: 'M6.5 1.5 H9.5 L9.1 10 H6.9 Z M6.6 11.6 H9.4 V14.4 H6.6 Z',
  innerCheck: 'M4.3 8.3 L5.6 7 L7.1 8.5 L10.4 5.2 L11.7 6.5 L7.1 11.1 Z',
  innerCross: 'M5.2 4.1 L8 6.9 L10.8 4.1 L11.9 5.2 L9.1 8 L11.9 10.8 L10.8 11.9 L8 9.1 L5.2 11.9 L4.1 10.8 L6.9 8 L4.1 5.2 Z',
  innerExclaim: 'M7.1 3.6 H8.9 L8.6 9.2 H7.4 Z M7.1 10.3 H8.9 V12.1 H7.1 Z',
  quarter: 'M8 8 V1.5 A6.5 6.5 0 0 1 14.5 8 Z',
  half: 'M8 8 V1.5 A6.5 6.5 0 0 1 8 14.5 Z',
  threeQuarters: 'M8 8 V1.5 A6.5 6.5 0 1 1 1.5 8 Z',
} as const;
const BARS = ['M1.5 10.5 H4 V14.5 H1.5 Z', 'M5 7.5 H7.5 V14.5 H5 Z', 'M8.5 4.5 H11 V14.5 H8.5 Z', 'M12 1.5 H14.5 V14.5 H12 Z'];
const BOXES = ['M2 2 H7 V7 H2 Z', 'M9 2 H14 V7 H9 Z', 'M2 9 H7 V14 H2 Z', 'M9 9 H14 V14 H9 Z'];

const one = (d: string, fill: string): IconGlyph => [{ d, fill }];
const light = (fill: string): IconGlyph => (fill === BLACK ? [{ d: SHAPE.ring, fill: GREY }, { d: SHAPE.circle, fill }] : one(SHAPE.circle, fill));
const rimmed = (fill: string): IconGlyph => [{ d: SHAPE.housing, fill: BLACK }, { d: SHAPE.smallCircle, fill }];
const bars = (filled: number): IconGlyph => BARS.map((d, index) => ({ d, fill: index < filled ? BLUE : PALE }));
const boxes = (filled: number): IconGlyph => BOXES.map((d, index) => ({ d, fill: index < filled ? BLUE : PALE }));
const arrows = (grey: boolean, shapes: string[], colours: string[]): IconGlyph[] => shapes.map((d, index) => one(d, grey ? GREY : colours[index]));

export const ICON_SETS: Record<IconSetName, IconGlyph[]> = {
  '3Arrows': arrows(false, [SHAPE.down, SHAPE.right, SHAPE.up], [RED, YELLOW, GREEN]),
  '3ArrowsGray': arrows(true, [SHAPE.down, SHAPE.right, SHAPE.up], []),
  '3Flags': [one(SHAPE.flag, RED), one(SHAPE.flag, YELLOW), one(SHAPE.flag, GREEN)],
  '3TrafficLights1': [light(RED), light(YELLOW), light(GREEN)],
  '3TrafficLights2': [rimmed(RED), rimmed(YELLOW), rimmed(GREEN)],
  '3Signs': [one(SHAPE.diamond, RED), one(SHAPE.triangle, YELLOW), one(SHAPE.circle, GREEN)],
  '3Symbols': [[{ d: SHAPE.circle, fill: RED }, { d: SHAPE.innerCross, fill: WHITE }], [{ d: SHAPE.circle, fill: YELLOW }, { d: SHAPE.innerExclaim, fill: WHITE }], [{ d: SHAPE.circle, fill: GREEN }, { d: SHAPE.innerCheck, fill: WHITE }]],
  '3Symbols2': [one(SHAPE.cross, RED), one(SHAPE.exclaim, YELLOW), one(SHAPE.check, GREEN)],
  '3Stars': [one(SHAPE.star, PALE), [{ d: SHAPE.star, fill: PALE }, { d: SHAPE.halfStar, fill: GOLD }], one(SHAPE.star, GOLD)],
  '3Triangles': [one(SHAPE.smallDown, RED), one(SHAPE.dash, YELLOW), one(SHAPE.smallUp, GREEN)],
  '4Arrows': arrows(false, [SHAPE.down, SHAPE.downRight, SHAPE.upRight, SHAPE.up], [RED, YELLOW, YELLOW, GREEN]),
  '4ArrowsGray': arrows(true, [SHAPE.down, SHAPE.downRight, SHAPE.upRight, SHAPE.up], []),
  '4RedToBlack': [light(BLACK), light(GREY), light(PINK), light(RED)],
  '4Rating': [bars(1), bars(2), bars(3), bars(4)],
  '4TrafficLights': [light(BLACK), light(RED), light(YELLOW), light(GREEN)],
  '5Arrows': arrows(false, [SHAPE.down, SHAPE.downRight, SHAPE.right, SHAPE.upRight, SHAPE.up], [RED, YELLOW, YELLOW, YELLOW, GREEN]),
  '5ArrowsGray': arrows(true, [SHAPE.down, SHAPE.downRight, SHAPE.right, SHAPE.upRight, SHAPE.up], []),
  '5Rating': [bars(0), bars(1), bars(2), bars(3), bars(4)],
  '5Quarters': [[{ d: SHAPE.circle, fill: PALE }], [{ d: SHAPE.circle, fill: PALE }, { d: SHAPE.quarter, fill: DARK }], [{ d: SHAPE.circle, fill: PALE }, { d: SHAPE.half, fill: DARK }], [{ d: SHAPE.circle, fill: PALE }, { d: SHAPE.threeQuarters, fill: DARK }], one(SHAPE.circle, DARK)],
  '5Boxes': [boxes(0), boxes(1), boxes(2), boxes(3), boxes(4)],
};

const paths = new Map<string, Path2D>();
/** Draws an icon at (x, y), `size` pixels square. */
export function drawIcon(ctx: CanvasRenderingContext2D, set: IconSetName, index: number, x: number, y: number, size: number) {
  const glyph = ICON_SETS[set]?.[index];
  if (!glyph) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 16, size / 16);
  for (const layer of glyph) {
    let path = paths.get(layer.d);
    if (!path) { path = new Path2D(layer.d); paths.set(layer.d, path); }
    ctx.fillStyle = layer.fill;
    ctx.fill(path);
  }
  ctx.restore();
}
