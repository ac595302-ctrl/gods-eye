import type { ReactNode } from 'react';
import { IconAlerts } from '../../../shared/ui/appIcons';
import type { FlowItem } from '../runtime/flowClient';
import { ago, capital, clock, dayWord, type ResultKind } from './flowWords';
import { Photo, PlacesMap } from './Results';

/**
 * Small pictures of what a person gets (21 Dec 2026). They are drawn from the person's own newest stories, places and
 * stocks. Where there is none, quiet lines show the shape; a name, a price or a story is never made up.
 */
const Lines = ({ widths }: { widths: number[] }) => <span className="flow-lines">{widths.map((width, index) => <i key={index} style={{ width: `${width}%` }} />)}</span>;
const pictured = (stories: FlowItem[]) => stories.filter(item => item.picture);

export function ResultPicture({ kind, stories, symbols }: { kind: ResultKind; stories: FlowItem[]; symbols: string[] }) {
  const photos = pictured(stories), first = photos[0];
  let picture: ReactNode;
  if (kind === 'report') picture = (
    <div className="flow-pic-page"><div>{first ? <strong>{first.title}</strong> : <Lines widths={[70, 48]} />}<Lines widths={[100, 94, 97, 88, 62]} /></div>{first ? <Photo item={first} eager /> : <span className="flow-pic-blank" />}</div>
  );
  else if (kind === 'alert') { const story = photos[1] || first; picture = <>
    <div className="flow-pic-behind" aria-hidden="true"><i /><i /><i /><i /></div>
    <div className="flow-pic-note">{story ? <Photo item={story} eager /> : <span className="flow-pic-bell"><IconAlerts size={20} /></span>}<div>{story ? <><small>{[story.source, ago(story.at)].filter(Boolean).join(', ')}</small><strong>{story.title}</strong></> : <Lines widths={[40, 92, 70]} />}</div></div>
  </>; }
  else if (kind === 'timeline') { const moments = [...photos.slice(0, 4)].reverse(); picture = (
    <ol className="flow-pic-line">{(moments.length ? moments : [null, null, null, null]).map((item, index) => { const time = Date.parse(item?.at || ''), before = Date.parse(moments[index - 1]?.at || ''); return <li key={item?.id || index} data-same={Number.isFinite(before) && dayWord(before) === dayWord(time) || undefined}>{item ? <Photo item={item} eager /> : <span className="flow-pic-blank" />}{item && Number.isFinite(time) ? <><b>{capital(dayWord(time)).replace(/^(\w{3})\w*day(?: .*)?$/, (word, short) => /^(Tod|Yes)/.test(word) ? word : short)}</b><small>{clock(time)}</small></> : <Lines widths={[60, 40]} />}</li>; })}</ol>
  ); }
  else if (kind === 'stocks') picture = (
    <ul className="flow-pic-table">{(symbols.length ? symbols.slice(0, 4) : [null, null, null, null]).map((symbol, index) => <li key={symbol || index}>{symbol ? <strong>{symbol}</strong> : <Lines widths={[60]} />}<svg viewBox="0 0 60 16" aria-hidden="true"><path d="M1 12h58" /></svg><Lines widths={[100]} /><Lines widths={[100]} /></li>)}</ul>
  );
  else if (kind === 'map') { const placed = stories.filter(item => item.place); picture = placed.length ? <PlacesMap items={placed.slice(0, 40)} small /> : <PlacesMapBlank />; }
  else { const names = first ? around(first) : [null, null, null, null]; picture = (
    <div className="flow-pic-records">
      <svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">{SPOTS.slice(0, names.length).map(([x, y]) => <path key={x + y} d={`M50 27 ${x} ${y * 0.6}`} vectorEffect="non-scaling-stroke" />)}</svg>
      <span className="flow-pic-middle">{first ? <Photo item={first} eager /> : <span className="flow-pic-blank" />}</span>
      {names.map((name, index) => <span key={index} style={{ left: `${SPOTS[index][0]}%`, top: `${SPOTS[index][1]}%` }}><i />{name ? <b>{name}</b> : <Lines widths={[100]} />}</span>)}
    </div>
  ); }
  return <div className="flow-pic" data-kind={kind} aria-hidden="true">{picture}</div>;
}
const SPOTS = [[17, 24], [83, 20], [20, 78], [80, 80]] as const;
/** What a kept story is joined to: its publisher, its place, and the newest other names in the feed. */
const around = (item: FlowItem) => [item.source, item.place?.label, ...(item.at ? [capital(dayWord(Date.parse(item.at)))] : [])].filter((name): name is string => Boolean(name)).slice(0, 4);
const PlacesMapBlank = () => <PlacesMap small items={[{ id: 'none', kind: 'place', title: '', place: { lat: 20, lon: 10, label: '' } }]} />;
