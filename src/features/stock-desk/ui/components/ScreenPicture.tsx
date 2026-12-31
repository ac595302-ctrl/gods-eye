import { useMemo, useRef, useState, useLayoutEffect } from 'react';
import { ChevronDown } from 'lucide-react';
import { NUMBER_FIELDS, NUMBER_FIELD_IDS, isNumberRule, ruleNumber, ruleWords, testNumber, type NumberField, type RuleGroup, type ScreenNumbers } from '../../shared/screenRules';
import { axisPlace, axisRange, columnText, placeLabels } from '../../shared/screenTable';
import { DeskPopover } from './DeskParts';

export interface PicturePoint { symbol: string; name: string; match: boolean; numbers: ScreenNumbers }
/** The two numbers that the rules speak about most; P/E against dividend when they name none. */
export function pictureAxes(groups: RuleGroup[]): [NumberField, NumberField] {
  const named = [...new Set(groups.flatMap((group) => group.rules).filter(isNumberRule).map((rule) => rule.field).filter((field) => field !== 'marketCap' && !NUMBER_FIELDS[field].late))];
  const usual: NumberField[] = ['pe', 'dividendYield'], axes = [...usual.filter((field) => named.includes(field)), ...named.filter((field) => !usual.includes(field)), ...usual.filter((field) => !named.includes(field))].slice(0, 2) as [NumberField, NumberField];
  return axes[0] === 'dividendYield' && axes[1] === 'pe' ? ['pe', 'dividendYield'] : axes;
}
/** The limits that every match must hold on one field, from the rules that all must hold. */
function fieldBounds(groups: RuleGroup[], field: NumberField) {
  const rules = groups.filter((group) => group.match === 'all').flatMap((group) => group.rules).filter(isNumberRule).filter((rule) => rule.field === field);
  const mins = rules.flatMap((rule) => rule.min === undefined ? [] : [rule.min]), maxs = rules.flatMap((rule) => rule.max === undefined ? [] : [rule.max]);
  return { min: mins.length ? Math.max(...mins) : undefined, max: maxs.length ? Math.min(...maxs) : undefined };
}
/** Why a company is not a match, when one of the number rules says so. */
function whyNot(point: PicturePoint, groups: RuleGroup[]) {
  for (const group of groups) for (const rule of group.rules) {
    if (group.match === 'any' || !isNumberRule(rule)) continue;
    const verdict = testNumber(rule, point.numbers[rule.field]);
    if (verdict === undefined && !NUMBER_FIELDS[rule.field].late) return `No ${NUMBER_FIELDS[rule.field].label} from the source`;
    if (verdict === (group.match === 'none')) return `${group.match === 'none' ? 'Has' : 'Not'}: ${ruleWords(rule)}`;
  }
  return 'Does not match';
}
const HEIGHT = 330, LEFT = 46, RIGHT = 14, TOP = 12, BOTTOM = 30;
const sentence = (field: NumberField) => field === 'pe' || field === 'forwardPe' ? NUMBER_FIELDS[field].label : NUMBER_FIELDS[field].label.charAt(0).toLowerCase() + NUMBER_FIELDS[field].label.slice(1);

/** The companies that were read, as circles: the matches lit and named, the others quiet, and the area that the rules
 * allow shaded. Every circle is an observation; the table holds the same companies in words. */
export function ScreenPicture({ points, groups, onOpen }: { points: PicturePoint[]; groups: RuleGroup[]; onOpen(symbol: string): void }) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0), [chosen, setChosen] = useState<Partial<Record<'x' | 'y', NumberField>>>({}), [tip, setTip] = useState<number | null>(null);
  useLayoutEffect(() => { const node = box.current; if (!node) return; const read = () => setWidth(node.clientWidth); read(); const watch = new ResizeObserver(read); watch.observe(node); return () => watch.disconnect(); }, []);
  const [autoX, autoY] = pictureAxes(groups), x = chosen.x || autoX, y = chosen.y || (autoY === x ? autoX : autoY);
  const drawing = useMemo(() => {
    if (!width) return null;
    const inner = { width: Math.max(80, width - LEFT - RIGHT), height: HEIGHT - TOP - BOTTOM }, has = points.filter((point) => point.numbers[x] !== undefined && point.numbers[y] !== undefined);
    const bx = fieldBounds(groups, x), by = fieldBounds(groups, y), rx = axisRange(x, has.map((point) => point.numbers[x]!), has.filter((point) => point.match).map((point) => point.numbers[x]!), bx), ry = axisRange(y, has.map((point) => point.numbers[y]!), has.filter((point) => point.match).map((point) => point.numbers[y]!), by);
    const px = (value: number) => LEFT + axisPlace(value, rx) * inner.width, py = (value: number) => TOP + (1 - axisPlace(value, ry)) * inner.height;
    const biggest = Math.max(...has.map((point) => point.numbers.marketCap || 0), 1), small = width < 480 ? 4 : 4.5, span = width < 480 ? 12 : 17;
    const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
    const place = (point: PicturePoint) => { const at = axisPlace(point.numbers[x]!, rx), up = axisPlace(point.numbers[y]!, ry); return { beyondX: at < 0 || at > 1, beyondY: up < 0 || up > 1 }; };
    const inside = has.filter((point) => { const { beyondX, beyondY } = place(point); return point.match || (!beyondX && !beyondY); });
    const dots = inside.map((point) => {
      const r = small + span * Math.sqrt((point.numbers.marketCap || 0) / biggest), { beyondX, beyondY } = place(point);
      // A match far outside stands at the edge and its name carries its number, so no match is ever missing.
      return { point, x: beyondX ? clamp(px(point.numbers[x]!), LEFT + r, LEFT + inner.width - r) : px(point.numbers[x]!), beyond: beyondX || beyondY, y: beyondY ? clamp(py(point.numbers[y]!), TOP + r, TOP + inner.height - r) : py(point.numbers[y]!), r,
        label: [point.symbol, beyondX && columnText(x, point.numbers[x]), beyondY && columnText(y, point.numbers[y])].filter(Boolean).join(' ') };
    })
      // Large circles first, so a small one is never hidden; the matches lie over the others.
      .sort((left, right) => Number(left.point.match) - Number(right.point.match) || right.r - left.r);
    const naming = dots.map((dot, index) => ({ dot, index })).sort((left, right) => Number(right.dot.beyond) - Number(left.dot.beyond) || Number(right.dot.point.match) - Number(left.dot.point.match) || right.dot.r - left.dot.r);
    const boxes = placeLabels(naming.map(({ dot }) => ({ x: dot.x - LEFT, y: dot.y - TOP, r: dot.r, width: dot.label.length * 7.6 + 2 })), inner), names = new Map(naming.map(({ index }, order) => [index, boxes[order]]));
    const area = [bx, by].some((bounds) => bounds.min !== undefined || bounds.max !== undefined) ? {
      x0: bx.min === undefined ? LEFT : clamp(px(bx.min), LEFT, LEFT + inner.width), x1: bx.max === undefined ? LEFT + inner.width : clamp(px(bx.max), LEFT, LEFT + inner.width),
      y0: by.max === undefined ? TOP : clamp(py(by.max), TOP, TOP + inner.height), y1: by.min === undefined ? TOP + inner.height : clamp(py(by.min), TOP, TOP + inner.height) } : null;
    return { inner, rx, ry, px, py, dots, names, area, outside: has.length - inside.length, without: points.length - has.length };
  }, [points, groups, width, x, y]);
  const axis = (side: 'x' | 'y', field: NumberField) => <DeskPopover className="desk-axis" label={`${side === 'x' ? 'Right' : 'Up'}: ${sentence(field)}. Choose another number`} panelClass="desk-pop-list" button={<>{side === 'x' ? 'Right' : 'Up'}: {sentence(field)}<ChevronDown size={12} strokeWidth={1.5} aria-hidden="true" /></>}>
    {(close) => NUMBER_FIELD_IDS.filter((id) => !NUMBER_FIELDS[id].late && id !== (side === 'x' ? y : x)).map((id) => <button type="button" className="desk-option" key={id} aria-pressed={id === field} onClick={() => { setChosen((current) => ({ ...current, [side]: id })); setTip(null); close(); }}>{NUMBER_FIELDS[id].label}</button>)}
  </DeskPopover>;
  // The counts under the picture already name the companies without a number for a rule.
  const ruled = groups.flatMap((group) => group.rules.map((rule) => rule.field as string)), unsaid = !ruled.includes(x) || !ruled.includes(y);
  const shown = tip === null || !drawing ? null : drawing.dots[tip], matched = points.filter((point) => point.match).length;
  const tick = (field: NumberField, value: number) => field === 'price' && value >= 1000 ? `$${value / 1000}K` : ruleNumber(field, value).replace(' times', '×');
  return <div className="desk-picture">
    <div ref={box} className="desk-picture-plot" style={{ height: HEIGHT }} onPointerLeave={() => setTip(null)}>
      {drawing && <svg width={width} height={HEIGHT} role="img" aria-label={`${matched} matches among ${points.length} companies: ${sentence(y)} against ${sentence(x)}. The table below lists them.`}>
        {drawing.area && drawing.area.x1 > drawing.area.x0 && drawing.area.y1 > drawing.area.y0 && <rect className="desk-picture-area" x={drawing.area.x0} y={drawing.area.y0} width={drawing.area.x1 - drawing.area.x0} height={drawing.area.y1 - drawing.area.y0} rx={14} />}
        {drawing.ry.ticks.map((value) => <g key={value}><line className="desk-picture-line" x1={LEFT} x2={width - RIGHT} y1={drawing.py(value)} y2={drawing.py(value)} /><text x={LEFT - 10} y={drawing.py(value) + 4} textAnchor="end">{tick(y, value)}</text></g>)}
        {drawing.rx.ticks.map((value) => <text key={value} x={drawing.px(value)} y={HEIGHT - 8} textAnchor="middle">{tick(x, value)}</text>)}
        {drawing.dots.map((dot, index) => <circle key={dot.point.symbol} cx={dot.x} cy={dot.y} r={dot.r} data-match={dot.point.match || undefined} data-on={tip === index || undefined} onPointerEnter={() => setTip(index)} onClick={() => onOpen(dot.point.symbol)} />)}
        {drawing.dots.map((dot, index) => { const place = drawing.names.get(index); return place && <text key={dot.point.symbol} className="desk-picture-name" data-match={dot.point.match || undefined} x={place.x + LEFT} y={place.y + TOP + 11}>{dot.label}</text>; })}
      </svg>}
      {shown && <div className="desk-tip" role="presentation" style={{ left: Math.min(Math.max(8, shown.x - 110), Math.max(8, width - 228)), ...(shown.y > HEIGHT / 2 ? { bottom: HEIGHT - shown.y + shown.r + 8 } : { top: shown.y + shown.r + 8 }) }}>
        <strong>{shown.point.symbol}</strong><span>{shown.point.name}</span>
        <dl>{[x, y, ...(x === 'marketCap' || y === 'marketCap' ? [] : ['marketCap' as const])].map((field) => <div key={field}><dt>{NUMBER_FIELDS[field].label}</dt><dd>{columnText(field, shown.point.numbers[field])}</dd></div>)}</dl>
        <em>{shown.point.match ? 'Meets every rule' : whyNot(shown.point, groups)}</em>
      </div>}
    </div>
    <footer>{axis('y', y)}<span>Circle size: company value</span>{axis('x', x)}</footer>
    {drawing && (drawing.outside > 0 || (unsaid && drawing.without > 0)) && <p>{[unsaid && drawing.without > 0 && `${drawing.without} ${drawing.without === 1 ? 'company has' : 'companies have'} no ${sentence(x)} or ${sentence(y)} from the source`, drawing.outside > 0 && `${drawing.outside} more ${drawing.outside === 1 ? 'lies' : 'lie'} outside this picture`].filter(Boolean).join(', ')}.</p>}
  </div>;
}
