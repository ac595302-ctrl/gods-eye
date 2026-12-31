import { matchesSituationWords } from '../../contracts/situationFilter';
import { inWatchArea, watchPlaces, type WatchGeography } from '../../contracts/situationPlace';
import type { GeoMediaItem } from './useGeoFeedMedia';

export type MediaWatch = WatchGeography & { words: readonly string[] };

/** Local stations are listening options, not evidence of the event. For reports, only their own
 * text or a place extracted from it can establish relevance; source-country never can. */
export function matchesSituationMedia(item: GeoMediaItem, watch: MediaWatch): boolean {
  const selected = watchPlaces(watch);
  if (item.kind === 'radio') {
    const place = item.place;
    if (!place) return false;
    if (place.basis === 'station') {
      const code = item.station?.countryCode?.toUpperCase();
      if (code && selected.length && !selected.some(focus => focus.countryCode === code)) return false;
      return inWatchArea(place, watch);
    }
    const code = item.station?.countryCode?.toUpperCase();
    return place.basis === 'station-country' && !!code && selected.some(focus => focus.kind === 'country' && focus.countryCode === code);
  }
  const words = item.reportText || [item.title, item.video?.description || '', ...(item.video?.hashtags || [])];
  if (watch.words.length && !words.some(text => matchesSituationWords(text, watch.words)) &&
      !(item.place?.basis === 'words' && matchesSituationWords(item.place.label, watch.words))) return false;
  const terms = selected.flatMap(place => [place.label, ...place.aliases]);
  const mentioned = terms.length > 0 && words.some(text => matchesSituationWords(text, terms));
  return mentioned || !!(item.place?.basis === 'words' && inWatchArea(item.place, watch));
}
