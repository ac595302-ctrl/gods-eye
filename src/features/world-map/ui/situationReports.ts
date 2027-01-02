import { publicSituationUrl } from '../contracts/situationFilter';
import type { NewsGeoPoint } from '../runtime/geographic-data/newsGeoExtraction';
import { newsPointRecordedDate, recordedNewsDate } from '../runtime/recordedNewsDate';
import { isSituationStory, situationArticleIdentity } from './situation';

export const SITUATION_REPORT_WINDOW_HOURS = 24;
export const SITUATION_REPORT_SCAN_LIMIT = 5000;
const REPORTS_PER_GROUP = 24;

export type SituationReportKind = 'aviation' | 'military' | 'airDefense' | 'shipping' | 'notices';
export type SituationReport = { point: NewsGeoPoint; source: string; publishedAt: string };
export type SituationReportMatch = { field: 'headline' | 'summary'; phrase: string };
export type SituationTopicReport = SituationReport & { match: SituationReportMatch };
export type SituationReportGroup = {
  kind: SituationReportKind;
  label: string;
  count: number;
  sourceCount: number;
  reports: SituationTopicReport[];
  hourly: number[];
  hourlyReports: SituationTopicReport[][];
};
export type PlaceCoverage = { name: string; latest: SituationReport; count: number };
export type SituationReportSelection = { places: PlaceCoverage[]; timeline: SituationReport[]; located: number; groups: SituationReportGroup[]; focuses: SituationReportGroup[]; reportCount: number; limited: boolean; nextExpiryAt?: number };

// Require a publisher phrase about activity or equipment. Place names alone
// never establish a maritime, aviation or defense report. Patterns run against
// bounded, accent- and punctuation-normalized fields, including regional scripts.
const terms: Record<SituationReportKind, RegExp[]> = {
  aviation: [
    /aviation|aircraft(?! carriers?\b)|airlines?|airliners?|airports?|airfields?|airspace|air traffic|passenger flights?|commercial flights?|international flights?|air cargo|cargo (?:flights?|planes?|aircraft)|flights|flight (?:cancellations?|delays?|operations?|restrictions?|diversions?|schedules?)|flights? (?:cancelled|canceled|delayed|suspended|grounded|diverted|resumed)|runways?|helicopters?|notams?|aviacion|aeronaves?|aerolineas?|aeropuertos?|aerodromos?|espacio aereo|trafico aereo|vuelos?|pistas? de aterrizaje|aviones?|helicopteros?|aeronefs?|aeroports?|espace aerien|trafic aerien|vols commerciaux|aeronaves?|aeroportos?|trafego aereo|espaco aereo|voos/,
    /air travel|air routes?|civilian planes?|passenger (?:planes?|jets?)|flight (?:bans?|suspensions?|paths?|routes?)|no fly zones?/,
    /الطيران المدني|المجال الجوي|حركة الطيران|الرحلات الجوية|حریم هوایی|پروازها|پروازهای|המרחב האווירי|טיסות|נמל התעופה/,
  ],
  military: [
    /military (?:aircraft|aviation|flights?|jets?|planes?|exercises?|activity|operations?|maneuvers?|manoeuvres?|transport aircraft|convoys?|deployments?|mobilization)|air forces?|fighter jets?|fighter aircraft|warplanes?|military helicopters?|air ?strikes?|combat aircraft|bombers?|warships?|naval (?:exercises?|operations?|forces?|vessels?|ships?)|aviones? (?:militares?|de combate|de transporte militar)|aeronaves? militares?|fuerzas? aereas?|aviacion militar|vuelos? militares?|aviones? de caza|cazas? (?:militares?|de combate|de la fuerza aerea|f ?16|f ?35|f ?22)|helicopteros? militares?|bombarderos?|ataques? aereos?|bombardeos? aereos?|(?:ejercicios?|operaciones?|maniobras?|actividad|convoyes?|despliegues?|movilizacion) militares?|buques? de guerra|fuerzas? navales?|avions? militaires?|avions? de combat|frappes aeriennes?|forces? aeriennes?|exercices militaires|avioes? militares?|forca aerea|ataques? aereos?|exercicios? militares?/,
    /(?:drone|missile|rocket|aerial|air) (?:attacks?|strikes?|raids?|barrages?)|(?:missile|rocket|drone) launches|(?:launch(?:es|ed|ing)?|fir(?:e|es|ed|ing)) (?:\d+ |a |several )?(?:ballistic |cruise )?(?:missiles?|rockets?|drones?)/,
    /(?:ballistic|cruise) missiles?|naval (?:deployments?|exercises?|patrols?)|aircraft carriers?|ataques? con (?:misiles|drones)|misiles balisticos/,
    /غارات جوية|ضربات جوية|هجوم صاروخي|حمله هوایی|حمله موشکی|תקיפה אווירית|ירי טילים/,
  ],
  airDefense: [
    /anti aircraft (?:guns?|missiles?|systems?|defen[cs]es?|weapons?|fire)|antiaircraft (?:guns?|missiles?|systems?|defen[cs]es?|weapons?|fire)|surface to air missiles?|defensas? aereas?|defensas? antiaereas?|sistemas? antiaereos?|artilleria antiaerea|misiles? (?:antiaereos?|tierra aire|superficie aire)|defense aerienne|missiles? sol air|defesa aerea|defesa antiaerea|sistemas? antiaereos?|misseis? terra ar/,
    /air defen[cs]es?|missile (?:defen[cs]es?|shields?|intercept(?:ors?|ions?))|interceptor missiles?|iron dome|david s sling|arrow [23]|thaad|patriot (?:missiles?|batter(?:y|ies)|systems?)/,
    /(?:intercept(?:s|ed|ing)?|shot down|shoots? down) (?:\d+ |an? |the |several |multiple )?(?:incoming )?(?:ballistic |cruise )?(?:missiles?|rockets?|drones?|uavs?)|(?:missiles?|rockets?|drones?|uavs?) (?:was |were |are |is )?(?:intercepted|shot down)/,
    /cupula de hierro|defensa antimisiles|intercept(?:a|an|aron|o) (?:\d+ |un |varios )?(?:misiles|misil|drones|dron)/,
    /الدفاع الجوي|القبة الحديدية|پدافند هوایی|گنبد اهنین|כיפת ברזל|הגנה אווירית|יירוט טילים/,
  ],
  shipping: [
    /(?:oil |fuel |energy |maritime |naval )blockades?|bloqueos? (?:naval|navales|maritimos?|petroleros?|de combustible)|blocus (?:naval|maritime|petrolier)|maritime (?:shipping|traffic|transport|routes?|cargo|trade|security)|shipping (?:lanes?|routes?|companies|traffic|industry|ports?)|cargo (?:ships?|vessels?|tanker|ports?)|container (?:ships?|vessels?|ports?)|merchant (?:shipping|ships?|vessels?)|freighters?|bulk carriers?|oil tankers?|naval vessels?|warships?|shipping vessels?|port (?:closures?|operations?|traffic|authority)|maritime ports?|trafico maritimo|transporte maritimo|rutas? maritimas?|comercio maritimo|carga maritima|buques?|barcos? (?:de carga|mercantes?|portacontenedores|petroleros?|de guerra)|embarcaciones? (?:de carga|mercantes?)|portacontenedores|puertos? (?:maritimos?|comerciales?)|cierre de puertos?|navires? (?:marchands?|cargos?)|transport maritime|trafic maritime|transporte maritimo|navios? (?:cargueiros?|mercantes?|petroleiros?)|trafego maritimo/,
    /(?:crude|gas|lng|chemical) tankers?|(?:lng|gas|oil) carriers?|supertankers?|(?:tanker|ship|vessel) (?:traffic|transits?|routes?|movements?|attacks?|crews?)|(?:sea|ocean) freight/,
    /(?:ships?|vessels?|tankers?) (?:sail(?:s|ing|ed)?|pass(?:es|ing|ed)?|cross(?:es|ing|ed)?|transit(?:s|ing|ed)?|anchored|at sea|in port|off the coast|through|in the (?:gulf|strait|red sea)|near the (?:gulf|strait))/,
    /(?:attacks?|strikes?) on (?:commercial |international |merchant )?(?:shipping|ships|vessels|tankers)|(?:commercial|international|global|container) shipping|shipping (?:through|disruptions?|restrictions?|corridors?)|maritime (?:warnings?|advisories?|incidents?|blockades?)|naval ships?|aircraft carriers?|ukmto/,
    /transito de (?:barcos|buques)|trafico naval|buques? cisterna|ناقلات النفط|حركة الملاحة|السفن التجارية|نفتکش|کشتی های تجاری|מכליות נפט|אוניות סוחר|תנועת ספינות/,
  ],
  notices: [
    /no fly zones?|zonas? de exclusion aerea|exclusion zones?|navareas?|notams?|notice to (?:airmen|air missions|mariners)|navigation (?:warnings?|advisories?|notices?)|maritime (?:security )?(?:advisories?|alerts?|warnings?)|aviation (?:advisories?|alerts?|warnings?)|airspace (?:closed|restricted|closures?|restrictions?|warnings?|advisories?)|(?:close|closes|closed|restricted) (?:its |the )?airspace|flight restrictions?|airport closures?|port closures?|coast guard (?:advisories?|warnings?|notices?)|avisos? (?:a los |a |para |para los )?(?:aviadores?|navegantes?|marinos?)|avisos? (?:aeronauticos?|maritimos?|de navegacion)|(?:alertas?|advertencias?|avisos?) (?:aereas?|maritimas?|de navegacion)|(?:cierre|cierres|restricciones?) (?:del|de) (?:espacio aereo|aeropuertos?|puertos?)|(?:cierra|cierran|cerrado|restringido) (?:el )?espacio aereo|(?:fermeture|restrictions?) (?:de l |de )espace aerien|avis aux navigateurs|avisos? aos navegantes|alertas? maritimos?|fechamento do espaco aereo/,
    /navtex|navigational warnings?|warnings? to (?:mariners|airlines?|air operators)|notices to (?:mariners|airmen)|ukmto (?:issues? )?(?:warnings?|alerts?|advisories)|maritime restrictions?|shipping restrictions?|flight (?:bans?|prohibitions?)/,
    /airspace (?:bans?|reopen(?:s|ed|ing)?)|(?:shuts?|shutting|restricts?|reopens?|reopened) (?:its |the )?airspace|airspace (?:is |was |has been )?(?:closed|restricted|reopened)/,
    /تحذير ملاحي|اغلاق المجال الجوي|بسته شدن حریم هوایی|סגירת המרחב האווירי|אזהרת שיט/,
  ],
};

function topicPattern(kind: SituationReportKind) {
  const phrases = terms[kind].map(pattern => pattern.source).join('|');
  // JavaScript's word boundaries support ASCII only.
  return new RegExp('(?<![\\p{L}\\p{N}])(?:' + phrases + ')(?![\\p{L}\\p{N}])', 'u');
}

const definitions: readonly { kind: SituationReportKind; label: string; pattern: RegExp }[] = [
  { kind: 'aviation', label: 'Aviation', pattern: topicPattern('aviation') },
  { kind: 'military', label: 'Military activity', pattern: topicPattern('military') },
  { kind: 'airDefense', label: 'Air defense', pattern: topicPattern('airDefense') },
  { kind: 'shipping', label: 'Shipping & cargo', pattern: topicPattern('shipping') },
  { kind: 'notices', label: 'Navigation notices', pattern: topicPattern('notices') },
];

// Narrow searches over public reporting. They have their own bounded lists, so
// a busy parent topic cannot crowd older matches out of the evidence browser.
// They never participate in the separate automatic layer suggestion policy.
type Focus = { kind: SituationReportKind; label: string; pattern: RegExp; military?: boolean };
function focus(kind: SituationReportKind, label: string, words: RegExp, military = false): Focus {
  return { kind, label, military, pattern: new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${words.source})(?![\p{L}\p{N}])`, 'u') };
}
const carriers = /(?:aircraft|helicopter) carriers?|(?:aircraft |naval |navy )carrier groups?|carrier (?:strike|battle|task) groups?|carrier groups? (?:at sea|deployed|sail(?:s|ed|ing)?|in the (?:gulf|strait|mediterranean|pacific|atlantic))|carrier air wings?|carrier based aircraft|portaaviones|grupo de ataque de portaaviones|porte avions|porta avioes|حاملة طائرات|حاملات الطائرات|ناو هواپیمابر|נושאת מטוסים|авианос(?:ец|ца|цы|цев)/;
const focusedTopics: Focus[] = [
  focus('military', 'Land & front lines', /(?:ground|land) (?:forces|troops|offensives?|assaults?|invasions?|combat|incursions?)|(?:troops|soldiers|army units|ground forces) (?:advance[ds]?|retreat(?:s|ed)?|withdr(?:aw|ew)|cross(?:ed)?|deployed|entered|captured|clashed)|(?:deploy(?:s|ed|ing)?|withdraw(?:s|ing)?|send(?:s|ing)?|sent) (?:\d+ |more |additional )?troops|(?:fighting|battles?|clashes|advances?) (?:on|at|along|near) (?:the )?front ?lines?|front ?line (?:troops|positions?|fighters|soldiers|combat|fighting|battles?|clashes|offensive|units?|trenches)|(?:battle|war|combat) front ?lines?|(?:ukraine s|ukrainian|russian|russia s) front ?lines?|front ?lines? (?:in|of) (?:the war|ukraine|donbas)|(?:army|military) (?:brigades?|battalions?|divisions?|ground operations?)|ground operations? (?:against|by (?:the )?(?:military|army))|(?:artillery|mortar) (?:fire|strikes?|shelling|barrages?)|infantry (?:units?|brigades?|battalions?)|armou?red (?:brigades?|divisions?|columns?)|tank (?:battalions?|brigades?)|fuerzas terrestres|ofensiva terrestre|linea del frente|troupes au sol|ligne de front|خط الجبهة|قوات برية|عملية برية|כוחות קרקעיים|לוחמה קרקעית|линии фронта|линия фронта|лінії фронту|на фронті/),
  focus('shipping', 'Aircraft carriers', carriers, true),
  focus('shipping', 'Naval vessels', /amphibious ready groups?|warships?|naval (?:vessels?|ships?|fleets?|convoys?|escorts?|task forces?|patrol boats?)|navy (?:ships?|vessels?|destroyers?|frigates?|submarines?)|guided missile (?:destroyers?|cruisers?)|(?:nuclear powered|attack|ballistic missile) submarines?|amphibious assault ships?|buques? de guerra|fragatas? de la armada|navires? de guerre|سفن حربية|سفينة حربية|ספינות מלחמה/, true),
  focus('shipping', 'Merchant shipping', /(?:cargo|container|merchant|commercial) (?:ships?|vessels?|shipping)|(?:oil|gas|lng|fuel|crude|chemical) tankers?|bulk carriers?|shipping (?:lanes?|traffic|routes?)|port closures?|buques? (?:mercantes?|de carga|cisterna)|ناقلات النفط|السفن التجارية/),
  focus('aviation', 'Military aircraft', /military (?:aircraft|aviation|helicopters?|planes?|jets?|flights?|transport aircraft)|fighter (?:aircraft|planes?|jets?)|warplanes?|combat aircraft|strategic bombers?|reconnaissance (?:planes?|aircraft)|aviones? (?:militares?|de combate)|aeronaves? militares?|avions? de combat|طائرات حربية|מטוסי קרב/, true),
  focus('military', 'Military space', /(?:military|spy|reconnaissance|early warning|missile warning|intelligence|communications security|defen[cs]e) satellites?|anti satellite (?:weapons?|tests?|missiles?)|space (?:force|command|defen[cs]e)|satelites? (?:militares?|espia|de reconocimiento)|satellites? militaires?|اقمار صناعية عسكرية/),
  focus('military', 'Intelligence reporting', /(?:military|naval|defen[cs]e|foreign|signals|geospatial|open source) intelligence|osint (?:reports?|analysis|researchers?)|(?<!artificial )(?<!business )(?<!market )(?<!competitive )intelligence (?:agenc(?:y|ies)|assessments?|services?|officials?|briefings?)|spy agenc(?:y|ies)|inteligencia militar|servicios? de inteligencia|renseignement militaire|المخابرات العسكرية|מודיעין צבאי/),
  focus('notices', 'GNSS interference', /(?:gps|gnss|satellite navigation|navigation signal) (?:signals? )?(?:jamming|spoofing|interference|disruptions?|outages?|jammed|spoofed)|(?:jamming|spoofing|disruption|interference) (?:of |with |to )?(?:the )?(?:gps|gnss|satellite navigation)(?: signals?)?|interferencias? (?:del? |en )?(?:la senal )?(?:gps|gnss)|brouillage (?:du )?gps|تشويش نظام تحديد المواقع|שיבושי gps/),
  focus('notices', 'Maritime notices', /navareas?|navtex|hydrolant|hydropac|hydroarc|ukmto (?:issues? )?(?:warnings?|alerts?|advisories)|notices? to mariners|(?:navigational|maritime|navigation|coastal|coast guard) (?:security )?(?:alerts?|advisories|advisory|warnings?|notices?|restrictions?)|avisos? (?:a los navegantes|maritimos?|de navegacion)|avis aux navigateurs/),
];

const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ');

/** Publisher topics only. Multiple categories can overlap within one article.
 * Never attach observations, asset counts, locations or attribution to a match. */
export function classifySituationReport(point: Pick<NewsGeoPoint, 'title' | 'summary'>): SituationReportKind[] {
  const headline = plain(point.title.slice(0, 500));
  const summary = plain((point.summary || '').slice(0, 1500));
  return definitions.filter(({ pattern }) => pattern.test(headline) || pattern.test(summary)).map(({ kind }) => kind);
}

/** Translate the matched normalized words back to the actual retained source span. */
function sourceMatch(point: Pick<NewsGeoPoint, 'title' | 'summary'>, pattern: RegExp): SituationReportMatch | undefined {
  const fields = [ ['headline', point.title.slice(0, 500)], ['summary', (point.summary || '').slice(0, 1500)] ] as const;
  for (const [field, text] of fields) {
    if (!pattern.test(plain(text))) continue;
    let offset = 0;
    const words = [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map(word => {
      const normalized = plain(word[0]);
      const entry = { normalized, start: offset, end: offset + normalized.length, sourceStart: word.index!, sourceEnd: word.index! + word[0].length };
      offset = entry.end + 1;
      return entry;
    });
    const match = pattern.exec(words.map(word => word.normalized).join(' '));
    if (!match) continue;
    const covered = words.filter(word => word.end > match.index && word.start < match.index + match[0].length);
    if (covered.length) return { field, phrase: text.slice(covered[0].sourceStart, covered[covered.length - 1].sourceEnd) };
  }
  return undefined;
}

export function reportHasMappedPlace(point: NewsGeoPoint): boolean {
  return Boolean(point.locationName?.trim()) && Number.isFinite(point.lat) && Number.isFinite(point.lng)
    && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180;
}

// Deduplicate URL variants without erasing real article identifiers held in queries.
export function reportUrl(url: string): string {
  const value = new URL(url);
  value.hash = '';
  for (const key of [...value.searchParams.keys()]) {
    if (/^utm_|^(?:fbclid|gclid|mc_cid|mc_eid)$/i.test(key)) value.searchParams.delete(key);
  }
  value.searchParams.sort();
  return value.href;
}

/** Bounded transient projection of already authorized, situation-scoped Memory news.
 * One representative article contributes once per matching topic, independent of
 * linked source counts or map coordinates. The original point is the open action. */
export function selectSituationReports(rows: readonly NewsGeoPoint[], now = Date.now()): SituationReportSelection {
  const candidates: { report: SituationReport; at: number; keys: string[] }[] = [];
  const oldest = now - SITUATION_REPORT_WINDOW_HOURS * 3_600_000;
  for (const point of rows.slice(0, SITUATION_REPORT_SCAN_LIMIT)) {
    if (point.sourceType === 'custom-layer' || !isSituationStory(point)) continue;
    const publishedAt = recordedNewsDate(newsPointRecordedDate(point, now));
    // Month/year precision cannot establish publication within a daily window.
    if (!publishedAt || publishedAt.length < 10) continue;
    const at = Date.parse(publishedAt);
    if (at < oldest || at > now || !Number.isFinite(at)) continue;
    const source = point.sourceNames?.[0]?.trim() || point.source?.trim();
    if (!source) continue;
    const article = situationArticleIdentity(point);
    const url = publicSituationUrl(point.url);
    if (point.url ? !url : !article.canonicalArticleId || !article.canonicalRevisionId) continue;
    const keys = [article.canonicalArticleId ? 'article:' + article.canonicalArticleId : 'point:' + point.id];
    if (url) keys.push('url:' + reportUrl(url));
    candidates.push({ report: { point, source, publishedAt }, at, keys });
  }
  candidates.sort((a, b) => b.at - a.at);
  const seen = new Set<string>();
  const buckets = [...definitions, ...focusedTopics].map(({kind, label, pattern}) => ({
    pattern, publishers: new Set<string>(),
    group: { kind, label, count: 0, sourceCount: 0, reports: [] as SituationTopicReport[],
      hourly: Array<number>(24).fill(0), hourlyReports: Array.from({length: 24}, () => [] as SituationTopicReport[]) },
  }));
  const groups = buckets.slice(0, definitions.length).map(item => item.group);
  const parents = new Map(groups.map(group => [group.kind, group]));
  const focuses = buckets.slice(definitions.length).map(item => item.group);
  const places = new Map<string, PlaceCoverage>();
  const timeline: SituationReport[] = [];
  let located = 0;
  let reportCount = 0;
  let nextExpiryAt: number | undefined;
  for (const { report, keys, at } of candidates) {
    const duplicate = keys.some(key => seen.has(key));
    for (const key of keys) seen.add(key);
    if (duplicate) continue;
    // A time-of-day chart must never turn a date-only stamp into a midnight observation.
    const timed = report.publishedAt.length > 10;
    const name = report.point.locationName?.trim();
    if (name && timed && reportHasMappedPlace(report.point)) {
      if (timeline.length < 48) timeline.push(report);
      const key = JSON.stringify([name.toLowerCase(), report.point.lat.toFixed(3), report.point.lng.toFixed(3)]);
      const place = places.get(key);
      if (place) place.count++;
      else places.set(key, { name, latest: report, count: 1 });
      located++;
    }
    const expiresAt = at + SITUATION_REPORT_WINDOW_HOURS * 3_600_000 + 1;
    nextExpiryAt = Math.min(nextExpiryAt ?? expiresAt, expiresAt);
    const title = plain(report.point.title.slice(0,500)), summary = plain((report.point.summary || '').slice(0,1500));
    const matches = (pattern: RegExp) => pattern.test(title) || pattern.test(summary);
    const matched = new Map<SituationReportGroup, RegExp>();
    for (const [index, {group, pattern}] of buckets.entries()) {
      if (!matches(pattern)) continue;
      matched.set(group, pattern);
      const focus = focusedTopics[index - definitions.length];
      if (!focus) continue;
      const parent = parents.get(group.kind)!;
      if (!matched.has(parent)) matched.set(parent, pattern);
      const military = parents.get('military')!;
      if (focus.military && !matched.has(military)) matched.set(military, pattern);
    }
    if (!matched.size) continue;
    reportCount++;
    for (const { group, publishers } of buckets) {
      const evidence = matched.get(group);
      if (!evidence) continue;
      group.count++;
      const hour = timed ? Math.max(0, 23 - Math.floor((now - at) / 3_600_000)) : undefined;
      if (hour !== undefined) group.hourly[hour]++;
      publishers.add(report.source.toLocaleLowerCase());
      const keepLatest = group.reports.length < REPORTS_PER_GROUP;
      const keepHourly = hour !== undefined && group.hourlyReports[hour].length < REPORTS_PER_GROUP;
      if (keepLatest || keepHourly) {
        const match = sourceMatch(report.point, evidence);
        if (!match) continue;
        const topicReport = { ...report, match };
        if (keepLatest) group.reports.push(topicReport);
        if (keepHourly && hour !== undefined) group.hourlyReports[hour].push(topicReport);
      }
    }
  }
  for (const {group,publishers} of buckets) group.sourceCount = publishers.size;
  return { places: [...places.values()].slice(0, 12), timeline, located, groups, focuses, reportCount, limited: rows.length >= SITUATION_REPORT_SCAN_LIMIT, nextExpiryAt };
}
