import {mergeNewsGeoPoints,type NewsGeoPoint} from './geographic-data/newsGeoExtraction';

/** A completed derivation replaces transient markers, not original articles,
 * canonical memory or saved layers. Retain explicit pins; an unresolved or
 * corrected source must not keep an older heuristic location forever. */
export function settleNewsProjection(previous:readonly NewsGeoPoint[],resolved:readonly NewsGeoPoint[],maxPerRegion:number){
  const pins=previous.filter(point=>point.pinned);
  // First deduplicate without clipping pins. Then cap only automatic markers;
  // source merging can legitimately choose another source's representative ID.
  const combined=mergeNewsGeoPoints(pins,[...resolved],Math.max(1,pins.length+resolved.length));
  return [...combined.filter(point=>point.pinned),...mergeNewsGeoPoints([],combined.filter(point=>!point.pinned),maxPerRegion)];
}
