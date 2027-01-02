import { usePublisherPhoto } from '../../../global-feed/runtime/usePublisherPhoto';
import { ArrowUpRight, Search, X } from 'lucide-react';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import { filterNearbyStories, orderNearbyStories } from '../newsReader';
import { useMemo, useRef, useState } from 'react';
import { newsPointRecordedDate } from '../../runtime/recordedNewsDate';
import './nearbyStories.css';

const when = (point: NewsGeoPoint) => { const date = newsPointRecordedDate(point); if (!date) return ''; const at = new Date(date), today = new Date().toDateString() === at.toDateString(); return today ? at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
/** Every story of a place at once, as pictures and headlines (owner, 30 Nov 2026). Choosing one makes it the main card. */
export default function NearbyStories({ members, currentId, place, onSelect, onReader }: { members: NewsGeoPoint[]; currentId: string; place: string; onSelect(point: NewsGeoPoint): void; onReader(point: NewsGeoPoint): void }) {
  // Only reorder when the group changes. Recovering a photo must not move another card under the pointer.
  const ordered = useMemo(() => orderNearbyStories(members), [members]);
  const [query, setQuery] = useState(''), grid = useRef<HTMLDivElement>(null);
  const visible = useMemo(() => filterNearbyStories(ordered, query), [ordered, query]);
  const selected = ordered.find(member => member.id === currentId || `geo-cluster-${member.id}-${members.length}` === currentId)?.id;
  const search = (text: string) => { setQuery(text); grid.current?.scrollTo({ top: 0 }); };
  return <section className="nearby-stories" aria-label={`${ordered.length} stories near ${place}`}>
    <header><h3>{place}</h3><p role="status">{query.trim() ? `${visible.length} of ${ordered.length} stories` : `${ordered.length} stories near this place`}</p>
      <div className="nearby-search"><Search size={15} aria-hidden="true"/><input aria-label="Search stories near this place" placeholder="Search publishers, headlines or phrases" value={query} maxLength={240} onChange={event => search(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); search(''); } }}/>
        {query && <button type="button" aria-label="Clear nearby stories search" onClick={() => search('')}><X size={15} aria-hidden="true"/></button>}</div>
    </header>
    <div ref={grid} className="nearby-grid" data-count={visible.length} role="region" aria-label="Nearby story results">{visible.map(member =>
      <Nearby key={member.id} member={member} place={place} current={member.id===selected} onSelect={onSelect} onReader={onReader}/>
    )}{!visible.length && <p className="nearby-empty">No stories match this search. <button type="button" onClick={() => search('')}>Show every story</button></p>}</div>
  </section>;
}

function Nearby({member,place,current,onSelect,onReader}:{
  member:NewsGeoPoint; place:string; current:boolean; onSelect(point:NewsGeoPoint):void; onReader(point:NewsGeoPoint):void;
}) {
  const {src,anchor,fail}=usePublisherPhoto<HTMLElement>(member,{small:true});
  const additional = member.sourceNames?.filter(name => name && name !== member.source);
  return <article ref={anchor} data-photo={Boolean(src)} aria-current={current}>
    <button type="button" className="nearby-open" onClick={() => onSelect(member)}>
      {src && <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={fail}/>}
      <span className="nearby-copy"><small>{[member.source,when(member)].filter(Boolean).join(' · ')}</small>
        <strong>{member.title}</strong>
        {Boolean(additional?.length) && <em>{additional!.join(' · ')}</em>}
        {member.locationName && member.locationName !== place && <em>{member.locationName}</em>}
      </span>
    </button>
    {member.url && <button type="button" className="nearby-reader" aria-label={`Read ${member.title}`} title="Open in Reader" onClick={() => onReader(member)}><ArrowUpRight size={15}/></button>}
  </article>;
}
