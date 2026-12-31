import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import type {Article} from '../../../store/useNewsStore';
import PublisherMark from './PublisherMark';
import {countKinds, coverageTimeline, FACTUALITY_KINDS, factualityKind, OWNERSHIP_KINDS, OWNERSHIP_NAMES, ownershipKind} from './coverageBreakdown';
import {placeMarks, sideSentence} from './coverageSides';
import type {PublisherCounts} from './coverageStories';
import {ratingLabel} from './SourceAssessment';

/** Who covers a story, as one figure (22 Dec 2026): every publisher is its own mark, standing on one ground line. The same
 * marks stand by side, by time, by reliability or by owner; a choice moves them. An empty column is the answer too. */
export type FieldSource = {publisher: string; bucket: string; article: Article; records: Article[]};
type Arrangement = 'side' | 'time' | 'reliability' | 'owner';
type Column = {key: string; label: string; count: number; /** Stands apart: publishers that nobody rated, or without a date. */ apart?: boolean};
const NAMES: Record<Arrangement, string> = {side: 'By side', time: 'By time', reliability: 'By reliability', owner: 'By owner'};
const SIZE = 34, GAP = 7;
const LEVELS: Array<[key: string, label: string, ratings: string[]]> = [['left', 'Left', ['far-left', 'left']], ['lean-left', 'Lean left', ['lean-left']], ['center', 'Center', ['center']], ['lean-right', 'Lean right', ['lean-right']], ['right', 'Right', ['right', 'far-right']]];
const RELIABILITY: Array<[key: string, label: string]> = [['low', 'Low'], ['mixed', 'Mixed'], ['mostly-factual', 'Mostly factual'], ['high', 'High'], ['very-high', 'Very high']];
const OWNERS = OWNERSHIP_KINDS.filter(kind => kind !== 'unknown').map(kind => [kind, OWNERSHIP_NAMES[kind]] as [string, string]);

const spanWords = (ms: number) => { const minutes = Math.max(1, Math.round(ms / 60_000)), hours = Math.round(ms / 3_600_000), days = Math.round(ms / 86_400_000);
  return minutes < 60 ? `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}` : hours < 48 ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : `${days} days`; };
const moment = (at: number, dayOnly = false) => new Date(at).toLocaleString('en-US', dayOnly ? {month: 'short', day: 'numeric', timeZone: 'UTC'} : {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'});

function arrange(kind: Arrangement, sources: FieldSource[], counts: PublisherCounts): {columns: Column[]; of: number[]; sentence: string} {
  const apart = (label: string, count: number): Column[] => count ? [{key: 'apart', label, count, apart: true}] : [];
  const by = (steps: Array<[string, string]>, keyOf: (source: FieldSource) => string, none: string) => {
    const at = sources.map(source => steps.findIndex(step => step[0] === keyOf(source)));
    return {columns: [...steps.map(([key, label], index) => ({key, label, count: at.filter(value => value === index).length})), ...apart(none, at.filter(value => value < 0).length)], of: at.map(value => value < 0 ? steps.length : value)};
  };
  if (kind === 'side') return {...by(LEVELS.map(level => [level[0], level[1]]), source => LEVELS.find(level => level[2].includes(source.article.biasRating || ''))?.[0] || '', 'Not rated'), sentence: sideSentence(counts)};
  if (kind === 'reliability') {
    const kinds = countKinds(sources.map(source => source.article), FACTUALITY_KINDS, factualityKind), rated = sources.length - kinds.unknown, high = kinds.high + kinds['very-high'];
    return {...by(RELIABILITY, source => factualityKind(source.article), 'Not rated'), sentence: rated ? `${high.toLocaleString('en-US')} of ${rated.toLocaleString('en-US')} rated publishers report facts reliably (high or very high)${kinds.low ? `; ${kinds.low} rated low` : ''}.` : 'None of these publishers is rated for its facts.'};
  }
  if (kind === 'owner') {
    const kinds = countKinds(sources.map(source => source.article), OWNERSHIP_KINDS, ownershipKind), state = kinds['state-funded'];
    return {...by(OWNERS, source => ownershipKind(source.article), 'Not recorded'), sentence: `${kinds['public-company'] ? `${kinds['public-company']} belong to public companies` : 'None belongs to a public company'}, ${kinds.private ? `${kinds.private} to private owners` : 'none to private owners'}${state ? `; ${state} ${state === 1 ? 'is' : 'are'} state-funded` : ''}.`};
  }
  const line = coverageTimeline(sources), first = line.entries[0], steps = 8, step = line.spanMs / steps || 1;
  const place = new Map(line.entries.map(entry => [entry.publisher, Math.min(steps - 1, Math.floor((entry.at - first.at) / step))]));
  const columns: Column[] = Array.from({length: steps}, (_, index) => ({key: 't' + index, label: index % 2 ? '' : moment(first.at + index * step, line.spanMs > 6 * 86_400_000), count: [...place.values()].filter(value => value === index).length}));
  return {columns: [...columns, ...apart('No date', line.undated)], of: sources.map(source => place.get(source.publisher) ?? steps),
    sentence: `${first.publisher} was first, ${moment(first.at, first.dayOnly)}. The others followed within ${spanWords(line.spanMs)}.`};
}

export default function CoverageField({sources, counts, searching, onPublisher}: {sources: FieldSource[]; counts: PublisherCounts; searching: boolean; onPublisher(publisher: string): void}) {
  const [kind, setKind] = useState<Arrangement>('side'), [peek, setPeek] = useState('');
  const dated = useMemo(() => coverageTimeline(sources).entries.length > 1, [sources]);
  const shownKind = kind === 'time' && !dated ? 'side' : kind;
  const field = useMemo(() => arrange(shownKind, sources, counts), [shownKind, sources, counts]);
  const root = useRef<HTMLDivElement>(null), marks = useRef(new Map<string, HTMLButtonElement>()), axis = useRef<HTMLOListElement>(null), placed = useRef(0);
  // Places are set before the first paint, and again when the width or a mark changes (a publisher without a mark of its
  // own shows its name, which is wider). The move itself is a style transition: no timer, no work at rest.
  const place = useCallback(() => {
    const box = root.current, labels = axis.current; if (!box || !labels || !box.clientWidth) return;
    const left = box.getBoundingClientRect().left, zoom = box.getBoundingClientRect().width / box.clientWidth || 1;
    const columns = Array.from(labels.children, node => { const edge = node.getBoundingClientRect(); return {left: (edge.left - left) / zoom, width: edge.width / zoom}; });
    const list = sources.map(source => marks.current.get(source.publisher)), widths = list.map(mark => mark?.offsetWidth || SIZE);
    const {places, height} = placeMarks(widths.map((width, index) => ({column: Math.min(field.of[index], columns.length - 1), width})), columns, SIZE, GAP);
    box.style.height = `${Math.max(height, SIZE * 2)}px`;
    const lift = Math.max(0, SIZE * 2 - height);
    list.forEach((mark, index) => { if (mark) mark.style.transform = `translate(${places[index].x}px, ${places[index].y + lift}px)`; });
    if (!placed.current) { placed.current = 1; void box.offsetWidth; box.dataset.placed = ''; }
  }, [sources, field]);
  useLayoutEffect(place, [place]);
  useEffect(() => {
    const box = root.current, Observer = box?.ownerDocument.defaultView?.ResizeObserver; if (!box || !Observer) return;
    let width = box.clientWidth; const wide = new Map<Element, number>();
    const observer = new Observer(entries => {
      let changed = false;
      for (const {target} of entries) { const now = (target as HTMLElement).offsetWidth, was = target === box ? width : wide.get(target); if (was !== now) { changed = was !== undefined || target !== box; if (target === box) width = now; else wide.set(target, now); } }
      if (changed) place();
    });
    observer.observe(box); for (const mark of marks.current.values()) observer.observe(mark);
    return () => observer.disconnect();
  }, [place]);
  const seen = sources.find(source => source.publisher === peek);
  const show = (publisher: string) => { setPeek(publisher); };
  useLayoutEffect(() => {
    // The card stands above its mark, inside the figure.
    const box = root.current, mark = marks.current.get(peek), card = box?.querySelector<HTMLElement>('.cv-peek'); if (!box || !mark || !card) return;
    const [, x, y] = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(mark.style.transform) || ['', '0', '0'];
    card.style.left = `${Math.max(0, Math.min(box.clientWidth - card.offsetWidth, Number(x) + mark.offsetWidth / 2 - card.offsetWidth / 2))}px`;
    card.style.top = `${Number(y) - card.offsetHeight - 10}px`;
  }, [peek, field]);
  return <section className="cv-field" aria-label="Who covered this story" aria-busy={searching || undefined}>
    <header><div><h2>{sources.length === 1 ? 'One publisher covers this' : `${sources.length.toLocaleString('en-US')} publishers cover this`}</h2>
      <p aria-live="polite">{field.sentence}</p></div>
      {sources.length > 1 && <nav className="ge-tabs" aria-label="Arrange the publishers">{(Object.keys(NAMES) as Arrangement[]).filter(value => value !== 'time' || dated).map(value =>
        <button key={value} type="button" className="ge-tab" aria-current={shownKind === value ? 'true' : undefined} onClick={() => { setPeek(''); setKind(value); }}>{NAMES[value]}</button>)}</nav>}</header>
    <div className="cv-marks" ref={root} onPointerLeave={() => setPeek('')}>
      {sources.map(source => <button key={source.publisher} type="button" className="cv-mark" ref={element => { if (element) marks.current.set(source.publisher, element); else marks.current.delete(source.publisher); }}
        aria-label={`Show ${source.publisher} reporting, ${ratingLabel(source.article.biasRating)}`} onPointerEnter={() => show(source.publisher)} onFocus={() => show(source.publisher)} onBlur={() => setPeek('')} onClick={() => onPublisher(source.publisher)}>
        <PublisherMark article={source.article} missing="name"/></button>)}
      {seen && <div className="cv-peek" aria-hidden="true"><strong>{seen.publisher}</strong><span>{ratingLabel(seen.article.biasRating).replace(/^./, letter => letter.toUpperCase())}</span><p>{seen.article.title}</p></div>}
    </div>
    <ol className="cv-axis" ref={axis} data-kind={shownKind}>{field.columns.map(column => <li key={column.key} data-apart={column.apart || undefined} data-empty={!column.count || undefined}>{column.label}{column.label && shownKind !== 'time' && <span> {column.count}</span>}</li>)}</ol>
  </section>;
}
