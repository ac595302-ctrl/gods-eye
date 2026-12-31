import countries from '../runtime/geographic-data/gazetteer/countries.json' with { type: 'json' };
import labels from '../runtime/geographic-data/gazetteer/countryLabels.json' with { type: 'json' };
import { lookupNewsSourceProfile } from '../../global-feed/runtime/sources-review/newsSourceCatalog';
import type { MediaSourceArea } from '../../../shared/mediaSourceArea';

// Server only. Labels are a framing aid, never an inferred event. See gazetteer/PROVENANCE.md.
const names = new Map(Object.entries(countries).map(([code, name]) => [name.trim().toLowerCase(), code]));
const aliases = new Map([['uk', 'GB'], ['usa', 'US'], ['united states of america', 'US'], ['great britain', 'GB']]);
function codeOf(raw?: string) {
  const key = raw?.trim().toLowerCase();
  if (!key) return;
  return aliases.get(key) || (key.length === 2 ? key.toUpperCase() : names.get(key));
}
export function countryArea(country: string | undefined, basis: MediaSourceArea['basis'], code?: string): MediaSourceArea | undefined {
  const byCode = codeOf(code), byName = codeOf(country);
  if (byCode && byName && byCode !== byName) return;
  const key = byCode || byName;
  if (!key || !Object.hasOwn(labels, key)) return;
  const countryCode = key as keyof typeof labels;
  const [lat, lng] = labels[countryCode];
  return { schema: 'gods-eye.media-source-area/v1', eventLocation: false, precision: 'country',
    countryCode, label: countries[countryCode].trim(), lat, lng, basis };
}

// These are editions in the curated lists. Only a matched publisher account or channel ID reaches this fallback.
// Never infer a location from a personal account's display name, language, avatar, or following list.
const editions = new Map<string, string>([
  ['The Free Press', 'US'], ['Semafor', 'US'], ['Reason', 'US'], ['Mother Jones', 'US'], ['National Review', 'US'],
  ['The Hill', 'US'], ['Washington Examiner', 'US'], ['GB News', 'GB'], ['Sky News', 'GB'],
  ['Al Jazeera English', 'QA'], ['DW News', 'DE'], ['FRANCE 24 English', 'FR'], ['LiveNOW from FOX', 'US'],
  ['NewsNation', 'US'], ['PBS NewsHour', 'US'], ['C-SPAN', 'US'], ['Bloomberg Television', 'US'],
  ['CNBC Television', 'US'], ['Bloomberg Tech', 'US'], ['Yahoo Finance', 'US'], ['The Verge', 'US'], ['TechCrunch', 'US'],
  ['ESPN', 'US'], ['NFL', 'US'], ['NBA', 'US'],
]);
export function publisherArea(name: string, basis: 'publisher-country' | 'channel-country' = 'publisher-country') {
  return countryArea(lookupNewsSourceProfile([name])?.country, basis) ?? countryArea(editions.get(name), basis);
}
