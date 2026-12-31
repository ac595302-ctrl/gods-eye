import React from 'react';
import {Network} from 'lucide-react';
import {sportsGraphSelectionSchema} from '../../../../shared/sportsGraphSelection';
import {useAppStore} from '../../../../store/useAppStore';
import type {SportsMemoryStatus} from '../../runtime/sports/sportsApi';

/** This click carries only selected pins, never body content or a generic root URL. */
export function SportsGraphButton({receipt,kind,endpoint,id,slot,disabled=false}:{receipt?:SportsMemoryStatus;
  kind:'match'|'team';endpoint?:string;id:string;slot?:string;disabled?:boolean}){
  const openWindow=useAppStore(s=>s.openWindow);
  const required=kind==='match'?['listing','event']:['listing',slot];
  const pins=receipt?.state==='saved'?receipt.sections.filter(s=>required.includes(s.slot)||(kind==='match'&&s.slot==='summary')):[];
  const checked=receipt?.state==='saved'&&endpoint&&required.every(s=>pins.some(p=>p.slot===s))
    ?sportsGraphSelectionSchema.safeParse({version:2,kind:'sports-section',origin:'global-feed',destination:'neural-map',
      key:'sports-'+kind+':espn:'+endpoint+':'+id,objectId:receipt.objectId,revision:receipt.revision,sections:pins}):null;
  if(!checked?.success)return null;
  return <button type="button" className="ge-btn ge-btn-small" disabled={disabled} aria-label={kind==='match'?'Open selected game in Neural Map':'Open selected team section in Neural Map'}
    onClick={()=>{
      const state=useAppStore.getState(),source=state.windows.find(win=>win.id===state.activeWindowId&&['global-feed','sports'].includes(win.type));
      if(!state.privacyBlur)openWindow('neural-map','Neural Map · Sports selection',{sportsGraphSelection:checked.data,
        ...(source?{returnTo:{windowId:source.id,appType:source.type,title:source.title}}:{})},{width:1160,height:760});}}>
    <Network size={14} aria-hidden="true"/> Neural Map
  </button>;
}
