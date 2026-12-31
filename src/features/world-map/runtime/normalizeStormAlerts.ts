import type { StormAlert, StormAlertSnapshot } from './stormAlerts';

/** The US National Weather Service CAP alert index. Its event type, times, area
 * descriptions and optional geometry are authoritative for this feed; no point,
 * storm-cell track or operating-zone boundary is fabricated for a missing polygon.
 * https://www.weather.gov/documentation/services-web-alerts */
const STORM_HAZARDS=['Tornado','Severe Thunderstorm','Hurricane','Tropical Storm','Typhoon','Storm Surge','Extreme Wind','High Wind','Flash Flood','Flood','Winter Storm','Ice Storm','Blizzard','Snow Squall'];
const NWS_ALERT_TYPES: ReadonlySet<string> = new Set(STORM_HAZARDS.flatMap(hazard=>[`${hazard} Watch`,`${hazard} Warning`]));
const events=encodeURIComponent([...NWS_ALERT_TYPES].join(','));
export const NWS_STORM_ALERT_URL=`https://api.weather.gov/alerts/active?status=actual&message_type=alert,update&event=${events}`;

type Feature = StormAlert['feature'];
type AlertGeometry = StormAlert['paths'];
type Coordinate = AlertGeometry[number][number];
type Freshness = StormAlertSnapshot['freshness'];

const asRecord=(value:unknown):Feature|null=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Feature:null;
const asText=(value:unknown)=>typeof value==='string'&&value.trim()?value.trim():undefined;
const asTime=(value:unknown)=>{const time=asText(value);return time&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(time)?Date.parse(time):NaN;};
const nwsLink=(value:unknown)=>typeof value==='string'&&/^https:\/\/api\.weather\.gov\/alerts\/[^\s]+$/.test(value)?value:undefined;

/** Limit UI vertices, preserving the complete source geometry in the receipt.
 * A map label sits on the published outer boundary. Each path preserves the
 * coordinates (including holes). No invented junction across 180°. */
function alertGeometry(value:unknown):{paths:AlertGeometry;location?:Coordinate;geometryNote:string}{
  const geometry=asRecord(value),paths:AlertGeometry=[];
  if(!geometry)return {paths,geometryNote:'NWS supplied area names or zones without a polygon'};
  const polygons=geometry.type==='Polygon'?[geometry.coordinates]:geometry.type==='MultiPolygon'?geometry.coordinates:null;
  if(!Array.isArray(polygons)||!polygons.length)return {paths,geometryNote:'Unsupported NWS geometry'};
  let location:Coordinate|undefined,vertices=0;
  for(const polygon of polygons){
    if(!Array.isArray(polygon)||!polygon.length)return {paths:[],geometryNote:'Invalid NWS area geometry'};
    for(const ring of polygon){
      if(!Array.isArray(ring)||ring.length<4||vertices+ring.length>2400)return {paths:[],geometryNote:'NWS geometry unavailable for display within the drawing limit'};
      vertices+=ring.length;
      if(!Array.isArray(ring[0])||!Array.isArray(ring[ring.length-1])||ring[0][0]!==ring[ring.length-1][0]||ring[0][1]!==ring[ring.length-1][1])
        return {paths:[],geometryNote:'Unclosed NWS area ring'};
      let run:Coordinate[]=[];
      for(const value of ring){
        if(!Array.isArray(value)||typeof value[0]!=='number'||typeof value[1]!=='number'||!Number.isFinite(value[0])||!Number.isFinite(value[1])||Math.abs(value[0])>180||Math.abs(value[1])>90)
          return {paths:[],geometryNote:'Invalid NWS source coordinates'};
        const point={lng:value[0],lat:value[1],altitude:18};
        if(run.length&&Math.abs(point.lng-run[run.length-1].lng)>180){if(run.length>1)paths.push(run);run=[];}
        run.push(point);
        location??=point;
      }
      if(run.length>1)paths.push(run);
    }
  }
  return {paths,location:paths.length?location:undefined,geometryNote:paths.length?'Published NWS area outline; label placed on its boundary':'No drawable NWS outline'};
}

export function normalizeStormAlerts(value:unknown,fetchedAt:number,freshness:Freshness,notice?:string):StormAlertSnapshot{
  const payload=asRecord(value);
  if(!payload||payload.type!=='FeatureCollection'||!Array.isArray(payload.features)||payload.features.length>2000)
    throw Error('NWS alert index is missing or exceeded the response limit.');
  if(!Number.isFinite(fetchedAt))throw Error('NWS receipt has no readable provider acquisition time.');
  const rows:StormAlert[]=[],seen=new Set<string>();
  let partial=Boolean(payload.pagination);
  for(const item of payload.features){
    const feature=asRecord(item),props=asRecord(feature?.properties);
    if(!feature||!props){partial=true;continue;}
    const title=asText(props.event);
    if(!title||!NWS_ALERT_TYPES.has(title)||props.status!=='Actual'||!['Alert','Update'].includes(String(props.messageType)))continue;
    const id=asText(props.id)||asText(feature.id);
    const sent=asText(props.sent),effective=asText(props.effective),expires=asText(props.expires),ends=asText(props.ends);
    const validFrom=asTime(effective),validUntil=Math.min(asTime(expires),ends?asTime(ends):Infinity);
    if(!id||!sent||!effective||!expires||!Number.isFinite(asTime(sent))||!Number.isFinite(validFrom)||!Number.isFinite(validUntil)||validUntil<=validFrom){partial=true;continue;}
    if(seen.has(id)){partial=true;continue;}
    seen.add(id);
    rows.push({id,url:nwsLink(feature.id)||nwsLink(props['@id'])||(id.startsWith('urn:oid:')?'https://api.weather.gov/alerts/'+encodeURIComponent(id):undefined),title,kind:title.endsWith(' Warning')?'warning':'watch',
      area:asText(props.areaDesc)||'Area unavailable',sender:asText(props.senderName)||'US National Weather Service',
      sent,effective,expires,ends,onset:asText(props.onset),severity:asText(props.severity),certainty:asText(props.certainty),urgency:asText(props.urgency),
      headline:asText(props.headline),description:asText(props.description),instruction:asText(props.instruction),validFrom,validUntil,
      ...alertGeometry(feature.geometry),feature});
  }
  return {rows,fetchedAt,freshness,notice,partial,endpoint:NWS_STORM_ALERT_URL};
}
