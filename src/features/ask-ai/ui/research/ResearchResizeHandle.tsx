import React, { useEffect, useRef } from 'react';
import { browserGeometryEnvironment, createPointerGeometrySession } from '../../../../platform/pointerGeometrySession';

export default function ResearchResizeHandle({ onResize, onDragging }: { onResize(fraction: number): void; onDragging(active: boolean): void }) {
  const owner = useRef<{ dispose(notify?:boolean):void } | null>(null);
  useEffect(() => () => { owner.current?.dispose(true); }, []);
  const resize = (width: number, container: number) => onResize(Math.min(Math.max(width, 280), Math.max(280, container - 280)) / container);
  return <div role="separator" aria-label="Resize research sidebar" aria-orientation="vertical" tabIndex={0} className="research-resize-handle"
    onPointerDown={(event) => {
      if (event.button !== 0 || event.isPrimary === false) return;
      const dock = event.currentTarget.parentElement;
      const container = dock?.parentElement?.clientWidth || 0;
      if (!dock || !container) return;
      owner.current?.dispose(true);
      const target=event.currentTarget,initial=dock.getBoundingClientRect().width,start=event.clientX;
      const clamp=(value:number)=>Math.min(Math.max(value,280),Math.max(280,container-280))/container;
      try { target.setPointerCapture(event.pointerId); } catch { /* A cancelled native pointer has no capture. */ }
      onDragging(true); event.preventDefault();
      owner.current=createPointerGeometrySession({
        ...browserGeometryEnvironment(),pointerId:event.pointerId,initial:clamp(initial),
        derive:next=>clamp(initial+start-next.clientX),
        preview:fraction=>dock.style.setProperty('--research-dock-width',fraction*100+'%'),
        commit:onResize,
        end:()=>{onDragging(false);if(target.hasPointerCapture(event.pointerId))target.releasePointerCapture(event.pointerId);},
      });
    }}
    onLostPointerCapture={() => owner.current?.dispose(true)}
    onKeyDown={(event) => {
      const dock = event.currentTarget.parentElement;
      const container = dock?.parentElement?.clientWidth || 0;
      if (!dock || !container || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const width = event.key === 'Home' ? 280 : event.key === 'End' ? container - 280 : dock.getBoundingClientRect().width + (event.key === 'ArrowLeft' ? 24 : -24);
      resize(width, container);
    }}><span /></div>;
}
