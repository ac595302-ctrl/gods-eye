import { newsOrigin } from '../../../shared/newsOrigin';
import type { MapResearchPoint } from '../../../shared/mapResearch';
import type { AskMapStory } from './AskMapFullView';
import { publicSituationUrl } from '../contracts/situationFilter';
import { newsPointRecordedDate } from '../runtime/recordedNewsDate';
import { geoFeedImage, newsMapIsApproximate } from './newsPresentation';
import { newsPointLayerIds, type NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import { visibleAt } from '../runtime/mapTimeline';

/** Both the records sent to Ask Map and the stories shown in its expanded view use this
 * selection. Never let a private or generated item contribute even an ID or layer count. */
export function researchNewsAt(points: readonly NewsGeoPoint[], at: Date | null, active: Readonly<Record<string, boolean>>,
  saved: readonly { id: string; enabled: boolean }[]) {
  const enabled = new Set(saved.filter(layer => layer.enabled).map(layer => layer.id));
  const records: MapResearchPoint[] = [], stories: AskMapStory[] = [];
  for (const point of visibleAt(points, at)) {
    if (point.clusterMembers || point.clusterCount) continue;
    const origin = newsOrigin(point);
    if (origin.privateSourceType || origin.modelGenerated || origin.synthetic) continue;
    const custom = point.sourceType === 'custom-layer';
    if (custom && (active.newsCustomLayers === false || (point.layerId && !enabled.has(point.layerId)))) continue;
    const layerIds = [...new Set(newsPointLayerIds(point).filter(id => custom || active[id]))];
    if (!layerIds.length) continue;
    const primary = point.layerId || point.categoryLayerId;
    const layerId = point.pinned && !point.url ? 'pinnedPlaces'
      : primary && layerIds.includes(primary) ? primary : layerIds[0];
    const additional = layerIds.filter(id => id !== layerId);
    const date = newsPointRecordedDate(point), url = publicSituationUrl(point.url), image = publicSituationUrl(geoFeedImage(point.image));
    const common = { id: point.id.slice(0, 256), title: point.title.slice(0, 400), source: point.source.slice(0, 200),
      lat: point.lat, lng: point.lng, ...(point.locationName && { place: point.locationName.slice(0, 200) }), ...(url && { url }) };
    records.push({ ...common, layerId, ...(additional.length && { layerIds: additional }), summary: (point.summary || '').slice(0, 1200),
      ...(date && { date }), ...(image && { image }), ...(point.geoConfidence !== undefined && { confidence: point.geoConfidence }),
      approximate: newsMapIsApproximate(point) });
    stories.push({ ...common, layerIds, at: date ? Date.parse(date) : null,
      articleIds: (point.canonicalArticleIds || []).filter(id => id.startsWith('news_article_')) });
  }
  return { points: records, stories };
}

/** Sensors without historical observations retain their own clocks. They must never be
 * mistaken for evidence that something was happening at the selected map time. */
export function researchTimeNotice(at: Date | null) {
  if (!at) return 'Live map. Each layer reflects its latest available response, which may be cached.';
  return `Map time ${at.toISOString()}. Reports, quakes and fires cover the preceding 24 hours. Aircraft use loaded tracks within five minutes. Events and outages follow reported times. Satellite positions are calculated. Camera locations, blocklists and road traffic use current sources. Weather uses its own valid times.`;
}
