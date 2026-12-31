import assert from 'node:assert/strict';
import {contourInterval,contourLevels} from '../src/features/world-map/runtime/contours';

/** Elevation contours: round intervals, lines where the height crosses a level, none at sea or on flat ground. */
assert.equal(contourInterval(0,120),10);assert.equal(contourInterval(0,1300),100);assert.equal(contourInterval(-50,4800),500);
// A cone 0..1000 m on a 21x21 grid: closed rings at each level, every fifth major, crossings between their samples.
const size=21,metres=new Int16Array(size*size);
for(let row=0;row<size;row++)for(let column=0;column<size;column++)metres[row*size+column]=Math.max(0,Math.round(1000-Math.hypot(row-10,column-10)*100));
const levels=contourLevels({west:10,south:40,east:12,north:42,columns:size,rows:size,metres,missing:-32768});
assert.deepEqual(levels.map(level=>level.metres),[100,200,300,400,500,600,700,800,900,1000].filter(level=>level<1000));
assert.deepEqual(levels.filter(level=>level.major).map(level=>level.metres),[500]);
for(const level of levels)for(const segment of level.segments){assert.equal(segment.length,4);assert.ok(segment[0]>=10&&segment[0]<=12&&segment[1]>=40&&segment[1]<=42);}
// The 500 m ring sits about 5 cells from the centre (0.5 degrees).
const ring=levels.find(level=>level.metres===500)!.segments.flatMap(segment=>[Math.hypot(segment[0]-11,segment[1]-41)]);
assert.ok(ring.every(distance=>Math.abs(distance-0.5)<0.08),'the line follows the measured height');
// Sea, flat ground and missing tiles give nothing.
assert.deepEqual(contourLevels({west:0,south:0,east:1,north:1,columns:3,rows:3,metres:new Int16Array(9).fill(-20)}),[]);
assert.deepEqual(contourLevels({west:0,south:0,east:1,north:1,columns:3,rows:3,metres:new Int16Array(9).fill(-32768),missing:-32768}),[]);
console.log('contours: ok');
import {depthLevels} from '../src/features/world-map/runtime/contours';
// Depth: a bowl from 0 to -3,000 m gives rings at round depths, none on land; land alone gives no depth lines.
const bowl=new Int16Array(size*size);
for(let row=0;row<size;row++)for(let column=0;column<size;column++)bowl[row*size+column]=Math.min(0,Math.round(-3000+Math.hypot(row-10,column-10)*300));
const depths=depthLevels({west:10,south:40,east:12,north:42,columns:size,rows:size,metres:bowl,missing:-32768});
// A 3,000 m range takes a 250 m interval (12 levels, within the 14 target); the deepest point itself is not a line.
assert.deepEqual(depths.map(level=>level.metres),[-250,-500,-750,-1000,-1250,-1500,-1750,-2000,-2250,-2500,-2750]);
assert.deepEqual(depths.filter(level=>level.major).map(level=>level.metres),[-1250,-2500]);
assert.deepEqual(depthLevels({west:0,south:0,east:1,north:1,columns:3,rows:3,metres:new Int16Array(9).fill(300)}),[]);
console.log('depth contours: ok');
