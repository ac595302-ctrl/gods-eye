import { newsPointRecordedDate, recordedNewsDate } from '../runtime/recordedNewsDate';
import type { NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import { isSituationStory, publicSituationUrl, type SituationWatch } from './situation';
import { classifySituationReport, reportUrl } from './situationReports';

// A topic is grounds to offer a source. It is never an observation, a
// location, or permission to load a provider. Call only with in-area stories.
const topics: [string, RegExp][] = [
  ['airRestrictions', /\b(no[- ]fly zones?|notams?|flight (?:bans?|restrictions?|prohibitions?)|aviation warnings?|airspace (?:closed|bans?|closures?|restrictions?)|(?:closed?|shuts?|restricts?) (?:its |the )?airspace|zona de exclusion aerea|cierre del espacio aereo|restriccion(?:es)? aereas?|zone d.exclusion aerienne)\b/],
  ['oilPassages', /\b(strait of (?:hormuz|malacca)|bab el[- ]mandeb|oil (?:chokepoints?|transit|tankers?|shipments?|flows?))\b/],
  ['seaRestrictions', /\b((?:naval |maritime |oil |fuel |energy )?blockades?|navareas?|maritime (?:exclusion|security|restrictions?|advisories)|shipping restrictions?|navigation(?:al)? warnings?|navtex|notices? to mariners|avisos? a los navegantes|bloqueos? (?:navales?|maritimos?|petroleros?|de combustible|naval)|blocus (?:naval|maritime|petrolier))\b/],
  ['milAviation', /\b(fighter (jets?|aircraft)|military (aircraft|aviation|flights?|jets?|helicopters?|planes?)|air[- ]?strikes?|warplanes?|air bases?|aviones militares|ataques? aereos?|avions militaires)\b/],
  ['aviation', /\b(cargo (planes?|aircraft)|airspace|air traffic|flights?|airliners?|airports?|aviation|notams?|espacio aereo|aeropuertos?|vuelos?|espace aerien|aeroports?)\b/],
  ['earthquakes', /\b(earthquakes?|aftershocks?|tremors?|epicent(?:er|re)s?|seismic|sismos?|terremotos?|seismes?)\b/],
  ['firms', /\b(wildfires?|bushfires?|forest fires?|incendios? forestal(?:es)?|feux de foret)\b/],
  // The official US feed can only be enabled explicitly. News may suggest the source.
  ['stormAlerts', /\b(?:tornado|hurricane|tropical storm|severe thunderstorm|winter storm|flash flood|storm surge) (?:watch|warning)s?\b/],
  ['threats', /\b(hurricanes?|cyclones?|floods?|flooding|typhoons?|volcan(?:o|ic)|huracan(?:es)?|inundacion(?:es)?|ouragans?|inondations?)\b/],
  ['worldCables', /\b((undersea|submarine|subsea) cables?|cables? submarinos?|cables? sous[- ]marins?)\b/],
  ['worldOutages', /\b(internet (blackouts?|outages?|shutdowns?|disruptions?|cutoffs?)|cortes? de internet|apagon(?:es)? de internet|pannes? internet)\b/],
  ['worldPowerPlants', /\b(power (stations?|plants?|grid)|central(?:es)? electricas?|centrales? electriques?)\b/],
  ['worldAirports', /\b(airfields?|runways?|airports?|airspace|aeropuertos?|pistas? de aterrizaje|aeroports?)\b/],
];
const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
type Story = Pick<NewsGeoPoint, 'id' | 'title' | 'summary' | 'timestamp'> & Partial<NewsGeoPoint>;

// The matching report suggests a relevant public source to check. A tanker
// story is a reason to check sea warnings, not a live ship position. An
// interception is a reason to check airspace advisories, not an aircraft.
function sourceChoices(title: string, summary = '') {
  const fields = [plain(title.slice(0, 500)), plain(summary.slice(0, 1500))];
  const ids = new Set(topics.filter(([, expression]) => fields.some(text => expression.test(text))).map(([id]) => id));
  const kinds = classifySituationReport({ title, summary });
  if (kinds.includes('shipping')) ids.add('seaRestrictions');
  if (kinds.includes('airDefense') || (kinds.includes('aviation') && kinds.includes('notices') && !ids.has('seaRestrictions'))) ids.add('airRestrictions');
  if (kinds.includes('aviation') && !ids.has('milAviation')) ids.add('aviation');
  return ids;
}

export function pickSituationLayers(watch: Pick<SituationWatch, 'words'|'question'>, rows: readonly Story[], now = Date.now()) {
  const intent = new Set([watch.question || '', ...watch.words].flatMap(field => [...sourceChoices(field)]));
  const seen = new Set<string>();
  const recent: Set<string>[] = [];
  const candidates = rows.slice(0, 100).flatMap(item => {
    if (!isSituationStory(item) || item.sourceType === 'custom-layer') return [];
    const date = recordedNewsDate(newsPointRecordedDate(item, now));
    if (!date || date.length < 10) return [];
    const recorded = Date.parse(date);
    if (!Number.isFinite(recorded) || recorded > now || now - recorded > 86_400_000) return [];
    const url = publicSituationUrl(item.url);
    if (item.url && !url) return [];
    const keys = [item.canonicalArticleId ? 'article:' + item.canonicalArticleId : 'point:' + item.id];
    if (url) keys.push('url:' + reportUrl(url));
    return [{ item, recorded, keys }];
  }).sort((a, b) => b.recorded - a.recorded);
  for (const {item, keys} of candidates) {
    const duplicate = keys.some(key => seen.has(key));
    for (const key of keys) seen.add(key);
    if (!duplicate) recent.push(sourceChoices(item.title, item.summary));
  }
  return topics.map(([id]) => ({
    id, requested: intent.has(id), reports: recent.filter(matches => matches.has(id)).length,
  })).filter(row => row.requested || row.reports)
    .sort((a, b) => Number(b.requested) - Number(a.requested) || b.reports - a.reports)
    .slice(0, 2);
}

// Two distinct, recent articles can open a public source. No keyed or private
// feed is ever enabled here. Questions on their own only yield suggestions.
const automatic = new Set(['airRestrictions', 'seaRestrictions', 'aviation', 'milAviation', 'earthquakes', 'threats', 'worldAirports']);
export const canShowAutomatically = (id: string) => automatic.has(id);
export function automaticSituationLayers(watch: Pick<SituationWatch, 'words'|'question'>, rows: readonly Story[], now = Date.now()) {
  return pickSituationLayers(watch, rows, now).filter(choice =>
    canShowAutomatically(choice.id) && choice.reports >= 2).map(choice => choice.id);
}
