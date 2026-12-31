import { useMemo, useState } from 'react';
import { ChevronDown, MapPin, RadioTower } from 'lucide-react';
import { groundCoverage } from '../../runtime/groundCoverage';
import type { NewsGeoPoint } from '../../runtime/geographic-data/newsGeoExtraction';
import type { GeoMediaItem } from './useGeoFeedMedia';
import './groundCoverage.css';

export default function GroundCoverage({stories,media,onStory,onPost,onLocate,onLocatePost}:{
  stories:readonly NewsGeoPoint[];media:readonly GeoMediaItem[];
  onStory(point:NewsGeoPoint):void;onPost(post:GeoMediaItem):void;onLocate(point:NewsGeoPoint):void;onLocatePost(post:GeoMediaItem):void;
}) {
  const [limit,setLimit] = useState(4);
  const reports=useMemo(()=>groundCoverage(stories,media,Date.now()),[stories,media]);
  if (!reports.length) return null;
  return <details className="map-ground-reports">
    <summary><RadioTower size={14}/> Reported sightings <small>{reports.length} · 24h</small><ChevronDown size={13}/></summary>
    <p>Places named in loaded reports. Sightings are unverified. Times show publication.</p>
    {reports.slice(0,limit).map(row => <div key={row.id}>
      <button type="button" onClick={()=> 'point' in row ? onStory(row.point) : onPost(row.post)}>
        <strong>{row.place} · {row.kind}</strong>
        <span>{row.title}</span>
        <small>{row.source} · {new Date(row.at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</small>
      </button>
      <button type="button" aria-label={'Show reported area · '+row.place} title="Show reported area" onClick={()=> 'point' in row ? onLocate(row.point) : onLocatePost(row.post)}><MapPin size={14}/></button>
    </div>)}
    {reports.length>limit && <button type="button" onClick={()=>setLimit(n=>n+6)}>Show more reports</button>}
  </details>;
}
