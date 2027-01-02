import type {NewsGeoPoint} from './geographic-data/newsGeoExtraction';
import {wordLines} from '../../../shared/wordLines';

/** World Map timeline and zoomed-out news cards. Pure rules, shared by the globe and tests. */
export const TIMELINE_PAST_HOURS=24,TIMELINE_FUTURE_HOURS=12;
export const TIMELINE_SPEEDS=[1,60,600,3600] as const;
/** A provider position older than this at receipt is stale, not part of a live track (see TrackHistory.record). */
export const STALE_POSITION_MS=10*60_000;
/** News and point events shown at a timeline time: reported at or before it, within the window. */
export function visibleAt<T extends {timestamp?:number|null}>(rows:readonly T[],mapTime:Date|null,windowHours=TIMELINE_PAST_HOURS):T[]{
 if(!mapTime)return rows as T[];
 const end=mapTime.getTime(),start=end-windowHours*3600_000;
 return rows.filter(row=>typeof row.timestamp==='number'&&Number.isFinite(row.timestamp)&&row.timestamp<=end&&row.timestamp>=start);
}
/** Internet outages at a past time: a country's events that had begun and not yet ended then. Live returns the rows. */
export function outagesAt<T extends {country:string;events?:ReadonlyArray<{start?:string|null;end?:string|null;cause?:string|null}>}>(rows:readonly T[],mapTime:Date|null|undefined):T[]{
 if(!mapTime)return rows as T[];
 const at=mapTime.getTime();
 return rows.flatMap(row=>{
  const events=(row.events||[]).filter(event=>{const start=Date.parse(event.start||''),end=event.end?Date.parse(event.end):Infinity;return Number.isFinite(start)&&start<=at&&end>=at;});
  return events.length?[{...row,events,causes:[...new Set(events.map(event=>event.cause).filter(Boolean))],count:events.length,ongoing:events.length,title:`${events.length} internet outage${events.length===1?'':'s'} in ${row.country} then`}]:[];
 });
}
export function clampTimelineTime(value:number,now=Date.now()){return Math.min(now+TIMELINE_FUTURE_HOURS*3600_000,Math.max(now-TIMELINE_PAST_HOURS*3600_000,value));}

const RANK={breaking:3,high:2,normal:1} as const;
const distanceKm=(a:{lat:number;lng:number},b:{lat:number;lng:number})=>{const r=Math.PI/180,dLat=(b.lat-a.lat)*r,dLng=(b.lng-a.lng)*r;const h=Math.sin(dLat/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(dLng/2)**2;return 12742*Math.asin(Math.min(1,Math.sqrt(h)));};
/** Where a point falls on screen for a globe camera, in pixels from the globe centre (x right, y down),
 * or null when it is on the far side or too near the edge to carry a card. A perspective projection for a camera
 * looking straight down at the centre from `range` above the surface, with the map's vertical field of view (35°
 * unless the map sets another). The earlier orthographic estimate with a narrower view placed points up to about a
 * third too close to the centre (native check on nov25i, 25 Nov 2026: a card reached the Live Geo Feed's edge). */
/** viewportWidth and blocked: the map's width and the screen strips covered by panels (CSS px from the left and right
 * edges), so a card is never placed under the Live Geo Feed or another side panel. fov: vertical field of view. */
export type GlobeView={center:{lat:number;lng:number};range:number;viewportHeight:number;viewportWidth?:number;blocked?:{left:number;right:number;bottom?:number};fov?:number};
export const NEWS_CARD_SIZE={width:196,height:66};
/** Cards keep a visible gap from each other and from the panels and edges (they touched on the native map, 25 Nov). */
const CARD_GAP=24,CARD_MARGIN=24;
export function globeScreenPoint(point:{lat:number;lng:number},view:GlobeView){
 const r=Math.PI/180,lat=point.lat*r,c=view.center.lat*r,dLng=(point.lng-view.center.lng)*r;
 const facing=Math.sin(c)*Math.sin(lat)+Math.cos(c)*Math.cos(lat)*Math.cos(dLng);
 const earth=6_371_000,distance=earth+Math.max(1,view.range);
 // Near the horizon a card is foreshortened and half hidden: only points well inside the visible cap carry one.
 if(facing<Math.max(.3,earth/distance+.05))return null;
 const focal=Math.max(200,view.viewportHeight)/2/Math.tan((view.fov??35)*r/2),depth=distance-earth*facing;
 const east=earth*Math.cos(lat)*Math.sin(dLng),north=earth*(Math.cos(c)*Math.sin(lat)-Math.sin(c)*Math.cos(lat)*Math.cos(dLng));
 return {x:focal*east/depth,y:-focal*north/depth};
}
/** The most important located stories for the zoomed-out globe: ranked by priority, independent
 * sources, then recency; at most two per region. With a camera view, a story gets a card only when it
 * faces the camera and its card would not cover a card already chosen; without one, cards are kept
 * apart by distance. Approximate placements are allowed (the card says so). */
export function pickNewsCards(points:readonly NewsGeoPoint[],options:{max?:number;minDistanceKm?:number;perRegion?:number;view?:GlobeView}={}){
 const max=options.max??8,minDistance=options.minDistanceKm??1800,perRegion=options.perRegion??2,view=options.view;
 const score=(point:NewsGeoPoint)=>[RANK[point.priority]||1,Math.min(5,point.sourceCount||point.clusterCount||1),point.timestamp||0] as const;
 const ranked=[...points].filter(point=>point.title&&Number.isFinite(point.lat)&&Number.isFinite(point.lng)).sort((a,b)=>{const x=score(a),y=score(b);return y[0]-x[0]||y[1]-x[1]||y[2]-x[2]||a.id.localeCompare(b.id);});
 const chosen:NewsGeoPoint[]=[],placed:Array<{x:number;y:number}>=[],regions=new Map<string,number>();
 for(const point of ranked){
  if(chosen.length>=max)break;
  if((regions.get(point.region)||0)>=perRegion)continue;
  if(view){
   const at=globeScreenPoint(point,view);if(!at)continue;
   // The whole card (anchored at its bottom centre) must lie in the free part of the map, clear of side panels.
   if(view.viewportWidth){const half=view.viewportWidth/2,blocked=view.blocked||{left:0,right:0};
    if(at.x-NEWS_CARD_SIZE.width/2<-half+blocked.left+CARD_MARGIN||at.x+NEWS_CARD_SIZE.width/2>half-blocked.right-CARD_MARGIN)continue;
    if(at.y-NEWS_CARD_SIZE.height<-view.viewportHeight/2+CARD_MARGIN)continue;}
   // A card is anchored at its bottom centre; two cards clash when their boxes (plus a gap) overlap.
   if(placed.some(other=>Math.abs(other.x-at.x)<NEWS_CARD_SIZE.width+CARD_GAP&&Math.abs(other.y-at.y)<NEWS_CARD_SIZE.height+CARD_GAP))continue;
   placed.push(at);
  }else if(chosen.some(other=>distanceKm(other,point)<minDistance))continue;
  chosen.push(point);regions.set(point.region,(regions.get(point.region)||0)+1);
 }
 return chosen;
}
/** One place on the zoomed-out globe: its stories, and the one that speaks for it. */
export type NewsPlace={key:string;place:string;lead:NewsGeoPoint;stories:NewsGeoPoint[]};
/** The open card (the first place) and a place chip, in CSS px. Both stand on a short stem above their place. */
export const PLACE_CARD_SIZE={width:300,height:112},PLACE_CHIP_SIZE={width:158,height:46},PLACE_STEM=12;
/** A located record without a place name has no shared place: its key is its own spot. */
export const newsPlaceKey=(point:NewsGeoPoint)=>`${(point.locationName||'').trim().toLowerCase()}:${Math.round(point.lat)}:${Math.round(point.lng)}`;
const PLACE_GAP=14;
type NewsPlaceView={max?:number;compact?:boolean;view:GlobeView&{top?:number}};
/** Group and rank a source revision once, independent of camera motion. Every
 * original member retains its recorded coordinate and publication identity. */
export function indexNewsPlaces(points:readonly NewsGeoPoint[],hasImage?:(point:NewsGeoPoint)=>boolean):NewsPlace[]{
 const groups=new Map<string,NewsGeoPoint[]>();
 for(const point of points){
  if(!point.title||!point.locationName||!Number.isFinite(point.lat)||!Number.isFinite(point.lng))continue;
  const key=newsPlaceKey(point),group=groups.get(key);if(group)group.push(point);else groups.set(key,[point]);
 }
 const rank=(point:NewsGeoPoint)=>RANK[point.priority]||1;
 return [...groups].map(([key,stories])=>{
  const sorted=[...stories].sort((a,b)=>rank(b)-rank(a)||(b.sourceCount||1)-(a.sourceCount||1)||(b.timestamp||0)-(a.timestamp||0)||a.id.localeCompare(b.id));
  return {key,place:sorted[0].locationName,lead:hasImage?sorted.find(hasImage)||sorted[0]:sorted[0],stories:sorted};
 }).sort((a,b)=>b.stories.length-a.stories.length||rank(b.stories[0])-rank(a.stories[0])||(b.stories[0].timestamp||0)-(a.stories[0].timestamp||0)||a.key.localeCompare(b.key));
}

/** The places with the most located stories that face the camera. A place
 * whose chip would cover another or sit under a panel waits for a nearer view. */
export function pickIndexedNewsPlaces(places:readonly NewsPlace[],options:NewsPlaceView):NewsPlace[]{
 const max=options.max??6,view=options.view;
 const chosen:NewsPlace[]=[],boxes:Array<{left:number;right:number;top:number;bottom:number}>=[],half=view.viewportWidth?view.viewportWidth/2:0,blocked=view.blocked||{left:0,right:0};
 for(const place of places){
  if(chosen.length>=max)break;
  const at=globeScreenPoint(place.lead,view);if(!at)continue;
  const size=options.compact?{width:188,height:58}:chosen.length?PLACE_CHIP_SIZE:PLACE_CARD_SIZE,box={left:at.x-size.width/2,right:at.x+size.width/2,top:at.y-PLACE_STEM-size.height,bottom:at.y+4};
  if(half&&(box.left<-half+blocked.left+CARD_GAP||box.right>half-blocked.right-CARD_GAP))continue;
  if(box.top<-view.viewportHeight/2+(view.top||0)+CARD_MARGIN/2||box.bottom>view.viewportHeight/2-(view.blocked?.bottom||0)-CARD_MARGIN/2)continue;
  if(boxes.some(other=>box.left<other.right+PLACE_GAP&&box.right>other.left-PLACE_GAP&&box.top<other.bottom+PLACE_GAP&&box.bottom>other.top-PLACE_GAP))continue;
  boxes.push(box);chosen.push(place);
 }
 return chosen;
}
export function pickNewsPlaces(points:readonly NewsGeoPoint[],options:NewsPlaceView&{hasImage?(point:NewsGeoPoint):boolean}):NewsPlace[]{
 return pickIndexedNewsPlaces(indexNewsPlaces(points,options.hasImage),options);
}

/** Stable zoom bands avoid regrouping every marker for tiny camera range changes. */
export function newsClusterCellDegrees(range:number){
 const raw=Math.min(2.25,Math.max(.05,range/5_500_000));
 return raw===2.25?raw:.05*1.35**Math.floor(Math.log(raw/.05)/Math.log(1.35));
}
/** Wrap a headline into at most `lines` lines of about `width` characters, cutting at a word. */
/** Whole-word card lines; nothing is cut and no ellipsis is added (owner, 4 Dec 2026). */
export function cardLines(text:string,width=30){
 return wordLines(text.replace(/\s+/g,' ').trim(),width);
}

/** One reported position of a natural event (NASA EONET geometry), with its report time and magnitude. */
export type ReportedPosition={lat:number;lng:number;at:number;area?:boolean;magnitude?:{value:number;unit?:string}};
type DatedGeometry={date?:string;type?:string;coordinates?:unknown;magnitudeValue?:number;magnitudeUnit?:string};
/** Index the dated geometry once for a loaded provider revision. A point is an observation;
 * area geometries have a representative location but are not a moving point's track. */
export function eventReports(geometry:readonly DatedGeometry[],centroid:(coordinates:unknown)=>{lat:number;lng:number}|null):ReportedPosition[]{
 const reports:ReportedPosition[]=[];
 for(const entry of geometry){
  const at=Date.parse(entry?.date||'');if(!Number.isFinite(at))continue;
  const point=centroid(entry.coordinates);if(!point||!Number.isFinite(point.lat)||!Number.isFinite(point.lng)||Math.abs(point.lat)>90||Math.abs(point.lng)>180)continue;
  const value=entry.magnitudeValue;
  const area=entry.type?entry.type!=='Point':Array.isArray(entry.coordinates)&&Array.isArray(entry.coordinates[0]);
  reports.push({lat:point.lat,lng:point.lng,at,...(area?{area:true}:{}),...(typeof value==='number'&&Number.isFinite(value)?{magnitude:{value,...(entry.magnitudeUnit?{unit:String(entry.magnitudeUnit)}:{})}}:{})});
 }
 return reports.sort((a,b)=>a.at-b.at);
}
export function eventReportIndex(reports:readonly ReportedPosition[],until:number):number{
 let low=0,high=reports.length;
 while(low<high){const middle=(low+high)>>>1;if(reports[middle].at<=until)low=middle+1;else high=middle;}
 return low-1;
}
/** The last observation at or before the map time, never extrapolated. */
export function eventTrackAt(geometry:readonly DatedGeometry[],mapTime:Date|null,centroid:(coordinates:unknown)=>{lat:number;lng:number}|null,maxTrack=120):{current:ReportedPosition;track:ReportedPosition[]}|null{
 const reports=eventReports(geometry,centroid),index=eventReportIndex(reports,mapTime?mapTime.getTime():Infinity);
 return index<0?null:{current:reports[index],track:reports.slice(Math.max(0,index+1-maxTrack),index+1)};
}

/** The weather frame for a map time: the newest frame valid at or before it, while the time is inside the series (up to
 * one frame step past the last frame). -1 when the series does not cover the time: no frame is stretched to fit. */
export function weatherFrameAt(frames:ReadonlyArray<{validAt:string}>,time:number):number{
 const at=frames.map(frame=>Date.parse(frame.validAt));
 if(!at.length||!at.every(Number.isFinite)||!Number.isFinite(time)||time<at[0])return -1;
 const gaps=at.slice(1).map((value,index)=>value-at[index]).filter(gap=>gap>0).sort((a,b)=>a-b),step=gaps.length?gaps[Math.floor(gaps.length/2)]:3600_000;
 if(time>=at[at.length-1]+step)return -1;
 let found=-1;for(let index=0;index<at.length;index++){if(at[index]<=time)found=index;else break;}
 return found;
}

/** Positions recorded during this session, per moving object, for timeline playback and trails. */
export class TrackHistory<T extends {lat:number;lng:number}>{
 private readonly tracks=new Map<string,Array<{at:number;row:T}>>();
 private sampleKey = '';
 /** A regional fallback and a global sample have different footprints. Keeping
  * them in the same pool can starve the new region behind 600 old tracks. */
 beginSample(key:string){
  if(key===this.sampleKey)return;
  this.tracks.clear();
  this.sampleKey=key;
 }
 matchesSample(key:string){return key===this.sampleKey;}
 constructor(private readonly maxObjects=600,private readonly maxPoints=240,private readonly maxAgeMs=TIMELINE_PAST_HOURS*3600_000){}
 /** `timeOf` gives the provider's own position time when it has one; otherwise the receipt time `at` is used. A position
  * reported more than STALE_POSITION_MS before its receipt is a stale report (an aircraft whose position stopped
  * updating), not a point on a live track, and is left out (native check, 25 Nov 2026: one stale OpenSky position made
  * the timeline say replay reached back 14 hours before the session began). A time in the future is not trusted (receipt
  * time). A report older than the track's last point is ignored, so a track only moves forward in time. */
 record(rows:readonly T[],key:(row:T)=>string,at=Date.now(),timeOf?:(row:T)=>number|null|undefined){
  // Expired tracks release their slots before the first new observation.
  for(const [id,track] of this.tracks){while(track.length&&at-track[0].at>this.maxAgeMs)track.shift();if(!track.length)this.tracks.delete(id);}
  for(const row of rows){const id=key(row);if(!id)continue;let track=this.tracks.get(id);
   const reported=timeOf?.(row),known=typeof reported==='number'&&Number.isFinite(reported);
   if(known&&reported<at-STALE_POSITION_MS)continue;
   const when=known&&reported<=at+60_000?reported:at;
   if(!track){if(this.tracks.size>=this.maxObjects)continue;track=[];this.tracks.set(id,track);}
   const last=track.at(-1);if(last&&when<last.at)continue;
   // A stationary aircraft still has distinct dated observations. Only replace the same instant,
   // never move an earlier report forward to a later receipt.
   if(last&&last.at===when){last.row=row;continue;}
   track.push({at:when,row});if(track.length>this.maxPoints)track.splice(0,track.length-this.maxPoints);}
 }
 /** The recorded row nearest before a time (within maxGapMs), or nothing: never interpolated or guessed. */
 at(time:number,maxGapMs=5*60_000):T[]{const rows:T[]=[];for(const track of this.tracks.values()){let found:{at:number;row:T}|undefined;for(const item of track){if(item.at<=time)found=item;else break;}if(found&&time-found.at<=maxGapMs)rows.push(found.row);}return rows;}
 trail(id:string,until:number,spanMs=15*60_000){
  const trail:T[]=[];
  for(const {at,row} of this.tracks.get(id)||[]){
   if(at>until||at<until-spanMs)continue;
   const last=trail.at(-1);
   if(!last||last.lat!==row.lat||last.lng!==row.lng)trail.push(row);
  }
  return trail;
 }
 earliest(){let value=Infinity;for(const track of this.tracks.values())if(track[0])value=Math.min(value,track[0].at);return Number.isFinite(value)?value:null;}
 get size(){return this.tracks.size;}
}
