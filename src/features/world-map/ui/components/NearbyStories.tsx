import { usePublisherPhoto } from '../../../global-feed/runtime/usePublisherPhoto';
import { ArrowUpRight } from 'lucide-react';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import { orderNearbyStories } from '../newsReader';
import { useMemo } from 'react';
import { newsPointRecordedDate } from '../../runtime/recordedNewsDate';
import './nearbyStories.css';

const when = (point: NewsGeoPoint) => { const date = newsPointRecordedDate(point); if (!date) return ''; const at = new Date(date), today = new Date().toDateString() === at.toDateString(); return today ? at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
/** Every story of a place at once, as pictures and headlines (owner, 30 Nov 2026). Choosing one makes it the main card. */
export default function NearbyStories({ members, currentId, place, onSelect, onReader }: { members: NewsGeoPoint[]; currentId: string; place: string; onSelect(point: NewsGeoPoint): void; onReader(point: NewsGeoPoint): void }) {
  // Only reorder when the group changes. Recovering a photo must not move another card under the pointer.
  const ordered = useMemo(() => orderNearbyStories(members, new Set()), [members]);
  return <section className="nearby-stories" aria-label={`${members.length} stories near ${place}`}>
    <header><h3>{place}</h3><p>{members.length} stories. Grouped by place, not as one event.</p></header>
    <div className="nearby-grid" data-count={members.length}>{ordered.map(member =>
      <Nearby key={member.id} member={member} place={place} current={member.id===currentId} onSelect={onSelect} onReader={onReader}/>
    )}</div>
  </section>;
}

function Nearby({member,place,current,onSelect,onReader}:{
  member:NewsGeoPoint; place:string; current:boolean; onSelect(point:NewsGeoPoint):void; onReader(point:NewsGeoPoint):void;
}) {
  const {src,anchor,fail}=usePublisherPhoto<HTMLElement>(member,{small:true});
  return <article ref={anchor} data-photo={Boolean(src)} aria-current={current}>
    <button type="button" className="nearby-open" onClick={() => onSelect(member)}>
      {src && <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={fail}/>}
      <span className="nearby-copy"><small>{[member.source,when(member)].filter(Boolean).join(' · ')}</small>
        <strong>{member.title}</strong>
        {member.locationName && member.locationName !== place && <em>{member.locationName}</em>}
      </span>
    </button>
    {member.url && <button type="button" className="nearby-reader" aria-label={`Read ${member.title}`} title="Open in Reader" onClick={() => onReader(member)}><ArrowUpRight size={15}/></button>}
  </article>;
}
