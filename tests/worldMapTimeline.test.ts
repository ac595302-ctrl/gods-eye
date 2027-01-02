import assert from 'node:assert/strict';
import {TrackHistory,cardLines,clampTimelineTime,eventTrackAt,globeScreenPoint,indexNewsPlaces,newsClusterCellDegrees,newsPlaceKey,pickNewsCards,pickNewsPlaces,pickIndexedNewsPlaces,visibleAt,weatherFrameAt} from '../src/features/world-map/runtime/mapTimeline';
import {centroidFromCoordinates} from '../src/features/world-map/runtime/geographic-data/eonet';
import {MAP_LAYER_DEFAULTS} from '../src/features/world-map/ui/layerRegistry';

// World Map timeline and zoomed-out news cards: what each layer shows at a chosen time, and which
// stories become cards. Expectations are written out by hand.
const t0=Date.parse('2026-11-09T12:00:00Z'),hour=3600_000;
const rows=[{id:'old',timestamp:t0-30*hour},{id:'early',timestamp:t0-5*hour},{id:'late',timestamp:t0+2*hour},{id:'undated',timestamp:null}];
assert.deepEqual(visibleAt(rows,null).map(row=>row.id),['old','early','late','undated'],'live shows everything loaded');
assert.deepEqual(visibleAt(rows,new Date(t0)).map(row=>row.id),['early'],'only reported by then, within 24 hours; undated never placed in time');
assert.equal(clampTimelineTime(t0+40*hour,t0),t0+12*hour);assert.equal(clampTimelineTime(t0-40*hour,t0),t0-24*hour);

const point=(id:string,lat:number,lng:number,priority:'breaking'|'high'|'normal',region='europe',extra:Record<string,unknown>={})=>({id,title:`Story ${id}`,summary:'',source:'Wire',timestamp:t0,lat,lng,locationName:'Somewhere',region,priority,sourceType:'unified-news',...extra}) as any;
const cards=pickNewsCards([
 point('paris',48.85,2.35,'high'),point('berlin',52.52,13.4,'breaking'),point('brussels',50.85,4.35,'breaking'),
 point('madrid',40.4,-3.7,'normal'),point('rome',41.9,12.5,'normal'),point('tokyo',35.7,139.7,'normal','asia-pacific',{sourceCount:4}),point('seoul',37.6,127,'normal','asia-pacific')]);
assert.deepEqual(cards.map(card=>card.id),['berlin','tokyo','madrid'],'breaking first; Brussels and Paris too close to Berlin; at most two per region; spread by distance');
// With the camera view, cards are kept apart on screen (a card is 196 by 66 pixels) and far-side stories get none.
const view={center:{lat:20,lng:0},range:20_000_000,viewportHeight:780};
const centre=globeScreenPoint({lat:20,lng:0},view)!;
assert.ok(Math.abs(centre.x)<1e-6&&Math.abs(centre.y)<1e-6);
const east=globeScreenPoint({lat:20,lng:60},view)!;
// Perspective, by hand: focal = 390 / tan(17.5°) = 1236.9 px; camera 26,371 km from the centre of the Earth; the point
// faces the camera by sin²20° + cos²20°·cos60° = 0.5585, so it is 26,371 − 6,371 × 0.5585 = 22,813 km deep; it lies
// 6,371 × cos20° × sin60° = 5,185 km east: x = 1236.9 × 5185 / 22813 = 281 px. (The old orthographic estimate gave
// about 240 px; the native map drew such cards about a third further out, 25 Nov 2026.)
assert.ok(east.x>276&&east.x<286,`a point 60 degrees east sits 281 px right of centre (${east.x.toFixed(0)})`);
assert.equal(globeScreenPoint({lat:20,lng:150},view),null,'the far side carries no card');
const onScreen=pickNewsCards([point('berlin',52.52,13.4,'breaking'),point('paris',48.85,2.35,'breaking'),point('madrid',40.4,-3.7,'high'),point('cairo',30,31.2,'high','middle-east'),point('lagos',6.5,3.4,'normal','africa'),point('tokyo',35.7,139.7,'breaking','asia-pacific')],{view});
assert.deepEqual(onScreen.map(card=>card.id),['berlin','cairo','lagos'],'Paris and Madrid would sit under the Berlin card; Tokyo is on the far side');
for(const a of onScreen)for(const b of onScreen)if(a!==b){const p=globeScreenPoint(a,view)!,q=globeScreenPoint(b,view)!;assert.ok(Math.abs(p.x-q.x)>=196||Math.abs(p.y-q.y)>=66);}
// Owner, 25 Nov 2026: cards near the right edge hid under the Live Geo Feed. With the map's width and the panel's
// strip, a card that would reach under the panel is not placed; one in the free area still is.
const wide={...view,viewportWidth:1200,blocked:{left:0,right:380}};
const mumbai=globeScreenPoint({lat:19,lng:72.8},view)!;
assert.ok(mumbai.x+98>600-380&&mumbai.x+98<600,`Mumbai's card would sit under the panel but on the map (${mumbai.x.toFixed(0)})`);
assert.deepEqual(pickNewsCards([point('mumbai',19,72.8,'breaking','south-asia'),point('lagos',6.5,3.4,'normal','africa')],{view:wide}).map(card=>card.id),['lagos'],'no card under the panel');
assert.deepEqual(pickNewsCards([point('mumbai',19,72.8,'breaking','south-asia'),point('lagos',6.5,3.4,'normal','africa')],{view:{...wide,blocked:{left:0,right:0}}}).map(card=>card.id),['mumbai','lagos'],'with the panel closed it is placed');
assert.deepEqual(cardLines('Germany and France agree on a joint energy grid plan in Berlin'),['Germany and France agree on a','joint energy grid plan in','Berlin'],'whole words, nothing cut');
assert.deepEqual(cardLines('Short headline'),['Short headline']);
assert.equal(MAP_LAYER_DEFAULTS.newsCards,true);

// Aircraft history: replayed exactly as recorded, never interpolated; nothing before recording began.
const history=new TrackHistory<{icao24:string;lat:number;lng:number}>(2,3);
history.record([{icao24:'a',lat:1,lng:1},{icao24:'b',lat:5,lng:5},{icao24:'c',lat:9,lng:9}],row=>row.icao24,t0);
assert.equal(history.size,2,'bounded number of tracked objects');
history.record([{icao24:'a',lat:2,lng:2}],row=>row.icao24,t0+60_000);
assert.deepEqual(history.at(t0+30_000).map(row=>row.lat).sort(),[1,5]);
assert.deepEqual(history.at(t0+90_000,60_000).map(row=>row.lat),[2],'a stale position older than the gap is not shown');
assert.deepEqual(history.at(t0-1),[],'nothing before recording');
assert.deepEqual(history.trail('a',t0+60_000).map(row=>row.lat),[1,2]);
assert.equal(history.earliest(),t0);
const stationary = new TrackHistory<{ lat: number; lng: number; altitude: number }>();
const parked = { lat: 50, lng: -5, altitude: 10 };
stationary.record([parked], () => 'still', t0);
stationary.record([{ ...parked, altitude: 30 }], () => 'still', t0 + 600_000);
assert.deepEqual(stationary.at(t0), [parked], 'a later stationary report cannot rewrite an earlier one');
assert.deepEqual(stationary.at(t0 + 400_000), [], 'even a stationary aircraft has a gap between reports');
assert.equal(stationary.at(t0 + 600_000)[0].altitude, 30);
stationary.record([{ ...parked, altitude: 31 }], () => 'still', t0 + 600_000);
assert.equal(stationary.at(t0 + 600_000)[0].altitude, 31, 'a correction at the same instant replaces that receipt');
assert.equal(stationary.earliest(), t0);
assert.equal(stationary.trail('still', t0 + 600_000).length, 1, 'no duplicate vertices in trails');
// Natural events follow the map time from their own dated reports (a storm's six-hourly positions), out of order in the feed.
const storm=[
 {date:'2026-11-09T06:00:00Z',type:'Point',coordinates:[-60,15],magnitudeValue:45,magnitudeUnit:'kts'},
 {date:'2026-11-09T00:00:00Z',type:'Point',coordinates:[-58,14],magnitudeValue:35,magnitudeUnit:'kts'},
 {date:'2026-11-09T12:00:00Z',type:'Point',coordinates:[-62,16],magnitudeValue:60,magnitudeUnit:'kts'},
 {date:'not a date',type:'Point',coordinates:[0,0]},
 {date:'2026-11-09T18:00:00Z',type:'Point',coordinates:'broken'}];
const live=eventTrackAt(storm,null,centroidFromCoordinates)!;
assert.deepEqual([live.current.lng,live.current.lat,live.current.magnitude],[-62,16,{value:60,unit:'kts'}],'live: the newest readable report');
assert.deepEqual(live.track.map(point=>point.lng),[-58,-60,-62],'the track is in report order; undated and unplaceable reports are skipped');
const morning=eventTrackAt(storm,new Date('2026-11-09T09:00:00Z'),centroidFromCoordinates)!;
assert.deepEqual([morning.current.lng,morning.current.at],[-60,Date.parse('2026-11-09T06:00:00Z')],'at 09:00 the 06:00 report stands: no interpolation toward 12:00');
assert.deepEqual(morning.track.map(point=>point.lng),[-58,-60],'only the track reported by then');
assert.equal(eventTrackAt(storm,new Date('2026-11-08T23:00:00Z'),centroidFromCoordinates),null,'before its first report the event is not there');
assert.equal(eventTrackAt([{date:'2026-11-09T00:00:00Z',coordinates:[[[0,0],[2,0],[2,2],[0,2]]],type:'Polygon'}],null,centroidFromCoordinates)!.current.lat,1,'an area report stands at its centre');
assert.equal(eventTrackAt([{coordinates:[1,1]}],null,centroidFromCoordinates),null,'no dated report: the caller keeps the feed position');
assert.equal(eventTrackAt(Array.from({length:300},(_,index)=>({date:new Date(t0+index*hour).toISOString(),coordinates:[index%180,0]})),null,centroidFromCoordinates)!.track.length,120,'the drawn track is bounded');
// Weather follows the map time: the frame valid at or before it, only inside the series (one step past the last frame).
const hourly=['2026-11-09T00:00:00Z','2026-11-09T01:00:00Z','2026-11-09T02:00:00Z'].map(validAt=>({validAt}));
assert.equal(weatherFrameAt(hourly,Date.parse('2026-11-09T01:40:00Z')),1,'01:40 shows the 01:00 frame');
assert.equal(weatherFrameAt(hourly,Date.parse('2026-11-09T02:59:00Z')),2,'within one step after the last frame');
assert.equal(weatherFrameAt(hourly,Date.parse('2026-11-09T03:00:00Z')),-1,'past the series: no frame is stretched to fit');
assert.equal(weatherFrameAt(hourly,Date.parse('2026-11-08T23:59:00Z')),-1,'before the series');
assert.equal(weatherFrameAt([],t0),-1);
// Aircraft replay uses the provider's own position time when it is plausible, else the receipt time; tracks only move forward.
const timed=new TrackHistory<{lat:number;lng:number;positionAt?:number|null}>();
timed.record([{lat:9,lng:9,positionAt:t0-14*hour}],()=>'stale',t0,row=>row.positionAt);
assert.equal(timed.size,0,'a position reported 14 hours before receipt is stale: not recorded');
timed.record([{lat:1,lng:1,positionAt:t0-40_000}],()=>'p',t0,row=>row.positionAt);
assert.equal(timed.earliest(),t0-40_000,'the provider time (40 s before receipt) is the recorded time');
timed.record([{lat:2,lng:2,positionAt:t0+10*hour}],()=>'q',t0,row=>row.positionAt);
assert.equal(timed.at(t0).find(row=>row.lat===2)!==undefined,true,'a position time in the future is not trusted: receipt time is used');
timed.record([{lat:3,lng:3,positionAt:t0-50_000}],()=>'p',t0+5_000,row=>row.positionAt);
assert.deepEqual(timed.trail('p',t0+10_000).map(row=>row.lat),[1],'an older report than the track\'s last point is ignored');
timed.record([{lat:4,lng:4,positionAt:null}],()=>'p',t0+20_000,row=>row.positionAt);
assert.deepEqual(timed.trail('p',t0+30_000).map(row=>row.lat),[1,4],'no provider time: receipt time');
// Place chips (18 Dec 2026): the places with the most stories, the first with the open card, none over another or under a panel.
const story=(id:string,place:string,lat:number,lng:number,priority:'breaking'|'high'|'normal'='normal',image?:string)=>({...point(id,lat,lng,priority),locationName:place,title:`Story ${id}`,image});
const placesView={center:{lat:20,lng:10},range:12_000_000,viewportHeight:900,viewportWidth:1400};
const placed=pickNewsPlaces([story('a','Cairo',30,31),story('b','Cairo',30,31,'breaking'),story('c','Cairo',30,31,'high','https://example.test/c.jpg'),story('d','Lagos',6.5,3.4),story('e','Lagos',6.5,3.4),story('f','Auckland',-36.8,174.7)] as never,{view:placesView,hasImage:item=>Boolean(item.image)});
assert.deepEqual(placed.map(item=>[item.place,item.stories.length]),[['Cairo',3],['Lagos',2]],'most stories first; a place on the far side is not named');
assert.equal(placed[0].lead.id,'c','the story with a picture speaks for its place');
assert.equal(placed[0].stories[0].id,'b','the most important story leads the list');
assert.equal(placed[0].key,newsPlaceKey(placed[0].lead));
let imageReads=0;
const indexed=indexNewsPlaces([story('a','Cairo',30,31),story('b','Cairo',30,31,'breaking'),story('c','Cairo',30,31,'high','https://example.test/c.jpg'),story('d','Lagos',6.5,3.4),story('e','Lagos',6.5,3.4)] as never,item=>{imageReads++;return Boolean(item.image);});
const indexedReads=imageReads;
assert.deepEqual(pickIndexedNewsPlaces(indexed,{view:placesView}),placed);
pickIndexedNewsPlaces(indexed,{view:{...placesView,range:12_100_000}});
assert.equal(imageReads,indexedReads,'a camera change reuses the source index without checking photos or ranking again');
assert.equal(newsClusterCellDegrees(5_000_000),newsClusterCellDegrees(5_010_000),'small settled zoom differences reuse their cluster cells');
assert.ok(newsClusterCellDegrees(500_000)<newsClusterCellDegrees(5_000_000));
const bottomPanel=pickNewsPlaces([story('g','Cape Town',-33.9,18.4)] as never,{view:{...placesView,blocked:{left:0,right:0,bottom:400}}});
assert.deepEqual(bottomPanel,[],'no chip under the open Ask Map panel');
console.log('World Map timeline: time filters, weather frame at the map time, bounded aircraft replay, natural events at their reported position and track, spread news cards, word-boundary card text');
