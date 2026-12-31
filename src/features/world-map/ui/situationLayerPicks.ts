import { newsPointRecordedDate } from '../runtime/recordedNewsDate';
import type { NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import type { SituationWatch } from './situation';

// A topic is grounds to offer a source. It is never an observation, a
// location, or permission to load a provider. Call only with in-area stories.
const topics: [string, RegExp][] = [
  ['airRestrictions', /\b(no[- ]fly zones?|notams?|flight (?:bans?|restrictions?|prohibitions?)|aviation warnings?|airspace (?:closed|bans?|closures?|restrictions?)|(?:closed?|shuts?|restricts?) (?:its |the )?airspace|zona de exclusion aerea|cierre del espacio aereo|restriccion(?:es)? aereas?|zone d.exclusion aerienne)\b/],
  ['seaRestrictions', /\b((?:naval |maritime |oil |fuel |energy )?blockades?|navareas?|maritime (?:exclusion|security|restrictions?|advisories)|shipping restrictions?|navigation warnings?|notices? to mariners|bloqueos? (?:navales?|maritimos?|petroleros?|de combustible|naval)|blocus (?:naval|maritime|petrolier))\b/],
  ['milAviation', /\b(air defen[cs]es?|defensas? antiaereas?|fighter jets?|military (aircraft|aviation|flights?|jets?)|airstrikes?|warplanes?|air bases?|aviones militares|ataques? aereos?|avions militaires)\b/],
  ['aviation', /\b(cargo (planes?|aircraft)|airspace|air traffic|flights?|airliners?|airports?|aviation|notams?|espacio aereo|aeropuertos?|vuelos?|espace aerien|aeroports?)\b/],
  ['earthquakes', /\b(earthquakes?|aftershocks?|tremors?|epicent(?:er|re)s?|seismic|sismos?|terremotos?|seismes?)\b/],
  ['firms', /\b(wildfires?|bushfires?|forest fires?|incendios? forestal(?:es)?|feux de foret)\b/],
  // The official US feed can only be enabled explicitly. News may suggest the source.
  ['stormAlerts', /\b(?:tornado|hurricane|tropical storm|severe thunderstorm|winter storm|flash flood|storm surge) (?:watch|warning)s?\b/],
  ['threats', /\b(hurricanes?|cyclones?|floods?|flooding|typhoons?|volcan(?:o|ic)|huracan(?:es)?|inundacion(?:es)?|ouragans?|inondations?)\b/],
  ['worldCables', /\b((undersea|submarine|subsea) cables?|cables? submarinos?|cables? sous[- ]marins?)\b/],
  ['worldOutages', /\b(internet (blackouts?|outages?|shutdowns?)|cortes? de internet|apagon(?:es)? de internet|pannes? internet)\b/],
  ['worldPowerPlants', /\b(power (stations?|plants?|grid)|central(?:es)? electricas?|centrales? electriques?)\b/],
  ['worldAirports', /\b(airfields?|runways?|airports?|airspace|aeropuertos?|pistas? de aterrizaje|aeroports?)\b/],
];
const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
type Story = Pick<NewsGeoPoint, 'id'|'title'|'summary'|'timestamp'|'recordDate'|'articleTimestamp'|'canonicalArticleId'|'privateSourceType'|'modelGenerated'|'sourceType'>;

export function pickSituationLayers(watch: Pick<SituationWatch, 'words'|'question'>, rows: readonly Story[], now = Date.now()) {
  const intent = plain([watch.question, ...watch.words].join(' '));
  const seen = new Set<string>();
  const recent: string[] = [];
  for (const item of rows.slice(0, 100)) {
    if (item.privateSourceType || item.modelGenerated || item.sourceType === 'custom-layer') continue;
    const id = item.canonicalArticleId || item.id;
    const recorded = Date.parse(newsPointRecordedDate(item, now) || '');
    if (seen.has(id) || !Number.isFinite(recorded) || recorded > now || now - recorded > 86_400_000) continue;
    seen.add(id);
    recent.push(plain(item.title.slice(0, 280) + ' ' + (item.summary || '').slice(0, 250)));
  }
  return topics.map(([id, expression]) => ({
    id, requested: expression.test(intent), reports: recent.filter(title => expression.test(title)).length,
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
