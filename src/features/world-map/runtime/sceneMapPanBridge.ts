import { mapWheelZoomFactor } from './mapWheelZoom';
/** Trusted display-frame gesture, never model JS or original-map authority.
 * Opted-in regional equirectangular views stop at the packaged world extent;
 * continuous dateline wrapping remains a separate captured-map capability. */
export const SCENE_MAP_PAN_BRIDGE=String.raw`(() => {
  const wheelFactor = ${mapWheelZoomFactor.toString()};
  let active = null, frame = 0, ignoreClick = false;
  const cameras = new Map(), views = new WeakMap();
  function box(svg) {
    const value = svg.viewBox.baseVal, result = [value.x,value.y,value.width,value.height];
    return result.every(Number.isFinite) && value.width >= 1 && value.width <= 744 && value.height >= 1 && value.height <= 384 && value.x>=-12 && value.y>=-12 && value.x+value.width<=732 && value.y+value.height<=372 ? result : null;
  }
  function paint(svg,value) { svg.setAttribute('viewBox',value.join(' ')); }
  function clamp(value,low,high) { return Math.max(low,Math.min(high,value)); }
  function cancel(restore = true) {
    if(!active)return;
    const current = active; active = null;
    if(restore)ignoreClick=true;
    if(restore || current.moved){pointerControl=null;pointerId=null;consumedPointerClick=false;}
    if(frame)cancelAnimationFrame(frame); frame = 0;
    current.remove.forEach(remove => remove());
    if(restore)paint(current.svg,current.initial);
    current.svg.style.cursor = 'grab';
    if(current.svg.hasPointerCapture(current.id))current.svg.releasePointerCapture(current.id);
  }
  function derive(event) {
    const current = active;
    if(!current || event.pointerId !== current.id || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY))return null;
    const bounds = current.svg.getBoundingClientRect();
    if(Math.abs(bounds.width-current.bounds.width)>.5 || Math.abs(bounds.height-current.bounds.height)>.5){cancel();return null;}
    if(Math.hypot(event.clientX-current.start.x,event.clientY-current.start.y)>4){current.moved=true;ignoreClick=true;current.svg.style.cursor='grabbing';if(!current.svg.hasPointerCapture(current.id)){try{current.svg.setPointerCapture(current.id);}catch{}}}
    if(!current.moved)return current.initial;
    const delta = new DOMPoint(event.clientX-current.start.x,event.clientY-current.start.y).matrixTransform(current.inverse),zero = new DOMPoint(0,0).matrixTransform(current.inverse);
    const [x,y,width,height] = current.initial;
    return [clamp(x-delta.x+zero.x,-12,732-width),clamp(y-delta.y+zero.y,-12,372-height),width,height];
  }
  function begin(event) {
    ignoreClick = false;
    if(event.button!==0 || event.isPrimary===false || event.target.closest('input,select,textarea'))return;
    const svg=event.target.closest('svg[data-scene-map-pan="true"]'),view=svg && views.get(svg);
    if(!view)return;
    cancel();ignoreClick=false;const initial=box(svg),matrix=svg.getScreenCTM();if(!initial||!matrix)return;
    let inverse;try{inverse=matrix.inverse();}catch{return;}
    if(![inverse.a,inverse.b,inverse.c,inverse.d,inverse.e,inverse.f].every(Number.isFinite))return;
    const current={svg,id:event.pointerId,start:{x:event.clientX,y:event.clientY},initial,inverse,bounds:svg.getBoundingClientRect(),moved:false,latest:initial,remove:[]};active=current;
    const listen=(type,callback)=>{window.addEventListener(type,callback,true);current.remove.push(()=>window.removeEventListener(type,callback,true));};
    listen('pointermove',next=>{const value=derive(next);if(!value||!active||!current.moved)return;next.preventDefault();current.latest=value;if(!frame)frame=requestAnimationFrame(()=>{frame=0;if(active===current)paint(svg,current.latest);});});
    listen('pointerup',next=>{const value=derive(next);if(!value||!active)return;if(current.moved){paint(svg,value);cameras.set(view.key,{original:view.original,camera:value});next.preventDefault();next.stopPropagation();}cancel(false);});
    listen('pointercancel',next=>{if(next.pointerId===current.id)cancel();});listen('blur',next=>{if(next.target===window)cancel();});
    listen('keydown',next=>{if(next.key==='Escape'){next.preventDefault();cancel();}});
  }
  root.addEventListener('pointerdown',begin);
  root.addEventListener('wheel',event=>{
    const svg=event.target.closest('svg[data-scene-map-pan="true"]'),view=svg && views.get(svg);
    if(!view || event.target.closest('input,select,textarea'))return;
    const bounds=svg.getBoundingClientRect();
    if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)return;
    const factor=wheelFactor(event.deltaY,event.deltaMode,bounds.height);
    if(factor===null || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY))return;
    cancel();const current=box(svg),matrix=svg.getScreenCTM();if(!current||!matrix)return;
    let anchor;try{anchor=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());}catch{return;}
    if(!Number.isFinite(anchor.x)||!Number.isFinite(anchor.y))return;
    const [x,y,width,height]=current,ratio=width/height,nextWidth=clamp(width/factor,Math.max(1,view.initial[2]/4),Math.min(744,384*ratio)),scale=nextWidth/width,nextHeight=height*scale;
    event.preventDefault();event.stopPropagation();
    if(nextWidth===width)return;
    const value=[clamp(anchor.x+(x-anchor.x)*scale,-12,732-nextWidth),clamp(anchor.y+(y-anchor.y)*scale,-12,372-nextHeight),nextWidth,nextHeight];
    paint(svg,value);cameras.set(view.key,{original:view.original,camera:value});
  },{passive:false});
  root.addEventListener('lostpointercapture',event=>{if(active && event.pointerId===active.id)cancel();},true);
  window.addEventListener('resize',()=>cancel());
  root.addEventListener('keydown',event=>{
    if(event.key==='Escape' && active){event.preventDefault();cancel();return;}
    const svg=event.target.closest('svg[data-scene-map-pan="true"]'),view=svg && views.get(svg);
    if(event.key==='Home' && event.target===svg && view){event.preventDefault();cancel();paint(svg,view.initial);cameras.delete(view.key);}
  });
  root.addEventListener('click',event=>{
    if(ignoreClick && event.detail>0){ignoreClick=false;event.preventDefault();event.stopImmediatePropagation();}
  },true);
  return {
    reset(){cancel();cameras.clear();root.querySelectorAll('svg[data-scene-map-pan="true"]').forEach(svg=>{const view=views.get(svg);if(view)paint(svg,view.initial);});},
    beforeRender(reset){cancel();if(reset){cameras.clear();ignoreClick=false;}},
    afterRender(){
      const retained=new Set();
      root.querySelectorAll('svg[data-scene-map-pan="true"]').forEach((svg,index)=>{
        if(index>=4 || !svg.querySelector('g[data-host-world-land="true"] path'))return;
        const initial=box(svg);if(!initial)return;
        const key=(svg.id||'geography-'+index).slice(0,100),original=initial.join(' '),saved=cameras.get(key);
        retained.add(key);views.set(svg,{key,original,initial});
        svg.style.setProperty('touch-action','none');svg.style.setProperty('user-select','none');svg.style.cursor='grab';
        svg.setAttribute('role','group');svg.setAttribute('aria-description','Drag to pan within the context basemap. Scroll or pinch to zoom around the pointer. Press Home to fit this geographic view.');
        if(!svg.hasAttribute('tabindex'))svg.setAttribute('tabindex','0');
        if(saved && saved.original===original)paint(svg,saved.camera);else cameras.delete(key);
      });
      for(const key of cameras.keys())if(!retained.has(key))cameras.delete(key);
    }
  };
})();`;
