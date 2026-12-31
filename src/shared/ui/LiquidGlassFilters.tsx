import React from 'react';

// Liquid glass (owner, 6 Dec 2026: "add more Apple-like liquid glass ... I WANT IT DONE SOOOO WELL"). Real glass bends what
// is behind it near its rim. This filter does that for the backdrop of a floating surface (.ge-liquid, liquidGlass.css):
// two fixed gradient maps say how far each point near an edge reads from inside, and the displacement map moves the
// backdrop by that much. Nothing is computed per frame in script; the compositor applies it only where a .ge-liquid
// surface is on screen. The maps are stretched over the surface, so one filter fits every size.

const svg = (body: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">${body}</svg>`)}`;
// Red is the sideways reading offset: 0.5 is none, more reads further right (near the left rim), less reads further left.
const ACROSS = svg('<defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/><stop offset=".07" stop-color="#800000"/><stop offset=".93" stop-color="#800000"/><stop offset="1" stop-color="#000"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/>');
// Green is the same up and down.
const DOWN = svg('<defs><linearGradient id="g" x2="0" y2="1"><stop offset="0" stop-color="#0f0"/><stop offset=".16" stop-color="#008000"/><stop offset=".84" stop-color="#008000"/><stop offset="1" stop-color="#000"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/>');

/** The lens filter's definition. A url(#…) reference resolves in its own document, so the app window and each feature
 * window in its own OS window draw one copy (App.tsx, DetachedWindowHost.tsx). */
export default function LiquidGlassFilters() {
  return (
    <svg aria-hidden="true" focusable="false" width="0" height="0" style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', pointerEvents: 'none' }}>
      <filter id="ge-liquid-lens" x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
        <feImage href={ACROSS} preserveAspectRatio="none" result="across" />
        <feImage href={DOWN} preserveAspectRatio="none" result="down" />
        <feComposite in="across" in2="down" operator="arithmetic" k1={0} k2={1} k3={1} k4={0} result="lens" />
        <feDisplacementMap in="SourceGraphic" in2="lens" scale={26} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  );
}
