import {useEffect,useRef} from 'react';
import type {SatelliteMapPosition} from './SatelliteLayer';
import {useSatelliteRows,type SatelliteRowsStore} from '../satelliteRowsStore';
export default function SatelliteScene({map,store,onStatus,onReady,onPick}:{map:any;store:SatelliteRowsStore;onStatus(message:string):void;onReady?(ready:boolean):void;onPick?(row:SatelliteMapPosition):void}){
 // Only this overlay follows the per-second positions; the rest of the globe does not re-render for them.
 const {rows}=useSatelliteRows(store);
 const status=useRef<HTMLSpanElement>(null),latest=useRef(rows),owner=useRef<Awaited<ReturnType<typeof import('./orbitalModelRenderer').createSatelliteScene>>|null>(null);latest.current=rows;const latestPick=useRef(onPick);latestPick.current=onPick;
 const enabled=rows.length>0;
 useEffect(()=>{if(!map||!enabled||!status.current)return;const controller=new AbortController();onStatus('Loading 3D models…');
  import('./orbitalModelRenderer').then(module=>{controller.signal.throwIfAborted();return module.createSatelliteScene(module.mapOverlay(map),status.current!,controller.signal,row=>latestPick.current?.(row));}).then(scene=>{if(controller.signal.aborted){scene.dispose();return;}owner.current=scene;scene.update([...latest.current]);onStatus('');onReady?.(true);}).catch(()=>{if(!controller.signal.aborted)onStatus('3D models unavailable · satellite markers remain available.');onReady?.(false);});
  return ()=>{controller.abort();owner.current?.dispose();owner.current=null;onReady?.(false);};
 },[map,enabled,onStatus]);
 useEffect(()=>owner.current?.update(rows as SatelliteMapPosition[]),[rows]);
 return enabled?<span ref={status} className="world-overlay-status" role="img" aria-label="Schematic satellite models"/>:null;
}
