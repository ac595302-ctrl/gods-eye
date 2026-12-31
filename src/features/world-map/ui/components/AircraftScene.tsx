import {useEffect,useRef} from 'react';
import type {AircraftMapPosition} from './aircraftModelRenderer';

/** Aircraft models over the globe for the Aviation and Military aviation layers. The existing
 * glyph markers stay the click targets; if WebGL is unavailable the markers alone remain. */
export default function AircraftScene({map,rows,onReady,onPick}:{map:any;rows:AircraftMapPosition[];onReady?(ready:boolean):void;onPick?(row:AircraftMapPosition):void}){
 const status=useRef<HTMLSpanElement>(null),latest=useRef(rows),owner=useRef<ReturnType<typeof import('./aircraftModelRenderer').createAircraftScene>|null>(null);latest.current=rows;const latestPick=useRef(onPick);latestPick.current=onPick;
 const enabled=rows.length>0;
 useEffect(()=>{if(!map||!enabled||!status.current)return;const controller=new AbortController();
  import('./aircraftModelRenderer').then(module=>{controller.signal.throwIfAborted();const scene=module.createAircraftScene(module.mapOverlay(map),status.current!,controller.signal,row=>latestPick.current?.(row));owner.current=scene;scene.update(latest.current);onReady?.(true);}).catch(()=>{onReady?.(false);/* markers remain */});
  return ()=>{controller.abort();owner.current?.dispose();owner.current=null;onReady?.(false);};
 },[map,enabled]);
 useEffect(()=>owner.current?.update(rows),[rows]);
 return enabled?<span ref={status} className="world-overlay-status" role="img" aria-label="Schematic aircraft models"/>:null;
}
