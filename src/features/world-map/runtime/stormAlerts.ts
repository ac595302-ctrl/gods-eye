export const NWS_STORM_ALERT_PATH='/api/world-map/weather-alerts';
export const NWS_STORM_ALERT_REFRESH_MS=5*60_000;
export const NWS_STORM_ALERT_MAX_AGE_MS=10*60_000;
export const NWS_STORM_ALERT_COVERAGE='US National Weather Service (including US territories). This feed is limited to selected storm-related watch and warning products. Listings without publisher polygons have no map location.';
export const stormAlertColor=(kind:'watch'|'warning')=>kind==='warning'?'#ff7169':'#ffcc75';

type Coordinate={lat:number;lng:number;altitude:number};
type AlertGeometry=Coordinate[][];
type Feature=Record<string,unknown>;
type Freshness='fresh'|'cached'|'stale';
export type StormAlert={
  id:string;url?:string;title:string;kind:'watch'|'warning';area:string;
  sender:string;sent:string;effective:string;expires:string;ends?:string;onset?:string;
  severity?:string;certainty?:string;urgency?:string;headline?:string;description?:string;instruction?:string;
  validFrom:number;validUntil:number;paths:AlertGeometry;location?:Coordinate;geometryNote:string;
  feature:Feature;
};
export type StormAlertSnapshot={
  rows:StormAlert[];endpoint:string;fetchedAt:number;freshness:Freshness;notice?:string;partial:boolean;
};

export function activeStormAlerts(snapshot:StormAlertSnapshot|null,now:number):StormAlert[]{
  if(!snapshot||snapshot.fetchedAt>now+60_000||now-snapshot.fetchedAt>=NWS_STORM_ALERT_MAX_AGE_MS)return [];
  return snapshot.rows.filter(alert=>alert.validFrom<=now&&now<alert.validUntil);
}
/** Only schedule an update when an alert actually changes active state. */
export function nextStormAlertChange(snapshot:StormAlertSnapshot,now:number):number|null{
  const staleAt=snapshot.fetchedAt+NWS_STORM_ALERT_MAX_AGE_MS;
  if(now>=staleAt)return null;
  let next=staleAt;
  for(const row of snapshot.rows)for(const time of [row.validFrom,row.validUntil])if(time>now&&time<next)next=time;
  return next;
}
/** A bounded number of source outlines. Warnings take precedence if a large
 * weather event brings the feed beyond the visual budget. All other notices
 * remain listed with their source links and retained originals. */
export function mappedStormAlerts(rows:readonly StormAlert[]):StormAlert[]{
  const eligible=rows.filter(row=>row.paths.length&&row.location).sort((a,b)=>Number(b.kind==='warning')-Number(a.kind==='warning')||Date.parse(b.sent)-Date.parse(a.sent));
  const result:StormAlert[]=[];
  let paths=0,vertices=0;
  for(const row of eligible){
    const size=row.paths.reduce((total,path)=>total+path.length,0);
    if(paths+row.paths.length>120||vertices+size>12_000||result.length>=80)continue;
    result.push(row);
    paths+=row.paths.length;vertices+=size;
  }
  return result;
}

export function stormAlertMarkerInfo(alert:StormAlert,fetchedAt:number){
  return {name:alert.title,lat:alert.location?.lat,lng:alert.location?.lng,url:alert.url,
    summary:[alert.headline||alert.area,`Issued ${new Date(alert.sent).toUTCString()}`,
      `Expires ${new Date(alert.validUntil).toUTCString()}`,alert.geometryNote,
      `${alert.sender} · snapshot ${new Date(fetchedAt).toUTCString()}`,
      alert.instruction||alert.description].filter(Boolean).join(' · '),
    spots:['US NWS',alert.kind==='watch'?'Watch':'Warning',alert.severity||'Severity unavailable']};
}
