import assert from 'node:assert/strict';
import { matchesSituationStory } from '../src/features/world-map/ui/situation';
import type { NewsGeoPoint } from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
import { classifySituationReport, selectSituationReports } from '../src/features/world-map/ui/situationReports';

const now = Date.parse('2026-12-27T12:00:00Z');
const story = (id: string, title: string, overrides: Partial<NewsGeoPoint> = {}): NewsGeoPoint => ({
  id, title, summary: '', source: 'Example News', url: `https://example.org/report/${id}`,
  canonicalArticleId: id, canonicalRevisionId: id + '-revision', lat: 18, lng: -66,
  locationName: 'San Juan', region: 'latin-america', priority: 'normal', sourceType: 'unified-news',
  timestamp: now - 2000, ...overrides,
});
const air = story('air', 'Reabren el aeropuerto y reanudan vuelos comerciales');
const military = story('military', 'La fuerza aérea confirma ejercicios militares con aeronaves');
const defense = story('defense', 'Reports of air defence systems in the region');
const shipping = story('shipping', 'Buques de carga suspenden operaciones en el puerto', { source: 'Noticias Ejemplo' });
const notice = story('notice', 'Autoridades emiten aviso a los navegantes', { source: 'Noticias Ejemplo' });
assert.deepEqual(classifySituationReport(air), ['aviation']);
assert.deepEqual(classifySituationReport(military), ['aviation', 'military']);
assert.deepEqual(classifySituationReport(defense), ['airDefense']);
assert.deepEqual(classifySituationReport(shipping), ['shipping']);
assert.deepEqual(classifySituationReport(notice), ['notices']);
assert.deepEqual(classifySituationReport({ title: 'Cierran espacio aéreo tras emitir NOTAM', summary: '' }), ['aviation', 'notices']);
assert.deepEqual(classifySituationReport({ title: 'Cargo político y defensa jurídica de un funcionario', summary: 'Caza furtiva' }), []);
assert.deepEqual(classifySituationReport({ title: 'Defense lawyer discusses the case', summary: 'A leg injury affected runners.' }), []);
assert.deepEqual(classifySituationReport({ title: 'Campaign focuses on air', summary: 'defense attorney denies the accusation.' }), []);
assert.deepEqual(classifySituationReport({ title: 'Authorities identify missile debris', summary: '' }), []);
assert.deepEqual(classifySituationReport({ title: 'Naval exercises involve a warship', summary: '' }), ['military', 'shipping']);
assert.deepEqual(classifySituationReport({ title: 'Se informa sobre misiles tierra-aire', summary: '' }), ['airDefense']);

const excluded = [
  story('private', 'Military aircraft', { privateSourceType: 'email' }),
  story('generated', 'Military aircraft', { modelGenerated: true }),
  story('synthetic', 'Military aircraft', { synthetic: true }),
  story('custom', 'Military aircraft', { sourceType: 'custom-layer' }),
  story('cluster', 'Military aircraft', { clusterCount: 2 }),
  story('old', 'Military aircraft', { recordDate: '2026-12-26T11:59:59Z' }),
  story('ahead', 'Military aircraft', { recordDate: '2026-12-27T12:00:01Z' }),
  story('unknown', 'Military aircraft', { recordDate: null }),
  story('coarse', 'Military aircraft', { recordDate: '2026-12' }),
  story('unsafe', 'Military aircraft', { url: 'https://example.org/report?token=private' }),
  story('internal', 'Military aircraft', { url: 'http://localhost:3000/news' }),
  story('unattributed', 'Military aircraft', { source: '' }),
  story('noncanonical', 'Military aircraft', { canonicalArticleId: undefined, canonicalRevisionId: undefined, url: undefined }),
];
const selected = selectSituationReports([air, military, defense, shipping, notice, ...excluded], now);
assert.equal(selected.reportCount, 5, 'An article with two topics contributes just once overall.');
assert.equal(selected.nextExpiryAt, air.timestamp + 24 * 3_600_000 + 1, 'Expiry is derived from the oldest counted publication.');
assert.deepEqual(selected.groups.map(({ kind, count, sourceCount }) => [kind, count, sourceCount]), [
  ['aviation', 2, 1], ['military', 1, 1], ['airDefense', 1, 1], ['shipping', 1, 1], ['notices', 1, 1],
]);
assert.equal(selected.groups[0].reports[0].point, air, 'Opening evidence retains the original scoped source record.');
assert.equal(selected.groups[0].reports[0].publishedAt, new Date(air.timestamp).toISOString());

const dateOnly = story('date-only', 'Air traffic resumes', { recordDate: '2026-12-27', timestamp: now });
const dedup = selectSituationReports([
  { ...air, id: 'same-canonical-id', url: 'https://example.org/report/republished', timestamp: air.timestamp - 10 },
  { ...air, id: 'same-url', canonicalArticleId: undefined, canonicalRevisionId: undefined, url: `${air.url}?utm_source=feed#top`, timestamp: air.timestamp - 20 },
  { ...air, source: 'Example News + 9', sourceNames: ['Example News', 'Another Source'], sourceCount: 10 },
  dateOnly,
  story('query-1', 'Air traffic resumes', { url: 'https://example.org/view?id=1' }),
  story('query-2', 'Air traffic resumes', { url: 'https://example.org/view?id=2' }),
], now);
assert.equal(dedup.reportCount, 4, 'Canonical duplicates and URL receipts collapse, distinct query IDs remain separate.');
assert.equal(dedup.groups[0].sourceCount, 1, 'Related source names are not independent classified reports.');
assert.equal(dedup.groups[0].reports.find(row => row.point.id === 'date-only')?.publishedAt, '2026-12-27');

const latest = story('revised', 'School opens', { timestamp: now - 1000 });
const oldRevision = { ...latest, title: 'Military aircraft', canonicalRevisionId: 'old', timestamp: now - 5000 };
assert.equal(selectSituationReports([oldRevision, latest], now).reportCount, 0, 'An earlier publication revision cannot keep a withdrawn topic alive.');
const many = Array.from({ length: 70 }, (_, i) => story('n' + i, 'Air traffic resumes', { timestamp: now - i }));
const group = selectSituationReports(many, now).groups[0];
assert.equal(group.count, 70);
assert.equal(group.reports.length, 24);
assert.equal(group.reports[group.reports.length - 1].point.id, 'n23');
console.log('situation reports: source restrictions, dated evidence, multilingual topics, original references and bounded deduplication');

const hour = 3_600_000;
const contrast = selectSituationReports([
  story('recent1', 'Air traffic resumes', {timestamp: now - 2000}),
  story('recent2', 'Air traffic resumes', {timestamp: now - hour * 8, locationName:'Ponce', lat:18.01}),
  story('recent3', 'A new bike trail', {timestamp: now - hour}),
  story('stale', 'Air traffic resumes', {timestamp: now - hour * 25}),
  dateOnly, ...excluded,
], now);
assert.equal(contrast.groups[0].hourly.slice(-6).reduce((a,b)=>a+b), 1);
assert.equal(contrast.groups[0].hourly.slice(-12,-6).reduce((a,b)=>a+b), 1);
assert.equal(contrast.located, 3);
assert.deepEqual(contrast.places.map(({name,count})=>[name,count]), [['San Juan',2],['Ponce',1]]);
assert.equal(contrast.places[0].latest.point.id, 'recent1');

assert.deepEqual(contrast.timeline.map(({point}) => point.id), ['recent1','recent3','recent2'], 'Timeline includes located timed reports, including reports without a special topic.');
assert.equal(contrast.groups[0].hourlyReports[23][0].point.id, 'recent1');
assert.equal(contrast.groups[0].hourlyReports[15][0].point.id, 'recent2');
assert.equal(contrast.groups[0].reports.find(row => row.point.id === 'date-only')?.publishedAt, '2026-12-27');
assert.equal(contrast.groups[0].hourlyReports.flat().some(row => row.point.id === 'date-only'), false);
assert.equal(selected.groups[0].reports[0].match.phrase, 'aeropuerto');
const phrase = story('source-phrase', 'Updates from the region', { summary: 'Se informa sobre misiles tierra-aire y otras novedades.' });
const phraseGroup = selectSituationReports([phrase], now).groups.find(item => item.kind === 'airDefense')!;
assert.deepEqual(phraseGroup.reports[0].match, { field: 'summary', phrase: 'misiles tierra-aire' }, 'Show the actual source wording with punctuation intact.');
const crowded = selectSituationReports([...many, story('older-hour', 'Air traffic resumes', {timestamp: now - hour * 10})], now);
assert.equal(crowded.timeline.length, 48);
assert.equal(crowded.groups[0].reports.length, 24);
assert.equal(crowded.groups[0].hourlyReports[23].length, 24);
assert.equal(crowded.groups[0].hourlyReports[13][0].point.id, 'older-hour', 'An older chart bar still has its own matching report even after the recent list is full.');

const phrases = [
  ['Tankers crossing the Strait of Hormuz', ['shipping']],
  ['LNG carriers and global shipping', ['shipping']],
  ['Aircraft carrier departs', ['military','shipping']],
  ['UKMTO issues warning to mariners', ['shipping','notices']],
  ['Airport reopens after a flight ban', ['aviation','notices']],
  ['Air defenses intercepted incoming ballistic missiles', ['military','airDefense']],
  ['Missiles were intercepted', ['airDefense']],
  ['Iron Dome intercepts 12 drones', ['airDefense']],
  ['דיווח על כיפת ברזל', ['airDefense']],
  ['پدافند هوایی', ['airDefense']],
  ['ناقلات النفط', ['shipping']],
  ['إغلاق المجال الجوي', ['aviation','notices']],
  ['Free shipping and returns', []],
  ['Blood vessels and circulation', []],
  ['Air tanker helps firefighters', []],
  ['Strait of Hormuz', []],
] as const;
for (const [title,expected] of phrases) assert.deepEqual(classifySituationReport({title,summary:''}),expected,title);
const intercepted = selectSituationReports([story('span','Regional update', {summary:'Reports of David’s Sling and Iron Dome.'})],now);
assert.deepEqual(intercepted.groups[2].reports[0].match,{field:'summary',phrase:'David’s Sling'});

// Independent watch frames around two countries do not include the gap or
// supply any tracking positions. All coordinates below are synthetic.
const place = (label:string, countryCode:string, lng:number) => ({
  kind:'country' as const, label, country:label, countryCode, lat:32, lng,
  area:{south:30,north:34,west:lng-1,east:lng+1}, range:200000,aliases:[],
});
const primary=place('Iran','IR',51), additional=place('Israel','IL',35);
const watch={place:primary,area:primary.area,additionalPlaces:[additional],words:[]};
const regional = [
  story('first','LNG carriers in port',{lat:32,lng:51,locationName:'Iran'}),
  story('second','Iron Dome and airspace restrictions',{lat:32,lng:35,locationName:'Israel'}),
  story('gap','Warships',{lat:32,lng:41,locationName:'Outside'}),
];
const selectedRegion=selectSituationReports(regional.filter(item=>matchesSituationStory(item,watch)),now);
assert.deepEqual(selectedRegion.places.map(place=>place.name), ['Iran','Israel']);
assert.deepEqual(selectedRegion.groups.map(group=>group.count), [1,0,1,1,1]);

// A focus searches all eligible reports, independently of the five tabs' display limits.
const carrier = story('carrier', 'Regional bulletin', {summary:'The carrier strike group returned.',timestamp:now-hour});
const crowdedSea = Array.from({length:40}, (_,i)=>story('cargo'+i,'Cargo ships in port', {timestamp:now-5000-i}));
const focused = selectSituationReports([...crowdedSea,carrier, {...carrier,id:'mirror',url:carrier.url+'?utm_source=other'},
  story('troops','Ground troops in the region'),story('land','Fighting along the front line'),
  story('gnss','GNSS interference reported'),story('gps','GPS signal spoofing'),
  story('space','New reconnaissance satellite'),story('intel','Military intelligence assessment released'),
  story('navy','Navy frigate in port'),story('notam','Coastal warning issued'),
  story('aircraft','Military transport aircraft'),story('old','Ground forces move',{timestamp:now-hour*25}),
  story('secret','Ground forces move',{privateSourceType:'email'}),
  story('fake','GNSS interference',{synthetic:true}),story('model','Spy satellite',{modelGenerated:true}),
],now);
const search = (label:string)=>focused.focuses.find(item=>item.label===label)!;
assert.equal(focused.groups.length,5);
assert.equal(focused.groups.find(group=>group.kind==='shipping')!.reports.some(row=>row.point.id==='carrier'),false);
assert.equal(search('Aircraft carriers').count,1);
assert.equal(search('Aircraft carriers').reports[0].point,carrier);
assert.deepEqual(search('Aircraft carriers').reports[0].match,{field:'summary',phrase:'carrier strike group'});
assert.equal(search('Aircraft carriers').hourly[22],1);
assert.equal(search('Land & front lines').count,2);
assert.equal(search('GNSS interference').count,2);
assert.equal(search('Military space').count,1);
assert.equal(search('Intelligence reporting').count,1);
assert.equal(search('Naval vessels').count,1);
assert.equal(search('Merchant shipping').count,40);
assert.equal(search('Maritime notices').count,1);
assert.equal(search('Military aircraft').count,1);
const unrelated = ['Carrier offers free shipping', 'Frontline healthcare workers', 'Artificial intelligence services',
  'GPS running watches', 'A satellite office opens', 'Military charity event', 'Front line', 'Tanks for water'];
const noMatch=selectSituationReports(unrelated.map((title,i)=>story('none'+i,title)),now);
assert.ok(noMatch.focuses.every(topic=>!topic.count));
assert.ok(selectSituationReports([story('split','Front line',{summary:'troops'})],now).focuses.every(topic=>!topic.count));
