import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import cities from '../../runtime/geographic-data/gazetteer/cityCatalog';
import type { NoticeContextFrame } from './noticeContext';
import type { RestrictionNotice } from '../../contracts/restrictions';
import { dashedNotice, noticeBounds, noticeKey } from './noticeMap';

type City = [number,string[],number,number,string,string,number];
const places = [...cities as unknown as City[]].sort((a,b)=>b[6]-a[6]);
const home={x:0,y:0,zoom:1};
const world={west:-180,east:180,south:-90,north:90};
const clamp=(value:number,low:number,high:number)=>Math.max(low,Math.min(high,value));

// All coordinates share an equirectangular projection. Only the selected
// notice supplies the footprint. The coast and city index are context.
function draw(canvas:HTMLCanvasElement,coast:number[][],row:RestrictionNotice|undefined,view:typeof home,frame?:NoticeContextFrame) {
  const {clientWidth:w,clientHeight:h}=canvas;
  if (!w || !h) return;
  const dpr=Math.min(window.devicePixelRatio || 1,2);
  if(canvas.width!==Math.floor(w*dpr)) canvas.width=w*dpr;
  if(canvas.height!==Math.floor(h*dpr)) canvas.height=h*dpr;
  const c=canvas.getContext('2d');
  if (!c) return;
  c.setTransform(dpr,0,0,dpr,0,0);
  c.clearRect(0,0,w,h);
  const box=(row && noticeBounds(row)) || frame || world;
  const lat=(box.north+box.south)/2,lng=(box.west+box.east)/2;
  const cos=Math.max(.12,Math.cos(lat*Math.PI/180));
  const sy=Math.min(w*.84/Math.max((box.east-box.west)*cos,.002),h*.64/Math.max(box.north-box.south,frame?1.5:.002))*view.zoom;
  const sx=sy*cos;
  const left=lng-(w/2+view.x)/sx, top=lat+(h/2+view.y)/sy;
  const right=left+w/sx,bottom=top-h/sy;
  const X=(lon:number)=>(lon-left)*sx, Y=(lat:number)=>(top-lat)*sy;
  const step=[.00001,.00002,.00005,.0001,.0002,.0005,.001,.002,.005,.01,.02,.05,.1,.25,.5,1,2,5,10,15,30,60,90].find(v=>v*sx>=90) || 90;
  const digits=step<.0001?5:step<.001?4:step<.01?3:2;
  c.lineWidth=.8;
  c.strokeStyle='rgba(87,153,212,.16)';
  c.fillStyle='#6f90ad';c.font='10px ui-monospace, monospace';
  c.beginPath();
  for(let i=Math.ceil(Math.max(left,-180)/step);i*step<=Math.min(180,right);i++){
    const v=i*step,x=X(v);
    c.moveTo(x,0);c.lineTo(x,h);
    if(x>(frame?235:162) && x<w-178) c.fillText(+Math.abs(v).toFixed(digits)+'°'+(v<0?'W':'E'),x+5,h-15);
  }
  for(let i=Math.ceil(Math.max(bottom,-90)/step);i*step<=Math.min(90,top);i++){
    const v=i*step,y=Y(v);
    c.moveTo(0,y);c.lineTo(w,y);
    if(y>100 && y<h-55) c.fillText(+Math.abs(v).toFixed(digits)+'°'+(v<0?'S':'N'),10,y-6);
  }
  c.stroke();
  // At close range a simplified island can appear to cover a port or
  // anchorage. Use a separate locator and keep the source geometry to scale.
  const close=sy>540;
  const land=new Path2D();
  for(const part of close?[]:coast){
    if(part[0]>right*1000 || part[1]>top*1000 || part[2]<left*1000 || part[3]<bottom*1000) continue;
    let x=part[4],y=part[5];
    land.moveTo(X(x/1000),Y(y/1000));
    for(let i=6;i<part.length;i+=2){
      x+=part[i];y+=part[i+1];land.lineTo(X(x/1000),Y(y/1000));
    }
    land.closePath();
  }
  const sea=c.createLinearGradient(0,0,0,h);
  sea.addColorStop(0,'#122c4b');sea.addColorStop(.48,'#24507a');sea.addColorStop(1,'#0e233b');
  c.save();
  c.lineJoin='round';c.strokeStyle='#86bbeb';c.lineWidth=1.1;
  if(sx>14){c.shadowColor='#438fd6';c.shadowBlur=14*dpr;}
  c.fillStyle=sea;c.fill(land,'evenodd');c.stroke(land);
  c.restore();
  if(row?.rings) {
    const color=noticeKey[row.kind].color;
    for(const ring of row.rings) {
      const path=new Path2D();
      path.moveTo(X(ring[0]),Y(ring[1]));
      for(let i=2;i<ring.length;i+=2) path.lineTo(X(ring[i]),Y(ring[i+1]));
      path.closePath();
      c.save();
      c.fillStyle=color+'20';c.fill(path);c.clip(path);
      c.strokeStyle=color+'17';c.beginPath();
      for(let i=-h;i<w;i+=13){c.moveTo(i,h);c.lineTo(i+h,0);}
      c.stroke();c.restore();
      c.save();
      c.lineJoin='round';c.lineWidth=4;c.strokeStyle='#041124c9';c.stroke(path);
      c.lineWidth=2.2;c.strokeStyle=color;
      if(dashedNotice(row.kind)) c.setLineDash([8,4]);
      c.shadowBlur=8*dpr;c.shadowColor=color+'92';c.stroke(path);
      c.shadowBlur=0;c.setLineDash([]);
      if(ring.length<=82) for(let i=2;i<ring.length;i+=2) {
        c.beginPath();c.arc(X(ring[i]),Y(ring[i+1]),3.6,0,Math.PI*2);
        c.fillStyle='#101722';c.fill();c.stroke();
      }
      c.restore();
    }
  }
  if(close) {
    if(w>610 && h>430) {
      const width=182,height=112,unit=17;
      const ox=w-width-24,oy=28;
      c.save();
      c.beginPath();c.roundRect(ox,oy,width,height,12);c.clip();
      c.fillStyle='#081627';c.fillRect(ox,oy,width,height);
      const context=new Path2D();
      for(const part of coast){
        if(part[0]>(lng+6/cos)*1000 || part[2]<(lng-6/cos)*1000 || part[1]>(lat+4)*1000 || part[3]<(lat-4)*1000)continue;
        let x=0,y=0;
        for(let i=4;i<part.length;i+=2){
          x+=part[i];y+=part[i+1];
          const a=ox+width/2+(x/1000-lng)*unit*cos,b=oy+height/2-(y/1000-lat)*unit;
          if(i===4)context.moveTo(a,b);else context.lineTo(a,b);
        }
        context.closePath();
      }
      c.fillStyle='#1a4267';c.strokeStyle='#79abdc';c.fill(context,'evenodd');c.stroke(context);
      c.beginPath();c.arc(ox+width/2,oy+height/2,4,0,2*Math.PI);
      c.fillStyle=row?noticeKey[row.kind].color:'#fff';c.fill();c.restore();
    }
    c.fillStyle='#aec4db';c.font='12px system-ui';
    c.fillText('Coastline hidden at this scale',18,h-35);
    return;
  }
  const seen:{x:number;y:number;end:number}[]=[];
  const minPopulation=sx>28 ? 0 : sx>9 ? 200000 : 1400000;
  for(const [,names,y0,x0,,,pop] of places){
    if(pop<minPopulation || seen.length>=18) break;
    if(x0<left || x0>right || y0<bottom || y0>top) continue;
    const x=X(x0),y=Y(y0);
    if(pop<Math.max(12000,8000000/sx) || y<95 || y>h-80) continue;
    c.font=(pop>1000000?'650 16px':'550 12px')+' system-ui, sans-serif';
    const name=names[0],end=x+9+c.measureText(name).width;
    if(x<38 || end>w-20 || seen.some(p=>Math.abs(p.y-y)<29 && end>p.x-16 && x<p.end+16)) continue;
    seen.push({x,y,end});
    c.fillStyle='#cfebff';
    c.beginPath();c.arc(x,y,pop>1000000?2.6:2,0,Math.PI*2);c.fill();
    c.lineJoin='round'; c.strokeStyle='#051324';c.lineWidth=4;
    c.strokeText(name,x+8,y+4);c.fillStyle='#edf6ff';c.fillText(name,x+8,y+4);
  }
}

export default function NoticeChart({selectedId,row,frame,reason}:{selectedId?:string;row?:RestrictionNotice;frame?:NoticeContextFrame;reason:string}) {
  const ref=useRef<HTMLCanvasElement>(null);
  const [coast,set]=useState<number[][]>();
  const [view,move]=useState(home);
  const drag=useRef<{x:number;y:number}|null>(null);
  useEffect(()=>{
    const abort=new AbortController();
    void fetch('/assets/world-map/notice-coast.json',{signal:abort.signal}).then(async r=>{
      if(!r.ok) throw Error();
      const data=await r.json();
      if(!abort.signal.aborted) set(data);
    }).catch(()=>{if(!abort.signal.aborted)set([]);});
    return ()=>abort.abort();
  },[]);
  // Keep a manual pan across timer ticks and refreshes of the same notice.
  useLayoutEffect(()=>{drag.current=null;move(home);},[selectedId,row?.id,frame?.name]);
  useLayoutEffect(()=>{
    if(!ref.current || !coast) return;
    const canvas=ref.current;
    const paint=()=>draw(canvas,coast,row,view,frame);
    let width=canvas.clientWidth,height=canvas.clientHeight;
    const observer=new ResizeObserver(()=>{
      if(width===canvas.clientWidth && height===canvas.clientHeight) return;
      width=canvas.clientWidth;height=canvas.clientHeight;
      paint();
    });
    observer.observe(canvas);paint();return ()=>observer.disconnect();
  },[row,frame,view,coast]);
  const zoom=(by:number)=>move(v=>({...v,zoom:clamp(v.zoom*by,.5,12)}));
  return <>
    <canvas ref={ref} role="img" aria-label={row?'Published outline · '+row.title:frame?frame.name+' · Regional context only · '+reason:reason}
      onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX-view.x,y:e.clientY-view.y};}}
      onPointerMove={e=>{const d=drag.current;if(d)move({...view,x:e.clientX-d.x,y:e.clientY-d.y});}}
      onLostPointerCapture={()=>{drag.current=null;}}/>
    {(!coast || !coast.length || !row) && <div className="na-message" data-context={!!frame} role="status">
      {!coast?'Loading coastlines…':!coast.length?'Reference coast unavailable':reason}
    </div>}
    <div className="na-zoom">
      <button type="button" aria-label="Zoom out" onClick={()=>zoom(1/1.4)}><Minus size={16}/></button>
      <button type="button" aria-label={row?"Fit outline":frame?"Fit region":"Fit world"} onClick={()=>move(home)}><Maximize size={16}/> Fit</button>
      <button type="button" aria-label="Zoom in" onClick={()=>zoom(1.4)}><Plus size={16}/></button>
    </div>
  </>;
}
