import type {FindingGraphic} from '../../../tactical-tools/contracts/mapFinding';

const clock=(n:number)=>[Math.floor(n/60),n%60].map(part=>String(part).padStart(2,'0')).join(':');
/** In the regular, removable map card. No second drawing surface or feed. */
export function FindingGraphicView({data}:{data:FindingGraphic}){
 if(data.type==='coordinate')return <p>Coordinates entered in Tactical Tools</p>;
 if(data.type==='aircraft')return <div className="space-y-1"><strong>Last reported position</strong>
  <p>ADSB.lol · Tactical Tools</p><p>Lookup at {data.retrievedAt.slice(0,16).replace('T',' ')} UTC</p>
  <p>Saved position only. The aircraft may have moved.</p></div>;
 const path=data.heights.map((v,i)=>(i?'L':'M')+(i*5)+' '+(54-v*.55).toFixed(1)).join(' ');
 const peak=data.minute/6;
 return <section aria-label="Sun path from Tactical Tools" className="space-y-1 text-[12px] tabular-nums">
  <strong>Sun elevation · {data.date}</strong>
  <svg viewBox="-5 -2 250 120" width="100%" role="img" aria-label={'Sun elevation every 30 minutes. Peak '+data.peak.toFixed(1)+' degrees at '+clock(data.minute)}>
   <path d="M0 54H240M60 0V105M120 0V105M180 0V105" stroke="currentColor" strokeOpacity=".2" strokeDasharray="2 3"/>
   <path d={path+' L240 54H0Z'} fill="currentColor" opacity=".065"/>
   <path d={path} stroke="var(--ge-sel-ink)" strokeWidth="1.65" fill="none"/>
   <circle cx={peak} cy={54-data.peak*.55} r="3.2" fill="#efa842" stroke="currentColor" strokeWidth="1"/>
   {[0,6,12,18,24].map(h=><text key={h} x={h*10} y={115} textAnchor={h===0?'start':h===24?'end':'middle'} fontSize="10" fill="currentColor">{String(h).padStart(2,'0')}</text>)}
  </svg>
  <p>Peak {data.peak.toFixed(1)}° at {clock(data.minute)} · UTC{data.offset<0?'−':'+'}{clock(Math.abs(data.offset))}</p>
  <p className="text-(--ge-ink-2)">Tactical Tools · calculated at the selected point</p>
 </section>;
}
