export type GeometryPointer = {pointerId:number;clientX:number;clientY:number};
type Environment = {
  frame(callback:()=>void):number; cancelFrame(id:number):void;
  listen(type:'pointermove'|'pointerup'|'pointercancel'|'blur', callback:(event:GeometryPointer)=>void):()=>void;
};
/** Own transient geometry, not application state. One preview per frame and one
 * final commit; cancellation/unmount always retire listeners and pending work. */
export function createPointerGeometrySession<T>(options:Environment & {
  pointerId:number;initial:T;derive(event:GeometryPointer):T;
  preview(value:T):void;commit(value:T):void;end(committed:boolean):void;
}) {
  let done=false,frame:number|null=null,latest=options.initial;
  const releases:(()=>void)[]=[];
  const cleanup=()=>{done=true;if(frame!==null)options.cancelFrame(frame);frame=null;releases.splice(0).forEach(release=>release());};
  const valid=(event:GeometryPointer)=>!done&&event.pointerId===options.pointerId&&Number.isFinite(event.clientX)&&Number.isFinite(event.clientY);
  const cancel=(notify:boolean)=>{if(done)return;cleanup();if(notify){try{options.preview(options.initial);}finally{options.end(false);}}};
  releases.push(options.listen('pointermove',event=>{
    if(!valid(event))return;latest=options.derive(event);
    if(frame!==null)return;
    frame=options.frame(()=>{frame=null;if(!done)options.preview(latest);});
  }));
  releases.push(options.listen('pointerup',event=>{
    if(!valid(event))return;latest=options.derive(event);cleanup();
    let committed=false;
    try{options.preview(latest);options.commit(latest);committed=true;}finally{options.end(committed);}
  }));
  releases.push(options.listen('pointercancel',event=>{if(event.pointerId===options.pointerId)cancel(true);}));
  releases.push(options.listen('blur',()=>cancel(true)));
  return{dispose:(notify=false)=>cancel(notify)};
}
export function browserGeometryEnvironment():Environment {
  return {
    frame:callback=>window.requestAnimationFrame(callback),cancelFrame:id=>window.cancelAnimationFrame(id),
    listen:(type,callback)=>{
      const listener:EventListener=event=>{if(type==='blur')callback({pointerId:-1,clientX:0,clientY:0});else if(event instanceof window.PointerEvent)callback(event);};
      window.addEventListener(type,listener);return()=>window.removeEventListener(type,listener);
    },
  };
}
