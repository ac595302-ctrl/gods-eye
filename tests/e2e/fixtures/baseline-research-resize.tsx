// Test-only exact pre-audit implementation from 2d350592beaba6c20a9e1342893de7f1072c3dc6; imports rebased.
import React, { useRef } from 'react';

export default function ResearchResizeHandle({ onResize, onDragging }: { onResize(fraction: number): void; onDragging(active: boolean): void }) {
  const drag = useRef<{ width: number; startX: number; container: number } | null>(null);
  const resize = (width: number, container: number) => onResize(Math.min(Math.max(width, 280), Math.max(280, container - 280)) / container);
  return <div role="separator" aria-label="Resize research sidebar" aria-orientation="vertical" tabIndex={0} className="research-resize-handle"
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      const dock = event.currentTarget.parentElement;
      const container = dock?.parentElement?.clientWidth || 0;
      if (!dock || !container) return;
      drag.current = { width: dock.getBoundingClientRect().width, startX: event.clientX, container };
      event.currentTarget.setPointerCapture(event.pointerId); onDragging(true); event.preventDefault();
    }}
    onPointerMove={(event) => { if (drag.current) resize(drag.current.width + drag.current.startX - event.clientX, drag.current.container); }}
    onPointerUp={(event) => { drag.current = null; onDragging(false); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
    onPointerCancel={() => { drag.current = null; onDragging(false); }}
    onLostPointerCapture={() => { drag.current = null; onDragging(false); }}
    onKeyDown={(event) => {
      const dock = event.currentTarget.parentElement;
      const container = dock?.parentElement?.clientWidth || 0;
      if (!dock || !container || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const width = event.key === 'Home' ? 280 : event.key === 'End' ? container - 280 : dock.getBoundingClientRect().width + (event.key === 'ArrowLeft' ? 24 : -24);
      resize(width, container);
    }}><span /></div>;
}
