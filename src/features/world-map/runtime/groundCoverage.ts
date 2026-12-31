import { groundReportKind, safePublicSocialReport, type GroundReportKind } from '../../../shared/groundReports';
import type { NewsGeoPoint } from './geographic-data/newsGeoExtraction';
import type { GeoMediaItem } from '../ui/components/useGeoFeedMedia';
type Report = { id: string; at: number; kind: GroundReportKind; place: string; title:string; source:string } &
  ({point: NewsGeoPoint} | {post: GeoMediaItem});

/** Only named places in the reporting. A publisher's home country, an
 * unknown date or the time of a later clustered article cannot place a claim. */
export function groundCoverage(stories: readonly NewsGeoPoint[], media: readonly GeoMediaItem[], now: number) {
  const found = new Map<string,Report>();
  const recent = (at:number) => at <= now && at > now - 86_400_000;
  for (const point of stories) {
    const at = Date.parse(point.recordDate || '');
    if (point.synthetic || point.modelGenerated || (point.geoEvidence?.length &&
      point.geoEvidence.every(text => /(?:\b(?:metadata|url|source|source country)$|publisher country|source address)/i.test(text)))) continue;
    if (!recent(at) || !point.recordDate || point.recordDate.length <= 10 || point.geoMethod === 'manual-pin' || point.privateSourceType || !point.locationName) continue;
    const text = point.title + ' ' + point.summary;
    if (!safePublicSocialReport(text)) continue;
    const kind = groundReportKind(text);
    if (!kind) continue;
    const id = point.canonicalArticleId || point.url || point.id;
    found.set(id,{id,kind,point,at,title:point.title,source:point.source,place:point.locationName});
  }
  for (const post of media) {
    const at = Date.parse(post.at || '');
    if (post.kind !== 'social' || !recent(at) || post.place?.basis !== 'words' || !safePublicSocialReport(post.title)) continue;
    const kind = groundReportKind(post.title);
    if (!kind) continue;
    found.set(post.key,{id:post.key,kind,post,at,title:post.title,source:post.source,place:post.place.label});
  }
  return [...found.values()].sort((a,b)=>b.at-a.at);
}
