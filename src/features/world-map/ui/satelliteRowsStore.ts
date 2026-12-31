import {useSyncExternalStore} from 'react';
import type {SatelliteMapPosition} from './components/SatelliteLayer';

/** The satellites currently drawn on one map, shared from the globe to the Data layers finder. Positions
 * change every second; a store owned by the World Map instance lets only the finder re-render, not the
 * whole map tree. Rebuildable view state: nothing here is retained. */
export type SatelliteRowsSnapshot={rows:readonly SatelliteMapPosition[];modelStatus:string};
export type SatelliteRowsStore={get():SatelliteRowsSnapshot;set(next:Partial<SatelliteRowsSnapshot>):void;subscribe(listener:()=>void):()=>void};
export function createSatelliteRowsStore():SatelliteRowsStore{
 let snapshot:SatelliteRowsSnapshot={rows:[],modelStatus:''};const listeners=new Set<()=>void>();
 return {get:()=>snapshot,set(next){if((next.rows===undefined||next.rows===snapshot.rows)&&(next.modelStatus===undefined||next.modelStatus===snapshot.modelStatus))return;snapshot={...snapshot,...next};listeners.forEach(listener=>listener());},
  subscribe(listener){listeners.add(listener);return ()=>{listeners.delete(listener);};}};
}
const EMPTY:SatelliteRowsSnapshot={rows:[],modelStatus:''};
export function useSatelliteRows(store?:SatelliteRowsStore|null){
 return useSyncExternalStore(store?store.subscribe:noop,store?store.get:empty,store?store.get:empty);
}
function noop(){return ()=>{};}
function empty(){return EMPTY;}
