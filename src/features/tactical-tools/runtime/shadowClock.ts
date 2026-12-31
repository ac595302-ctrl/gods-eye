import type {ToolResult} from '../contracts/investigate';

/** Where the sun was: elevation and bearing for a place and time (NOAA solar equations, good to about a minute), and the
 * times when a shadow in a picture fits. Worked out on this computer. */
const rad=Math.PI/180;
/** `elevation` is what is seen, with the air's bending; `geometric` is without it. */
export interface SunPosition{elevation:number;azimuth:number;geometric:number}
export function sunPosition(time:Date,lat:number,lng:number):SunPosition{
 const century=(time.getTime()/86_400_000+2440587.5-2451545)/36525;
 const meanLongitude=((280.46646+century*(36000.76983+century*.0003032))%360+360)%360,meanAnomaly=357.52911+century*(35999.05029-.0001537*century),eccentricity=.016708634-century*(.000042037+.0000001267*century);
 const centre=Math.sin(meanAnomaly*rad)*(1.914602-century*(.004817+.000014*century))+Math.sin(2*meanAnomaly*rad)*(.019993-.000101*century)+Math.sin(3*meanAnomaly*rad)*.000289;
 const node=125.04-1934.136*century,longitude=meanLongitude+centre-.00569-.00478*Math.sin(node*rad);
 const obliquity=23+(26+(21.448-century*(46.815+century*(.00059-century*.001813)))/60)/60+.00256*Math.cos(node*rad);
 const declination=Math.asin(Math.sin(obliquity*rad)*Math.sin(longitude*rad));
 const y=Math.tan(obliquity*rad/2)**2;
 const equation=4/rad*(y*Math.sin(2*meanLongitude*rad)-2*eccentricity*Math.sin(meanAnomaly*rad)+4*eccentricity*y*Math.sin(meanAnomaly*rad)*Math.cos(2*meanLongitude*rad)-.5*y*y*Math.sin(4*meanLongitude*rad)-1.25*eccentricity*eccentricity*Math.sin(2*meanAnomaly*rad));
 const minutes=time.getUTCHours()*60+time.getUTCMinutes()+time.getUTCSeconds()/60;
 const hourAngle=((minutes+equation+4*lng)%1440+1440)%1440/4-180;
 const cosZenith=Math.sin(lat*rad)*Math.sin(declination)+Math.cos(lat*rad)*Math.cos(declination)*Math.cos(hourAngle*rad),zenith=Math.acos(Math.min(1,Math.max(-1,cosZenith)))/rad;
 const geometric=90-zenith;
 let elevation=geometric;
 // Air bends light near the horizon.
 if(elevation>-.575){const tan=Math.tan(Math.max(elevation,.01)*rad);elevation+=elevation>85?0:elevation>5?(58.1/tan-.07/tan**3+.000086/tan**5)/3600:(1735+elevation*(-518.2+elevation*(103.4+elevation*(-12.79+elevation*.711))))/3600;}
 const azimuth=((Math.atan2(Math.sin(hourAngle*rad),Math.cos(hourAngle*rad)*Math.sin(lat*rad)-Math.tan(declination)*Math.cos(lat*rad))/rad+180)%360+360)%360;
 return {elevation,azimuth,geometric};
}
/** A shadow's length against the height of what casts it gives the sun's elevation. */
export const elevationFromShadow=(height:number,shadow:number)=>Math.atan2(height,shadow)/rad;
const turn=(a:number,b:number)=>Math.abs(((a-b)%360+540)%360-180);
export interface ShadowInput{lat:number;lng:number;date:string;offsetMinutes:number;height?:number;shadow?:number;bearing?:number;tolerance?:number}
export interface ShadowTime{time:string;elevation:number;azimuth:number;error:number}
export interface ShadowExtra{curve:Array<{minute:number;elevation:number;azimuth:number}>;times:ShadowTime[];wanted:{elevation?:number;azimuth?:number};sunrise?:number;sunset?:number;noon:{minute:number;elevation:number};input:ShadowInput}
const clock=(minute:number)=>`${String(Math.floor(minute/60)).padStart(2,'0')}:${String(Math.round(minute)%60).padStart(2,'0')}`;
export function readShadow(input:ShadowInput,now=new Date()):ToolResult<ShadowExtra>{
 if(!(Math.abs(input.lat)<=90)||!(Math.abs(input.lng)<=180))throw Error('Enter a latitude and longitude.');
 const midnight=Date.parse(`${input.date}T00:00:00Z`);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(input.date)||Number.isNaN(midnight))throw Error('Choose a date.');
 const at=(minute:number)=>new Date(midnight+(minute-input.offsetMinutes)*60_000);
 // Take all three readings from one solar pass. Retain only the chart samples.
 const curve:Array<SunPosition&{minute:number}>=[],up=new Uint8Array(1440);
 const measured=input.height&&input.shadow&&input.height>0&&input.shadow>=0,elevation=measured?elevationFromShadow(input.height!,input.shadow!):undefined,azimuth=input.bearing===undefined?undefined:((input.bearing+180)%360+360)%360,tolerance=input.tolerance||2;
 const error=(sun:SunPosition)=>Math.max(elevation===undefined?0:Math.abs(sun.elevation-elevation),azimuth===undefined?0:turn(sun.azimuth,azimuth)/2);
 const times:ShadowTime[]=[];
 let best:ShadowTime|null=null;
 for(let minute=0;minute<=1440;minute++){
  const sun=sunPosition(at(minute),input.lat,input.lng);
  if(minute<1440)up[minute]=Number(sun.geometric>-.833);
  if(minute%5===0)curve.push({minute,...sun});
  if(elevation===undefined&&azimuth===undefined)continue;
  const miss=error(sun);
  if(sun.elevation>0&&miss<=tolerance){
   if(!best||miss<best.error)best={time:clock(minute),elevation:sun.elevation,azimuth:sun.azimuth,error:miss};
  }else if(best){times.push(best);best=null;}
 }
 if(best)times.push(best);
 // Sunrise and sunset: the sun's upper edge meets the horizon, with the usual bending there (0.833 degrees in all).
 // Read round the clock: in a far-off UTC offset daylight crosses midnight, so sunset can come before sunrise.
 const before=(minute:number)=>up[(minute+1439)%1440];
 const rise=up.findIndex((is,minute)=>Boolean(is&&!before(minute))),set=up.findIndex((is,minute)=>Boolean(!is&&before(minute))),both=rise>=0&&set>=0;
 const noon=curve.reduce((high,item)=>item.elevation>high.elevation?item:high,curve[0]);
 const zone=`UTC${input.offsetMinutes<0?'−':'+'}${Math.abs(input.offsetMinutes)%60?clock(Math.abs(input.offsetMinutes)):Math.abs(input.offsetMinutes)/60}`;
 const answer=times.length?`The shadow fits ${times.map(item=>item.time).join(' and ')} (${zone})`:elevation===undefined&&azimuth===undefined?'Enter the shadow’s length or direction to find the time':elevation!==undefined&&elevation>noon.elevation+tolerance?`The sun never gets this high here on this date (highest ${noon.elevation.toFixed(1)}°)`:'No time on this date fits; check the place, the date or the measurement';
 return {tool:'shadow',subject:`${input.lat.toFixed(4)}, ${input.lng.toFixed(4)}`,title:`Sun at ${input.lat.toFixed(4)}, ${input.lng.toFixed(4)} on ${input.date}`,retrievedAt:now.toISOString(),summary:`${answer}.`,
  sections:[{id:'answer',title:'Times that fit',...(times.length?{table:{columns:[`Time (${zone})`,'Sun height','Sun direction','Shadow points','Off by'],rows:times.map(item=>({cells:[item.time,`${item.elevation.toFixed(1)}°`,`${Math.round(item.azimuth)}°`,`${Math.round((item.azimuth+180)%360)}°`,`${item.error.toFixed(1)}°`]}))}}:{note:`${answer}.`})},
   {id:'day',title:'Sun on this date',facts:[...(both?[{label:'Sunrise',value:`${clock(rise)} (${zone})`},{label:'Sunset',value:`${clock(set)} (${zone})`}]:[{label:'Daylight',value:up[0]?'All day':'None'}]),{label:'Highest',value:`${noon.elevation.toFixed(1)}° at ${clock(noon.minute)}`},...(elevation!==undefined?[{label:'Sun height from the shadow',value:`${elevation.toFixed(1)}°`}]:[]),...(azimuth!==undefined?[{label:'Sun direction from the shadow',value:`${Math.round(azimuth)}°`}]:[])],note:'Measure the shadow on level ground, straight away from an upright object. A wide lens or a slope changes the result.'}],
  sources:[],failed:[],entities:[],links:[],extra:{curve,times,wanted:{...(elevation===undefined?{}:{elevation}),...(azimuth===undefined?{}:{azimuth})},...(both?{sunrise:rise,sunset:set}:{}),noon:{minute:noon.minute,elevation:noon.elevation},input}};
}
