import {memo,useMemo,useState} from 'react';
import {Search} from 'lucide-react';
import DateField from '../../../../components/ui/DateField';
import {localDay} from '../../../../shared/localDay';
import {clockOffset,nearestClock,placeClocks,utcName} from '../../runtime/placeClock';
import {readShadow} from '../../runtime/shadowClock';
import {readCoordinates} from './detectLookup';
import {addLocal,setDraft,useInvestigations} from './session';

interface Form{date:string;zone:string;height:string;shadow:string;bearing:string}
/** What was typed, for as long as the app is open: leaving the tool to read a place off the map loses nothing. */
let kept:Form|undefined;
const EXAMPLE={place:'48.8583, 2.2945',form:{date:'2026-06-21',zone:'',height:'1.8',shadow:'1.8',bearing:''}};
const Clocks=memo(function Clocks(){
 const groups=useMemo(()=>{const map=new Map<string,ReturnType<typeof placeClocks>>();for(const item of placeClocks())map.set(item.region,[...(map.get(item.region)||[]),item]);return [...map];},[]);
 return <>{groups.map(([region,items])=><optgroup key={region} label={region}>{items.map(item=><option key={item.zone} value={item.zone}>{item.city}</option>)}</optgroup>)}</>;
});
export default function ShadowForm({onError,answered}:{onError(message:string):void;answered:boolean}){
 const draft=useInvestigations(state=>state.drafts.shadow),last=useInvestigations(state=>state.runs.find(run=>run.id===state.open.shadow)),place=draft??last?.subject??'';
 const [form,setForm]=useState<Form>(()=>kept||{date:localDay(),zone:'',height:'',shadow:'',bearing:''}),set=(change:Partial<Form>)=>{kept={...form,...change};setForm(kept);};
 const at=useMemo(()=>readCoordinates(place),[place]);
 const nearest=useMemo(()=>at?nearestClock(at.lat,at.lng):null,[at]),own=Intl.DateTimeFormat().resolvedOptions().timeZone,zone=form.zone||nearest?.zone||own,offset=clockOffset(zone,form.date);
 const number=(value:string)=>value.trim()===''?undefined:Number(value.replace(',','.'));
 const run=(event:React.FormEvent)=>{
  event.preventDefault();onError('');
  if(!at)return onError('Enter the place as latitude and longitude, for example 48.8583, 2.2945. World Map and Lens show both.');
  if([form.height,form.shadow,form.bearing].some(value=>Number.isNaN(number(value)??0)))return onError('Use numbers only for the height, the length and the direction.');
  if(offset===null)return onError('Choose a date.');
  try{addLocal(readShadow({...at,date:form.date,offsetMinutes:offset,height:number(form.height),shadow:number(form.shadow),bearing:number(form.bearing)}));}
  catch(error){onError(error instanceof Error?error.message:'Check the numbers and try again.');}
 };
 const field=(key:'height'|'shadow'|'bearing',label:string,placeholder:string)=><label>{label}<input inputMode="decimal" value={form[key]} onChange={event=>set({[key]:event.target.value})} placeholder={placeholder}/></label>;
 return <form className="inv-form" onSubmit={run}>
  <label className="inv-wide">Place<input value={place} onChange={event=>setDraft('shadow',event.target.value)} placeholder="e.g. 48.8583, 2.2945, or a map link" spellCheck={false}/></label>
  <label className="inv-row">Date<DateField aria-label="Date" value={form.date} onValueChange={date=>set({date})}/></label>
  <label className="inv-row">Local clock<select aria-label="Local clock" value={form.zone} onChange={event=>set({zone:event.target.value})}><option value="">{`${nearest?`Nearest: ${nearest.city}`:'Your own'}${!form.zone&&offset!==null?` (${utcName(offset)})`:''}`}</option><Clocks/></select></label>
  {field('height','Height of the object','e.g. 1.8')}
  {field('shadow','Length of its shadow','e.g. 2.4')}
  {field('bearing','Shadow points to (°)','0 north, 90 east')}
  <button type="submit" className={answered&&draft===undefined?'ge-btn':'ge-btn ge-btn-primary'} disabled={!place.trim()}><Search/>Find the time</button>
  {!answered&&<p className="inv-note">Use the same unit for both lengths. Leave the direction empty if you do not know it. {!place&&<button type="button" className="inv-example" onClick={()=>{setDraft('shadow',EXAMPLE.place);set(EXAMPLE.form);}}>Try an example</button>}</p>}
 </form>;
}
