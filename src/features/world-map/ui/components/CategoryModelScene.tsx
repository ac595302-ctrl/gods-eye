import {useEffect,useRef} from 'react';
import type {CategoryModelRow} from '../../runtime/categoryModels';
import type {OverlayLineLayer} from './categoryModelRenderer';

type Scene=ReturnType<typeof import('./categoryModelRenderer').createCategoryModelScene>;

/** Category models (earthquakes, natural events, fire detections, cameras, world dataset points) and outline layers
 * over the globe, one instanced draw per category and one line batch per outline layer. Loaded only while one of those layers has records; the markers stay the click targets, and if WebGL is
 * unavailable the markers alone remain. */
const NO_LINES:readonly OverlayLineLayer[]=[];
export default function CategoryModelScene({map,rows,lines=NO_LINES,onReady,revealEpoch=0}:{map:any;rows:readonly CategoryModelRow[];lines?:readonly OverlayLineLayer[];onReady?(ready:boolean):void;revealEpoch?:number}){
 const status=useRef<HTMLSpanElement>(null),owner=useRef<Scene|null>(null),latest=useRef(rows),latestLines=useRef(lines);
 latest.current=rows;latestLines.current=lines;
 const enabled=rows.length>0||lines.length>0;
 useEffect(()=>{if(!map||!enabled||!status.current)return;const controller=new AbortController();
  import('./categoryModelRenderer').then(module=>{controller.signal.throwIfAborted();
   const scene=module.createCategoryModelScene(module.mapOverlay(map),status.current!,controller.signal);owner.current=scene;
   scene.setLines(latestLines.current);scene.update(latest.current);onReady?.(true);
  }).catch(()=>{if(!controller.signal.aborted)onReady?.(false);});
  return ()=>{controller.abort();owner.current?.dispose();owner.current=null;onReady?.(false);};
 },[map,enabled]);
 useEffect(()=>owner.current?.update(rows),[rows]);
 useEffect(()=>owner.current?.setLines(lines),[lines]);
 useEffect(()=>{if(revealEpoch)owner.current?.replay();},[revealEpoch]);
 return enabled?<span ref={status} className="world-overlay-status" role="img" aria-label="Category models"/>:null;
}
