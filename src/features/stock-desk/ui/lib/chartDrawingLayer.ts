import type { IPrimitivePaneView, ISeriesPrimitive, ISeriesPrimitiveAxisView, Logical, SeriesAttachedParameter, Time } from 'lightweight-charts';
import { barPosition, drawingDistance, drawingPrice, fibonacciPrices, timeAtPosition, type ChartDrawing, type DrawingPoint } from '../../shared/chartDrawings';
import type { ChartState } from './chartState';

type Spot = { x: number; y: number };
export interface DrawingPaint { ink: string; fill: string; label: string; labelInk: string; font: string }
export const NOTE_WIDTH = 200;
const LINE = 15, PAD = 8;

/** Draws the operator's lines on the candles' own pane. The chart calls it on each pan and zoom, so a drawing moves with
 * its bars without any work in the page. It also answers which drawing is under the pointer. */
export class DrawingLayer implements ISeriesPrimitive<Time> {
  private update: (() => void) | null = null;
  private drawings: readonly ChartDrawing[] = [];
  private selected: string | null = null;
  private draft: ChartDrawing | null = null;
  private notes = new Map<string, { x: number; y: number; width: number; height: number }>();
  constructor(private readonly state: ChartState, private paint: DrawingPaint) {}
  attached(param: SeriesAttachedParameter<Time>) { this.update = param.requestUpdate; }
  detached() { this.update = null; }
  show(drawings: readonly ChartDrawing[], selected: string | null, draft: ChartDrawing | null, paint: DrawingPaint) { this.drawings = drawings; this.selected = selected; this.draft = draft; this.paint = paint; this.update?.(); }

  /** A point's place in the pane, also between bars and past the last one. */
  spot(point: DrawingPoint): Spot | null {
    const y = this.state.candles.priceToCoordinate(point.price), at = barPosition(this.state.times, point.time);
    if (y === null || at === null) return null;
    const scale = this.state.chart.timeScale(), low = Math.floor(at), left = scale.logicalToCoordinate(low as Logical), right = scale.logicalToCoordinate((low + 1) as Logical);
    return left === null || right === null ? null : { x: left + (right - left) * (at - low), y };
  }
  /** The market point under the pointer. On a bar it takes that bar's time, and its own price when the pointer is close
   * to the open, high, low or close. */
  point(spot: Spot): DrawingPoint | null {
    const scale = this.state.chart.timeScale(), first = scale.logicalToCoordinate(0 as Logical), second = scale.logicalToCoordinate(1 as Logical), price = this.state.candles.coordinateToPrice(spot.y);
    if (first === null || second === null || price === null || second === first) return null;
    const position = Math.round((spot.x - first) / (second - first)), time = timeAtPosition(this.state.times, position), bar = this.state.rows[position];
    if (time === null || time <= 0) return null;
    const near = bar ? [bar.open, bar.high, bar.low, bar.close].flatMap((value) => { const y = value === undefined ? null : this.state.candles.priceToCoordinate(value); return y === null ? [] : [{ value: value!, away: Math.abs(y - spot.y) }]; }).sort((a, b) => a.away - b.away)[0] : undefined;
    // A snapped point keeps the source's full precision. A freehand level is an estimate.
    return { time, price: near && near.away <= 6 ? near.value : Number(price.toPrecision(8)) };
  }
  /** The drawing under the pointer, and the point of it that is close enough to take hold of. */
  hit(pointer: Spot, reach = 7): { drawing: ChartDrawing; handle: number | null } | null {
    let best: { drawing: ChartDrawing; handle: number | null; away: number } | null = null;
    for (const drawing of this.drawings) {
      const spots = drawing.points.map((item) => this.spot(item));
      if (spots.some((item) => item === null)) continue;
      const places = spots as Spot[], note = this.notes.get(drawing.id);
      const away = note ? (pointer.x >= note.x && pointer.x <= note.x + note.width && pointer.y >= note.y && pointer.y <= note.y + note.height ? 0 : Math.hypot(pointer.x - places[0].x, pointer.y - places[0].y)) : drawingDistance(drawing.kind, places, pointer, NOTE_WIDTH);
      const held = places.findIndex((place) => Math.hypot(place.x - pointer.x, place.y - pointer.y) <= reach + 2);
      const distance = held >= 0 ? 0 : away;
      if (distance <= reach && (!best || distance < best.away)) best = { drawing, handle: held >= 0 ? held : null, away: distance };
    }
    return best;
  }

  priceAxisViews(): ISeriesPrimitiveAxisView[] {
    return [...this.drawings, ...(this.draft ? [this.draft] : [])].filter((item) => item.kind === 'level').map((item) => ({
      coordinate: () => this.state.candles.priceToCoordinate(item.points[0].price) ?? -100, text: () => drawingPrice(item.points[0].price), textColor: () => this.paint.labelInk, backColor: () => this.paint.label, tickVisible: () => false }));
  }
  paneViews(): IPrimitivePaneView[] {
    return [{ zOrder: () => 'top', renderer: () => ({ draw: (target) => target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      this.notes.clear();
      for (const drawing of [...this.drawings, ...(this.draft ? [this.draft] : [])]) this.drawOne(context, mediaSize.width, mediaSize.height, drawing);
    }) }) }];
  }
  private drawOne(context: CanvasRenderingContext2D, width: number, height: number, drawing: ChartDrawing) {
    const spots = drawing.points.map((item) => this.spot(item));
    if (!spots.length || spots.some((item) => item === null)) return;
    const [a, b] = spots as Spot[], chosen = drawing.id === this.selected, { ink, fill } = this.paint;
    context.save();
    context.strokeStyle = ink; context.fillStyle = ink; context.lineWidth = chosen ? 2 : 1.5; context.font = this.paint.font; context.textBaseline = 'middle';
    const line = (from: Spot, to: Spot) => { context.beginPath(); context.moveTo(from.x, from.y); context.lineTo(to.x, to.y); context.stroke(); };
    const caption = (text: string, x: number, y: number) => { if (text) this.label(context, text, x, y, width, height); };
    if (drawing.kind === 'level') { line({ x: 0, y: a.y }, { x: width, y: a.y }); caption(drawing.text || '', 12, a.y - 14); }
    else if (drawing.kind === 'note') this.notes.set(drawing.id, this.label(context, drawing.text || '', a.x + 10, a.y - 10, width, height, a));
    else if (b) {
      if (drawing.kind === 'trend') { line(a, b); caption(drawing.text || '', Math.min(a.x, b.x) + 6, (a.x <= b.x ? a.y : b.y) - 16); }
      if (drawing.kind === 'box') { context.fillStyle = fill; context.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); context.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); caption(drawing.text || '', Math.min(a.x, b.x) + 6, Math.min(a.y, b.y) + 12); }
      if (drawing.kind === 'fib') {
        const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x, left + 90);
        context.fillStyle = fill; context.fillRect(left, Math.min(a.y, b.y), right - left, Math.abs(b.y - a.y));
        context.setLineDash([3, 4]); line(a, b); context.setLineDash([]); context.lineWidth = 1; context.fillStyle = ink; context.textAlign = 'left';
        for (const { level, price } of fibonacciPrices(drawing.points[0], drawing.points[1])) {
          const y = this.state.candles.priceToCoordinate(price);
          if (y === null) continue;
          line({ x: left, y }, { x: right, y }); context.fillText(`${(level * 100).toFixed(1).replace(/\.0$/, '')}%  ${drawingPrice(Number(price.toPrecision(9)))}`, left + 6, y - 8);
        }
      }
    }
    if (chosen || drawing === this.draft) for (const spot of drawing.kind === 'level' ? [{ x: width / 2, y: a.y }] : spots as Spot[]) {
      context.beginPath(); context.arc(spot.x, spot.y, 4.5, 0, Math.PI * 2); context.fillStyle = this.paint.labelInk; context.fill(); context.strokeStyle = ink; context.lineWidth = 1.5; context.stroke();
    }
    context.restore();
  }
  /** Words on a quiet plate, wrapped in full and kept inside the pane. A note has a short line to its bar. */
  private label(context: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, height: number, anchor?: Spot) {
    const lines: string[] = [];
    for (const word of text.split(/\s+/)) {
      const current = lines[lines.length - 1];
      if (current !== undefined && context.measureText(`${current} ${word}`).width <= NOTE_WIDTH - PAD * 2) lines[lines.length - 1] = `${current} ${word}`; else lines.push(word);
    }
    const wide = Math.max(...lines.map((item) => context.measureText(item).width)) + PAD * 2, tall = lines.length * LINE + PAD;
    const left = Math.max(4, Math.min(x, width - wide - 4)), top = Math.max(4, Math.min(y - LINE / 2 - PAD / 2, height - tall - 4));
    if (anchor) { context.beginPath(); context.moveTo(anchor.x, anchor.y); context.lineTo(left + 2, top + tall / 2); context.stroke(); context.beginPath(); context.arc(anchor.x, anchor.y, 2.5, 0, Math.PI * 2); context.fill(); }
    context.fillStyle = this.paint.label; context.beginPath(); context.roundRect(left, top, wide, tall, 7); context.fill();
    context.fillStyle = this.paint.labelInk; context.textAlign = 'left';
    lines.forEach((item, index) => context.fillText(item, left + PAD, top + PAD / 2 + LINE * (index + 0.5)));
    return { x: left, y: top, width: wide, height: tall };
  }
}
