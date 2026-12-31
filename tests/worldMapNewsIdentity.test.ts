import assert from 'node:assert/strict';
import {extractNewsGeoPointBatch,mergeNewsGeoPoints,createNewsLayerGeoPoints} from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
import type {Article} from '../src/store/useNewsStore';
import {articleTopicKnowledgeSlugs,classifyArticleTopics} from '../src/features/global-feed/runtime/canonical-news/canonicalArticleTopics';
import {normalizeMapArticle} from '../src/features/world-map/ui/normalizeMapArticle';
import {isSituationStory} from '../src/features/world-map/ui/situation';
import {coordinatesFromMetadata} from '../src/features/world-map/ui/memoryCoordinates';
import {resolveNewsLocationDetailed,warmNewsCityGazetteer} from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
await warmNewsCityGazetteer();
const article:Article={id:'source-1',title:'Artificial intelligence research in Austin, Texas',contentSnippet:'Austin, Texas researchers discuss artificial intelligence and data privacy.',source:'Fixture News',link:'https://example.test/austin',pubDate:'2026-10-04T12:00:00Z',image:'https://example.test/storm.jpg',tags:['global-expanded','direct-rss','world-map-regional-sweep'],canonicalArticleId:'canonical:a',canonicalRevisionId:'revision:a:2',canonicalStoryId:'story:storm'};
const point=extractNewsGeoPointBatch({articles:[article],flashEvents:[],sportsArticles:[]})[0];
assert.ok(point,'located reporting remains visible');
{
  const privateItem = { ...point, id: 'private-wire:1', privateSourceType: 'email' as const,
    sourceType: 'flash-wire' as const, summary: 'Private-only background text', tags: ['private-tag'] };
  for (const [first, second] of [[privateItem, point], [point, privateItem]]) {
    const rows = mergeNewsGeoPoints([first], [second]);
    assert.equal(rows.length, 2, 'email and public rows must not combine even if their source URLs match');
    const publicItem = rows.find(row => row.id === point.id);
    assert.equal(publicItem?.summary, point.summary);
    assert.ok(!publicItem?.tags?.includes('private-tag'));
    assert.equal(rows.find(row => row.id === privateItem.id)?.privateSourceType, 'email');
  }
}
assert.equal(point.canonicalArticleId,article.canonicalArticleId);
assert.deepEqual(point.canonicalArticleIds,[article.canonicalArticleId]);
assert.equal(point.canonicalRevisionId,article.canonicalRevisionId);
assert.equal(point.canonicalStoryId,article.canonicalStoryId);
assert.deepEqual(point.tags,articleTopicKnowledgeSlugs(classifyArticleTopics({title:article.title,snippet:article.contentSnippet})));
assert.ok(point.tags?.includes('ai'));
assert.ok(!point.tags?.includes('direct-rss'),'feed routing labels are provenance, not article hashtags');
const second=extractNewsGeoPointBatch({articles:[{...article,id:'source-2',canonicalArticleId:'canonical:b',canonicalRevisionId:'revision:b:1',tags:['rain']}],flashEvents:[],sportsArticles:[]})[0];
const merged=mergeNewsGeoPoints([{...point,tags:['Austin','heavy-rain']}],[{...second,tags:['rain']}]);
assert.equal(merged.length,1,'same article URL still deduplicates');
assert.deepEqual(merged[0].canonicalArticleIds,['canonical:a','canonical:b']);
assert.equal(merged[0].canonicalRevisionId,article.canonicalRevisionId,'revision belongs to the retained primary canonical identity');
assert.deepEqual(new Set(merged[0].tags),new Set(['Austin','heavy-rain','rain']));
const custom=createNewsLayerGeoPoints({layerId:'austin',layerName:'Austin',query:'Austin',locationName:'Austin',lat:30,lng:-97,region:'north-america',articles:[article]});
assert.equal(custom[0].canonicalArticleId,article.canonicalArticleId);
assert.equal(custom[0].canonicalRevisionId,article.canonicalRevisionId);
const scope={layerId:'geo',layerName:'Austin',query:'Austin',locationName:'Austin',lat:30,lng:-97,region:'north-america' as const};
const unknown={...article,id:'unknown',title:'Company schedules annual meeting',contentSnippet:'Details to follow.'};
assert.deepEqual(createNewsLayerGeoPoints({...scope,articles:[]}),[],'an empty search is not a manual pin');
assert.deepEqual(createNewsLayerGeoPoints({...scope,articles:[unknown],places:new Map()}),[],'no place service answer must not imply Austin');
const manual=createNewsLayerGeoPoints({...scope,manualArticleId:unknown.id,articles:[unknown,{...unknown,id:'unrelated'}],places:new Map()});
assert.equal(manual.length,1);
assert.equal(manual[0].geoMethod,'manual-pin');
assert.equal(manual[0].lat,30);
console.log('World Map canonical identity, revision, story and hashtag propagation passed.');
const envelope={...article,canonicalObservationId:'observation:a',canonicalProjectionId:'projection:a',canonicalProjectionStatus:'reviewed',articleTopics:classifyArticleTopics({title:article.title,snippet:article.contentSnippet}),articleTopicCandidates:[],feedScopeTags:['global-expanded'],language:'en',originalTitle:'Original title',embedding:[1,2,3]};
const normalized=normalizeMapArticle(envelope,0);
for(const key of ['canonicalArticleId','canonicalRevisionId','canonicalObservationId','canonicalStoryId','canonicalProjectionId','canonicalProjectionStatus','articleTopics','articleTopicCandidates','feedScopeTags','language','originalTitle'] as const) assert.deepEqual(normalized[key],envelope[key],key);
assert.equal(normalized.embedding,undefined,'unused vectors do not inflate map state');
assert.equal(extractNewsGeoPointBatch({articles:[normalized],flashEvents:[],sportsArticles:[]})[0].canonicalArticleId,article.canonicalArticleId,'identity survives the actual map normalizer');
for (const [origin, flags] of [
  [{ privateSourceType: 'email' }, { privateSourceType: 'email' }],
  [{ sourceType: 'twitter' }, { privateSourceType: 'twitter' }],
  [{ metadata: { article: { privateSourceKinds: ['email'] }, privateText: 'Never copy metadata' } }, { privateSourceType: 'email' }],
  [{ metadata: { epistemicStatus: 'model_generated' } }, { modelGenerated: true }],
  [{ generatedBy: 'model' }, { modelGenerated: true }],
  [{ modelGenerated: true }, { modelGenerated: true }],
  [{ fixture: true }, { synthetic: true }],
] as const) {
  const row = normalizeMapArticle({ ...envelope, ...origin }, 0);
  assert.equal('metadata' in row, false);
  const [restricted] = extractNewsGeoPointBatch({ articles: [row] });
  assert.ok(restricted);
  for (const [key, value] of Object.entries(flags)) {
    assert.equal(row[key as keyof typeof row], value);
    assert.equal(restricted[key as keyof typeof restricted], value);
  }
  assert.equal(isSituationStory(restricted), false);
  assert.deepEqual(mergeNewsGeoPoints([restricted], [point]).filter(isSituationStory), [point]);
}
for(const value of [null,undefined,'',' ',true,false,[],{}]) {
  assert.equal(coordinatesFromMetadata({lat:value,lng:0}),null);
  assert.equal(coordinatesFromMetadata({coordinates:[0,value]}),null);
}
assert.deepEqual(coordinatesFromMetadata({lat:0,lng:0}),{lat:0,lng:0});
assert.deepEqual(coordinatesFromMetadata({location:{coordinates:[-97,30]}}),{lat:30,lng:-97});
assert.equal(resolveNewsLocationDetailed({title:'A report without geographic evidence',source:'Netherlands News',url:'https://news.test/netherlands',metadata:{article:{sourceProfile:{country:'Netherlands'},provider:'Netherlands News'}}}),null,'publisher country and provenance cannot place the reported event');
const barcelona={title:'Flooding in Barcelona',summary:'Heavy rain in Barcelona, with roads closed.',metadata:{article:{sourceProfile:{country:'Netherlands'}}}};
assert.equal(resolveNewsLocationDetailed(barcelona),null,'Publisher geography cannot decide between the Spanish and Venezuelan cities');
assert.equal(resolveNewsLocationDetailed({...barcelona,title:'Flooding in Barcelona, Spain'})?.placePath?.[0].id,'registry:geonames:3128760','Named reporting location wins over publisher geography');
assert.equal(resolveNewsLocationDetailed({...barcelona,title:'Flooding in Barcelona, Venezuela'})?.placePath?.[0].id,'registry:geonames:3648559','A namesake keeps its own country');
assert.equal(resolveNewsLocationDetailed({title:'Flooding in Spain',summary:'Spain experienced heavy rain.'})?.needsAIReview,true,'country references remain approximate');
const tanker={title:'US hits commercial tanker in Gulf of Oman as tensions flare',summary:'Ship tried to break through American naval blockade of Iranian ports, Central Command says of its first attack in a month',tags:['united-states','finance']};
assert.equal(resolveNewsLocationDetailed(tanker)?.label,'Gulf of Oman','The named gulf is neither the actor nor the country capital');
assert.equal(resolveNewsLocationDetailed(tanker)?.needsAIReview,true);
assert.equal(resolveNewsLocationDetailed({title:'Saudi and Yemeni Airports Hit in New Round of Strikes',summary:'Saudi and Yemeni Airports Hit in New Round of Strikes',source:'The New York Times',tags:['new-york','united-states']}),null,'Publisher/entity topic tags do not create event coordinates');
const dammam={title:'Saudi authority confirms Houthi attack on Dammam airport',summary:'Yemen’s Houthis have struck King Fahd International Airport in Dammam, Saudi Arabia’s civil aviation authority says. Dammam lies 410km (254 miles) northeast of Riyadh.'};
assert.equal(resolveNewsLocationDetailed(dammam)?.label,'Dammam','The named event city is now indexed; its comparison with Riyadh cannot borrow Riyadh coordinates');
assert.ok(Math.abs(resolveNewsLocationDetailed(dammam)!.lng-50.10)<.05);
assert.equal(resolveNewsLocationDetailed({title:'Unlisted hamlet reports damage',summary:'The unlisted hamlet lies 410km northeast of Riyadh.'}),null,'An entirely unlisted place still cannot borrow comparison-city coordinates');
assert.equal(resolveNewsLocationDetailed({...dammam,title:'Airport attack in Riyadh'})?.label,'Riyadh','An independent primary named-place mention remains eligible');
assert.equal(resolveNewsLocationDetailed({...dammam,metadata:{lat:26.47,lng:49.8}})?.label,'Detected Coordinates','Explicit geographic evidence retains priority');
assert.equal(resolveNewsLocationDetailed({...dammam,metadata:{lat:999,lng:49.8}}),null,'Invalid explicit coordinates do not fall back to a guessed city');
assert.equal(resolveNewsLocationDetailed({...dammam,metadata:{locations:[{lat:26.47,lng:49.8},{lat:25,lng:45}]}}),null,'Multiple explicit locations do not choose an arbitrary first coordinate');
for(const metadata of [{geometry:{type:'Point',coordinates:[32.123,30.456]}},{article:{geometry:{type:'Point',coordinates:[32.123,30.456]}}}]){const located=resolveNewsLocationDetailed({...dammam,metadata});assert.equal(located?.lat,30.456);assert.equal(located?.lng,32.123,'GeoJSON axis order is not guessed from serialized prose');}
assert.equal(resolveNewsLocationDetailed({title:'Um tratador conta sua história',summary:'Eu gosto muito da minha profissão. Tudo que eu posso fazer com os animais eu faço.'}), null, 'lowercase Portuguese eu cannot fall back to Europe');
assert.equal(resolveNewsLocationDetailed({title:'EU leaders announce a new agreement'})?.region,'europe','real uppercase EU acronym remains supported');
assert.equal(resolveNewsLocationDetailed({title:'AI Gender Bias: A study finds people reward male-presenting AI assistants more than female ones'}),null,'A common gender adjective is not geographic evidence for Malé');
for(const title of ['Floods in Malé','Floods in Male\u0301','Malé, Maldives: roads closed','Male, Maldives: roads closed'])assert.equal(resolveNewsLocationDetailed({title})?.label,'Male','Accented or country-qualified location remains supported: '+title);
const maldives = resolveNewsLocationDetailed({title:'Flooding in Maldives'});
assert.equal(maldives?.label,'Maldives');
assert.equal(maldives?.precision,'region');
assert.equal(maldives?.placePath?.[0].id,'registry:iso3166_1_alpha3:MDV');
const precise=resolveNewsLocationDetailed({title:'Observed coordinates 4.1755, 73.5093'});assert.equal(precise?.label,'Detected Coordinates');assert.equal(precise?.lat,4.1755);assert.equal(precise?.lng,73.5093);
assert.equal(extractNewsGeoPointBatch({articles:[{...article,title:'A report without geographic evidence',contentSnippet:'A technology report.',tags:['Netherlands'],articleTopics:undefined,sourceProfile:undefined}],flashEvents:[],sportsArticles:[]}).length,0,'feed scope tags cannot force an unrelated pin');
const approximate={...point,geoConfidence:.98,needsAIReview:true};
assert.equal(mergeNewsGeoPoints([approximate],[approximate])[0].needsAIReview,true,'duplicate high-scoring country/region matches retain approximation');
const pinned={...point,pinned:true,lat:31,lng:-96};
const retainedPin=mergeNewsGeoPoints([pinned],[point])[0];
assert.equal(retainedPin.pinned,true);assert.equal(retainedPin.lat,31,'incoming feed metadata cannot remove a manual pin');
const newerPin=mergeNewsGeoPoints([point],[pinned])[0];
assert.equal(newerPin.pinned,true);assert.equal(newerPin.lat,31,'an explicit incoming pin takes precedence');
const otherPublisher = {...second,url:'https://other.test/austin',title:point.title,summary:'A much longer but different publisher summary.',image:'https://other.test/image.jpg'};
const representative = mergeNewsGeoPoints([point],[otherPublisher])[0];
assert.equal(representative.url,point.url);assert.equal(representative.title,point.title);
assert.equal(representative.summary,point.summary);assert.equal(representative.image,point.image);
assert.equal(representative.canonicalArticleId,point.canonicalArticleId);assert.equal(representative.canonicalRevisionId,point.canonicalRevisionId);
assert.deepEqual(representative.canonicalArticleIds,['canonical:a','canonical:b']);
const legacy = {...point,canonicalArticleIds:undefined,canonicalArticleId:'legacy-url-fingerprint',canonicalRevisionId:undefined,canonicalStoryId:undefined};
const legacyMerged = mergeNewsGeoPoints([legacy],[otherPublisher])[0];
assert.equal(legacyMerged.url,legacy.url);assert.equal(legacyMerged.canonicalArticleId,'legacy-url-fingerprint');
assert.equal(legacyMerged.canonicalRevisionId,undefined,'another publisher cannot supply the legacy representative revision');
assert.ok(!legacyMerged.canonicalArticleIds?.includes(legacyMerged.canonicalArticleId!), 'related IDs cannot turn a legacy display identity into an attested reader ID');
const revision = {...point,canonicalRevisionId:'revision:a:3',timestamp:point.timestamp+1,summary:'Updated same-article reporting.',image:'https://example.test/new.jpg'};
const latest = mergeNewsGeoPoints([point],[revision])[0];
assert.equal(latest.canonicalRevisionId,'revision:a:3');assert.equal(latest.summary,revision.summary);assert.equal(latest.image,revision.image);
assert.equal(mergeNewsGeoPoints([revision],[point])[0].canonicalRevisionId,'revision:a:3','older refresh cannot roll revision back');
const oldPhoto = {...point,image:'https://example.test/old.jpg'};
const nextWithoutPhoto = {...revision,image:undefined};
assert.equal(mergeNewsGeoPoints([oldPhoto],[nextWithoutPhoto])[0].image,undefined,'a new edition cannot inherit an old photo at the same address');
assert.equal(mergeNewsGeoPoints([nextWithoutPhoto],[oldPhoto])[0].image,undefined,'late arrival of an older edition cannot fill that photo either');
assert.equal(mergeNewsGeoPoints([oldPhoto],[{...point,image:undefined}])[0].image,oldPhoto.image,'same edition retains its source-backed image');
assert.equal(mergeNewsGeoPoints([{...legacy,sourceArticleIds:['flash-wire:primary'],image:undefined}],[otherPublisher])[0].sourceArticleIds?.[0],'flash-wire:primary');
const upgraded = mergeNewsGeoPoints([legacy],[point])[0];
assert.equal(upgraded.canonicalArticleId,point.canonicalArticleId,'same URL can acquire its own canonical identity');
assert.notEqual(resolveNewsLocationDetailed({title:'Heat-trapping gas once frozen in Arctic ground is warming the planet',summary:'Methane is leaking from thawing Alaska permafrost.'})?.label,'Miami','climate heat is not the basketball team');
assert.equal(resolveNewsLocationDetailed({title:'Movie opening recalls Lions for Lambs',summary:'The film had a disappointing box office opening.'}),null,'movie title is not Detroit reporting');
assert.equal(resolveNewsLocationDetailed({title:'Heat advance in NBA playoffs',summary:'The basketball team announced its playoff roster.'})?.label,'Miami','real sports shorthand remains supported');
assert.equal(resolveNewsLocationDetailed({title:'Lions set new roster for the NFL season'})?.label,'Detroit');
assert.equal(resolveNewsLocationDetailed({title:'Heat win',sourceType:'sports-feed'})?.label,'Miami','explicit sports feed context supports team shorthand');
const laterPublisher = {...otherPublisher,timestamp:point.timestamp+100};
const mixed = mergeNewsGeoPoints([point],[laterPublisher])[0];
const upgradedMixed = mergeNewsGeoPoints([mixed],[revision])[0];
assert.equal(upgradedMixed.canonicalRevisionId,revision.canonicalRevisionId,'another publisher\'s later cluster timestamp cannot block a primary article revision');
assert.equal(upgradedMixed.timestamp,laterPublisher.timestamp,'cluster retains aggregate freshness');
assert.equal(upgradedMixed.articleTimestamp,revision.timestamp,'reader retains primary article publication time');
const legacyRefresh = {...legacy,timestamp:legacy.timestamp+1,title:'Updated headline about artificial intelligence research in Austin, Texas',summary:'A complete newer same-URL report.'};
const updatedLegacy = mergeNewsGeoPoints([legacy],[legacyRefresh])[0];
assert.equal(updatedLegacy.title,legacyRefresh.title);assert.equal(updatedLegacy.summary,legacyRefresh.summary,'non-admitted articles still receive complete same-URL updates');
