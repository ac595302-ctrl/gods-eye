import {useSyncExternalStore} from 'react';
type Bridge={current():Promise<boolean>;/** `own`: the app window itself can be seen, not only a feature in its own OS window. */subscribe(listener:(visible:boolean,own?:boolean)=>void):()=>void};
declare global{interface Window{desktopVisibility?:Bridge}}
let visible=true,disconnect:(()=>void)|undefined;const listeners=new Set<()=>void>();
const publish=(value:boolean)=>{if(visible===value)return;visible=value;for(const listener of listeners)listener();};
function subscribe(listener:()=>void){
 listeners.add(listener);
 if(listeners.size===1&&window.desktopVisibility){let alive=true,events=0;const bridge=window.desktopVisibility,stop=bridge.subscribe(value=>{events++;publish(value);});void bridge.current().then(value=>{if(alive&&!events&&typeof value==='boolean')publish(value);}).catch(()=>{});disconnect=()=>{alive=false;stop();};}
 return()=>{listeners.delete(listener);if(!listeners.size){disconnect?.();disconnect=undefined;visible=true;}};
}
/** Browser-only hosts retain their existing document visibility behavior. A
 * native hide/minimize pauses rendering without retiring geometry or camera. */
export const useNativeWindowVisible=()=>useSyncExternalStore(subscribe,()=>visible,()=>true);
