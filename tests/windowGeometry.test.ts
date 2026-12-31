import assert from 'node:assert/strict';
import { fitWindowToViewport, openingArea, tileWindowToViewport } from '../src/platform/windowGeometry';
for (const viewport of [{ width: 390, height: 700 }, { width: 1440, height: 900 }]) {
  for (const position of [{ x: -100, y: -50 }, { x: 9999, y: 9999 }, { x: 100, y: 100 }]) {
    const geometry = fitWindowToViewport({ position, size: { width: 1200, height: 800 } }, viewport);
    assert(geometry.position.x >= 12 && geometry.position.y >= 12);
    assert(geometry.position.x + geometry.size.width <= viewport.width - 12);
    assert(geometry.position.y + geometry.size.height <= viewport.height - 12);
    assert.deepEqual(fitWindowToViewport(geometry, viewport), geometry, 'Fit is stable and never loops.');
  }
}
const ordinary = { position: { x: 100, y: 100 }, size: { width: 800, height: 600 } };
assert.deepEqual(fitWindowToViewport(ordinary, { width: 1440, height: 1000 }), ordinary);
{
  // A window that opens stays clear of the dock of minimized windows; a very low screen keeps a usable height.
  const place = (height: number, dock: string) => { Object.assign(globalThis, {
    window: { innerWidth: 1024, innerHeight: height, getComputedStyle: () => ({ getPropertyValue: () => '' }) },
    document: { documentElement: { style: { getPropertyValue: (name: string) => name === '--ge-dock-room' ? dock : '' } } },
  }); return openingArea(); };
  const area = place(720, '66px'), opened = fitWindowToViewport({ position: { x: 0, y: 0 }, size: { width: 1100, height: 760 } }, area);
  assert.equal(area.height, 654); assert(opened.position.y + opened.size.height <= 654 - 12);
  assert.equal(place(720, '').height, 720); assert.equal(place(340, '66px').height, 320);
  Reflect.deleteProperty(globalThis, 'window'); Reflect.deleteProperty(globalThis, 'document');
}
console.log('All host geometry stays reachable without changing ordinary window sizes.');

for(const width of [390,740,1440,1601]){
 const viewport={width,height:900},left=tileWindowToViewport('left',viewport),right=tileWindowToViewport('right',viewport);
 assert.equal(left.position.x,0);assert.equal(left.position.y,0);assert.equal(right.position.y,0);
 assert.equal(left.size.width+left.position.x,right.position.x,'No overlap or gap at seam.');
 assert.equal(right.position.x+right.size.width,width);assert.equal(left.size.height,viewport.height);assert.equal(right.size.height,viewport.height);
 assert.ok(Math.abs(left.size.width-right.size.width)<=1,'Odd viewport shares the remaining pixel exactly.');
}
