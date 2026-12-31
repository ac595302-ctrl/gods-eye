import assert from 'node:assert/strict';
import {newsPointDateIsAhead,recordedNewsDate,newsPointRecordedDate} from '../src/features/world-map/runtime/recordedNewsDate';
import {extractNewsGeoPointBatch,mergeNewsGeoPoints,createNewsLayerGeoPoints,sortNewsGeoPoints} from '../src/features/world-map/runtime/geographic-data/newsGeoExtraction';
const article={id:'fiction',title:'Fictional reporting in Barcelona',contentSnippet:'Synthetic Barcelona source record.',source:'Fixture',link:'https://example.test/date',pubDate:'',image:''};
const unknown=extractNewsGeoPointBatch({articles:[article]})[0];assert.ok(unknown);assert.equal(unknown.recordDate,null);assert.equal(newsPointRecordedDate(unknown),null,'Projection capture time is not a publication date');
for(const raw of ['2024','2024-06','2024-06-03'])assert.equal(recordedNewsDate(raw),raw);
for(const raw of ['',null,'not a date','12','2024-02-31'])assert.equal(recordedNewsDate(raw),null);
assert.equal(recordedNewsDate('Wed, 03 Jun 2026 12:30:00 GMT'),'2026-06-03T12:30:00.000Z');
assert.equal(recordedNewsDate('June 2024'),'2024-06');assert.equal(recordedNewsDate('June 3, 2024'),'2024-06-03');
assert.equal(recordedNewsDate('2024-06-03T12:30:00'),null,'An unobserved timezone is not borrowed from the device');assert.equal(recordedNewsDate('10/11/2026'),null,'Ambiguous numeric ordering is not guessed');
assert.equal(newsPointRecordedDate({timestamp:Date.parse('2026-10-11'),articleTimestamp:Date.parse('2026-10-08')}),'2026-10-08T00:00:00.000Z');
const older=extractNewsGeoPointBatch({articles:[{...article,pubDate:'2024-06-03'}]})[0],newer=extractNewsGeoPointBatch({articles:[{...article,id:'other',link:'https://other.test/date',pubDate:'2026-10-11'}]})[0];
const merged=mergeNewsGeoPoints([older],[newer])[0];assert.equal(merged.recordDate,'2024-06-03');assert.equal(merged.timestamp,newer.timestamp);assert.equal(newsPointRecordedDate(merged),'2024-06-03','Another publisher’s newer cluster freshness does not become the representative source date');
const layer={layerId:'fixture',layerName:'Fixture',query:'Fixture',locationName:'Barcelona',lat:41,lng:2,region:'europe' as const};
assert.deepEqual(createNewsLayerGeoPoints({...layer,articles:[]}),[],'An empty saved search has no publication or synthetic map pin');
const anchored=createNewsLayerGeoPoints({...layer,manualArticleId:'manual',articles:[{...article,id:'manual',title:'Undated update',contentSnippet:'Observation',link:'https://example.test/observation'}]});
assert.equal(anchored.length,1);assert.equal(anchored[0].recordDate,null,'An explicit saved location supplies no publication time');
// A publisher's local time labelled as UTC is hours ahead: its true time is unknown, so none is given (29 Nov 2026).
{const now=Date.UTC(2026,10,30,2),ahead={recordDate:'2026-11-30T09:42:00.000Z',timestamp:now};
assert.equal(newsPointDateIsAhead(ahead,now),true);assert.equal(newsPointRecordedDate(ahead,now),null);
assert.equal(newsPointRecordedDate(ahead,now+8*3_600_000),'2026-11-30T09:42:00.000Z','kept as given once it is not ahead');
assert.equal(newsPointRecordedDate({recordDate:'2026-11-30T02:05:00.000Z',timestamp:now},now),'2026-11-30T02:05:00.000Z','a few minutes of clock difference');
assert.equal(newsPointRecordedDate({recordDate:null,timestamp:now},now),null);assert.equal(newsPointDateIsAhead({recordDate:null,timestamp:now},now),false);}
{const now=Date.UTC(2026,10,30,2),point=(id:string,timestamp:number,priority:'normal'|'high'='normal')=>({id,timestamp,priority,recordDate:new Date(timestamp).toISOString()}) as any;
assert.deepEqual(sortNewsGeoPoints([point('ahead',now+7*3_600_000),point('old',now-3_600_000),point('new',now-60_000),point('high',now-9*3_600_000,'high')],now).map(item=>item.id),['high','new','old','ahead'],'newest first within a priority; a time ahead of now is not the newest');}
console.log('Map record dates preserve source precision and identity; unknown dates and anchors never inherit capture or unrelated cluster times.');
// A story with no given date is not the newest: it follows the dated stories of its priority (19 Dec 2026).
{const now=Date.UTC(2026,11,19,9),dated=(id:string,timestamp:number,recordDate:string|null)=>({id,timestamp,recordDate,priority:'normal'}) as never;
assert.deepEqual(sortNewsGeoPoints([dated('undated',now,null),dated('dated',now-3_600_000,new Date(now-3_600_000).toISOString())],now).map(item=>item.id),['dated','undated']);}
