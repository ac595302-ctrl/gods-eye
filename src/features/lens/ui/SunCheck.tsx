import {useMemo,useState} from 'react';
import {Bookmark,Sun} from 'lucide-react';
import DateField from '../../../components/ui/DateField';
import {clockOffset,nearestClock,utcName} from '../../tactical-tools/runtime/placeClock';
import {readShadow,sunPosition} from '../../tactical-tools/runtime/shadowClock';
import ShadowVisual from '../../tactical-tools/ui/investigate/ShadowVisual';
import type {LensPlace} from '../contracts/lens';
import {setLens,useLens} from './lensSession';

const WINDS=['north','north-east','east','south-east','south','south-west','west','north-west'],wind=(angle:number)=>WINDS[Math.round(((angle%360+360)%360)/45)%8];
/** A 24-hour time as it is typed: 9:05, 0905 and 17.42 all read. Empty when it is not a time. */
export function clockTime(value:string){const read=/^\s*(\d{1,2})[:.h ]?([0-5]\d)\s*$/.exec(value);return read&&Number(read[1])<24?`${read[1].padStart(2,'0')}:${read[2]}`:'';}
/** From above: where the sun stands, and which way and how long a shadow falls (a shadow longer than the thing's own
 * height goes to the rim). */
function Compass({azimuth,elevation}:{azimuth:number;elevation:number}){
 const point=(angle:number,length:number)=>{const turn=(angle-90)*Math.PI/180;return [80+Math.cos(turn)*length,80+Math.sin(turn)*length];},[sx,sy]=point(azimuth,62),[tx,ty]=point(azimuth+180,Math.min(56,Math.max(10,28/Math.tan(elevation*Math.PI/180))));
 return <svg className="lens-compass" viewBox="-14 -14 188 188" role="img" aria-label={`Sun in the ${wind(azimuth)}, shadows to the ${wind(azimuth+180)}`}>
  <circle cx="80" cy="80" r="62"/>{['N','E','S','W'].map((name,index)=>{const [x,y]=point(index*90,82);return <text key={name} x={x} y={y+4} textAnchor="middle">{name}</text>;})}
  <line className="lens-compass-ray" x1={sx} y1={sy} x2="80" y2="80"/><line className="lens-compass-shadow" x1="80" y1="80" x2={tx} y2={ty}/><circle className="lens-compass-thing" cx="80" cy="80" r="5"/><circle className="lens-compass-sun" cx={sx} cy={sy} r="9"/></svg>;
}
/** The sun at a place, on this computer: what the shadows in the picture should look like at the time that the file
 * gives, and the times at which a measured shadow fits (Tactical Tools' shadow clock). */
export default function SunCheck({place}:{place:LensPlace}){
 const picture=useLens(state=>state.picture)!,kept=useLens(state=>state.sun),taken=/^(\d{4})[:-](\d\d)[:-](\d\d)[T ](\d\d:\d\d)/.exec(picture.metadata.taken||'');
 const [form,setForm]=useState(()=>({date:kept?.date||(taken?`${taken[1]}-${taken[2]}-${taken[3]}`:''),time:kept?.time||taken?.[4]||'',height:kept?.height?.toString()||'',shadow:kept?.shadow?.toString()||'',bearing:kept?.bearing?.toString()||''})),set=(change:Partial<typeof form>)=>setForm(value=>({...value,...change}));
 const clock=useMemo(()=>nearestClock(place.lat,place.lng),[place.lat,place.lng]),offset=form.date?clockOffset(clock.zone,form.date):null;
 const number=(value:string)=>{const read=Number(value.replace(',','.'));return value.trim()&&Number.isFinite(read)?read:undefined;},height=number(form.height),shadow=number(form.shadow),bearing=number(form.bearing),measured=height!==undefined&&shadow!==undefined||bearing!==undefined;
 const result=useMemo(()=>{if(offset===null||!measured)return null;try{return readShadow({lat:place.lat,lng:place.lng,date:form.date,offsetMinutes:offset,height,shadow,bearing});}catch{return null;}},[place.lat,place.lng,form.date,offset,height,shadow,bearing,measured]);
 const time=clockTime(form.time),at=form.date&&time&&offset!==null?sunPosition(new Date(Date.parse(`${form.date}T${time}:00Z`)-offset*60_000),place.lat,place.lng):null;
 const long=at&&at.elevation>0?1/Math.tan(at.elevation*Math.PI/180):0;
 const said=at?at.elevation<=0?`At ${time} the sun was down in ${place.name.split(',')[0]}. A picture in daylight does not fit that time.`:`At ${time} the sun stood ${Math.round(at.elevation)}° high in the ${wind(at.azimuth)}. Shadows point to the ${wind(at.azimuth+180)} and are ${long<.15?'very short':`${long>=10?'more than 10':long.toFixed(1)} times as long as things are high`}.`:'';
 const answer=[result?.summary.replace(/\.+$/,'.'),said].filter(Boolean).join(' '),same=kept&&kept.answer===answer&&kept.lat===place.lat&&kept.lng===place.lng;
 const field=(key:'height'|'shadow'|'bearing',label:string,hint:string)=><label>{label}<input inputMode="decimal" value={form[key]} onChange={event=>set({[key]:event.target.value})} placeholder={hint}/></label>;
 return <section className="lens-sun"><h3><Sun size={15} aria-hidden="true"/>Do the shadows fit?</h3>
  {at&&<div className="lens-sun-now">{at.elevation>0&&<Compass azimuth={at.azimuth} elevation={at.elevation}/>}<p>{said}{taken&&time===taken[4]?' That is the time in the file; compare it with the picture.':''}</p></div>}
  <div className="lens-sun-form"><label>Date<DateField aria-label="Date of the picture" value={form.date} onValueChange={date=>set({date})}/></label><label>Time there<input inputMode="numeric" maxLength={5} value={form.time} onChange={event=>set({time:event.target.value})} onBlur={()=>set({time:clockTime(form.time)})} placeholder="17:42"/></label>
   {field('height','Height of a thing','e.g. 1.8')}{field('shadow','Length of its shadow','e.g. 2.4')}{field('bearing','Shadow points to (°)','0 north, 90 east')}</div>
  {result?<><p className="lens-sun-answer" role="status">{result.summary}</p><ShadowVisual extra={result.extra}/></>:<p className="lens-note">{!form.date?'Give a date to see the sun at this place. ':''}Measure one thing and its shadow, in any unit, and the day shows the times that fit.{offset!==null?` Clock of ${clock.city} (${utcName(offset)}).`:''}</p>}
  {answer&&<div className="lens-actions"><button type="button" className="ge-btn ge-btn-small" disabled={Boolean(same)} onClick={()=>setLens({sun:{place:place.name,lat:place.lat,lng:place.lng,date:form.date,offsetMinutes:offset||0,answer:answer.slice(0,900),...(time?{time}:{}),...(height===undefined?{}:{height}),...(shadow===undefined?{}:{shadow}),...(bearing===undefined?{}:{bearing})}})}><Bookmark/>{same?'Kept with the finding':'Keep this check'}</button></div>}
 </section>;
}
