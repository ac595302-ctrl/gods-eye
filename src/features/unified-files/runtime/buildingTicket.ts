import type {BuildingPin} from '../../../shared/buildingView';
import {useAppStore} from '../../../store/useAppStore';

// The singleton holds only an opaque, expiring handle. No original or
// geometry is put in a window, saved scene, Memory payload or cache.
let held:{ticket:string;pin:BuildingPin;until:number;dispose:()=>void}|undefined;
export function buildingTicket(ticket:unknown){
  return held && held.ticket===ticket && Date.now()<held.until ? held:undefined;
}
export function retireBuilding(ticket:unknown){
  if(held && held.ticket===ticket){held.dispose();held=undefined;}
  if(typeof ticket!=='string')return;
  const store=useAppStore.getState(),win=store.windows.find(w=>w.type==='world-map' && w.data?.buildingTicket===ticket);
  if(win){const {buildingTicket:_,...data}=win.data;store.updateWindow(win.id,{data});}
}
export function launchBuilding(pin:BuildingPin,until:number){
  if(held)retireBuilding(held.ticket);
  if(until<=Date.now())return;
  const ticket=crypto.randomUUID();
  const timer=window.setTimeout(()=>retireBuilding(ticket),until-Date.now());
  held={ticket,pin,until,dispose:()=>window.clearTimeout(timer)};
  useAppStore.getState().openWindow('world-map','World Map',{buildingTicket:ticket},{width:1320,height:840});
  const host=useAppStore.getState().windows.find(w=>w.type==='world-map' && w.data?.buildingTicket===ticket);
  if(!host||!held||held.ticket!==ticket){retireBuilding(ticket);return;}
  const stop=useAppStore.subscribe((next,prev)=>{
    if(next.windows!==prev.windows && !next.windows.some(w=>w.id===host.id && w.data?.buildingTicket===ticket))retireBuilding(ticket);
  });
  held.dispose=()=>{stop();window.clearTimeout(timer);};
}
