import assert from 'node:assert/strict';
import {MAP_THEMES} from '../src/features/world-map/ui/mapThemes';

/** Each look keeps its line layers apart: plate boundaries and subduction zones never share a colour with the look's
 * contours, depth lines, cables or border lines (a fixed amber plate colour matched the Ops contours, 29 Nov 2026).
 * Ops plates also stay off white, which the hybrid map uses for its own borders (seen natively on nov28m). */
const near=(a:string,b:string)=>{const rgb=(hex:string)=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));const [x,y]=[rgb(a),rgb(b)];return Math.hypot(x[0]-y[0],x[1]-y[1],x[2]-y[2])<60;};
for(const theme of MAP_THEMES){
 const {plate,subduction,contour,depth,cable,line}=theme.palette;
 for(const [name,colour] of [['plate',plate],['subduction',subduction]] as const){
  assert.match(colour,/^#[0-9a-f]{6}$/,`${theme.id} ${name} is a hex colour`);
  for(const [other,value] of [['contour',contour],['depth',depth],['cable',cable],['border line',line]] as const)assert.ok(!near(colour,value),`${theme.id}: ${name} ${colour} is too close to ${other} ${value}`);
 }
 assert.ok(!near(plate,subduction),`${theme.id}: plate boundaries and subduction zones differ`);
}
const ops=MAP_THEMES.find(theme=>theme.id==='ops')!.palette;
assert.ok(!near(ops.plate,'#ffffff')&&!near(ops.plate,'#e8eef0'),'Ops plate boundaries are not white like the map\'s own borders');
console.log('worldMapLookPalettes: ok');
