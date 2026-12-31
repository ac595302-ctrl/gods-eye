import React,{useEffect,useRef} from 'react';
import {outcomeColor} from './dataVisuals';
import './dataVisuals.css';

export type FanPath={values:number[];tone:number};
const REVEAL_MS=1300;
const PAD={left:58,right:74,top:14,bottom:26};

/** Hundreds of possible futures at once, so where they crowd together is the finding. Lines add
 * light where they overlap. Drawing is quick enough to follow a slider, and it only sweeps in once. */
export default function SimulationFan({paths,bands,xLabels,formatY,ariaLabel}:{paths:FanPath[];bands:{p5:number[];median:number[];p95:number[]};xLabels:string[];formatY(value:number):string;ariaLabel:string}){
 const holder=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),revealed=useRef(false);
 useEffect(()=>{
  const element=canvas.current,box=holder.current;
  if(!element||!box||!paths.length)return;
  const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let frame=0,started=0,retired=false;
  const draw=(share:number)=>{
   const context=element.getContext('2d');if(!context)return;
   const width=box.clientWidth,height=box.clientHeight,ratio=Math.min(window.devicePixelRatio||1,2);
   if(element.width!==Math.round(width*ratio)||element.height!==Math.round(height*ratio)){element.width=Math.round(width*ratio);element.height=Math.round(height*ratio);}
   context.setTransform(ratio,0,0,ratio,0,0);context.clearRect(0,0,width,height);
   const count=paths[0].values.length,all=paths.flatMap(path=>path.values).sort((a,b)=>a-b);
   // The outermost few lines shouldn't flatten everyone else against the middle of the chart.
   const floor=all[Math.floor(all.length*.005)],ceiling=all[Math.floor(all.length*.995)],margin=(ceiling-floor)*.06,low=floor-margin,high=ceiling+margin;
   const plotWidth=Math.max(1,width-PAD.left-PAD.right),plotHeight=Math.max(1,height-PAD.top-PAD.bottom);
   const x=(index:number)=>PAD.left+plotWidth*index/Math.max(1,count-1),y=(value:number)=>PAD.top+plotHeight*(1-(value-low)/Math.max(1e-9,high-low));
   context.font='11px Inter, system-ui, sans-serif';context.textBaseline='middle';
   for(let tick=0;tick<=4;tick+=1){
    const value=low+(high-low)*tick/4,at=y(value);
    context.strokeStyle='rgba(189,220,239,.08)';context.lineWidth=1;context.beginPath();context.moveTo(PAD.left,at);context.lineTo(width-PAD.right,at);context.stroke();
    context.fillStyle='rgba(160,181,198,.85)';context.textAlign='right';context.fillText(formatY(value),PAD.left-9,at);
   }
   context.textAlign='center';context.textBaseline='alphabetic';context.fillStyle='rgba(160,181,198,.85)';
   xLabels.forEach((label,index)=>{if(label)context.fillText(label,x(index),height-7);});
   const edge=PAD.left+plotWidth*share;
   context.save();context.beginPath();context.rect(0,0,edge,height);context.clip();
   const curve=(values:number[])=>{
    context.beginPath();context.moveTo(x(0),y(values[0]));
    // A curve through every yearly point with no stop at each one, which would read as a step.
    for(let index=0;index<values.length-1;index+=1){
     const before=values[Math.max(0,index-1)],from=values[index],to=values[index+1],after=values[Math.min(values.length-1,index+2)],step=(x(1)-x(0))/6;
     context.bezierCurveTo(x(index)+step,y(from+(to-before)/6),x(index+1)-step,y(to-(after-from)/6),x(index+1),y(to));
    }
   };
   context.globalCompositeOperation='lighter';context.lineWidth=1;
   for(const path of paths){curve(path.values);context.strokeStyle=outcomeColor(path.tone,.17);context.stroke();}
   context.globalCompositeOperation='source-over';
   // The three named lines stay neutral: colour says only what a future is worth against today's price.
   for(const [values,color,weight] of [[bands.p95,'rgba(196,212,226,.8)',1.5],[bands.p5,'rgba(196,212,226,.8)',1.5],[bands.median,'rgba(236,244,250,1)',2.2]] as const){curve([...values]);context.strokeStyle=color;context.lineWidth=weight;context.stroke();}
   context.restore();
   if(share>=1){
    context.textAlign='left';context.textBaseline='middle';
    for(const [values,label,color] of [[bands.p95,'High','rgba(196,212,226,1)'],[bands.median,'Middle','rgba(236,244,250,1)'],[bands.p5,'Low','rgba(196,212,226,1)']] as const){
     const end=values[values.length-1],at=y(end);
     context.fillStyle=color;context.beginPath();context.arc(x(count-1),at,3,0,Math.PI*2);context.fill();
     context.font='600 11px Inter, system-ui, sans-serif';context.fillText(label,x(count-1)+9,at);
    }
   }
  };
  const tick=(now:number)=>{
   if(retired)return;
   if(!started)started=now;
   const progress=Math.min(1,(now-started)/REVEAL_MS),eased=1-Math.pow(1-progress,3);
   draw(eased);
   if(progress<1)frame=requestAnimationFrame(tick);else revealed.current=true;
  };
  if(revealed.current||reduced){revealed.current=true;draw(1);}else frame=requestAnimationFrame(tick);
  const observer=new ResizeObserver(()=>{if(revealed.current)draw(1);});
  observer.observe(box);
  return()=>{retired=true;cancelAnimationFrame(frame);observer.disconnect();};
 },[paths,bands,xLabels,formatY]);
 return <div ref={holder} className="ge-fan" role="img" aria-label={ariaLabel}><canvas ref={canvas}/></div>;
}
