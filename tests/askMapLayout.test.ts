import assert from 'node:assert/strict';
import { ASK_MAP_DEFAULT_WIDTH, askMapLayout } from '../src/features/world-map/ui/askMapLayout';
const desktop=askMapLayout(1440,900,344,1064,560,false);
assert.equal(desktop.narrow,false);
assert.equal(desktop.left,720);
assert.ok(desktop.left-desktop.width/2>344);
assert.ok(desktop.left+desktop.width/2<1064);
const expanded=askMapLayout(1440,900,344,1064,560,true);
assert.ok(expanded.left-expanded.width/2>=356);
assert.ok(expanded.left+expanded.width/2<=1052);
// A right-side live feed must not pull research toward the empty lane's center.
const rightFeed=askMapLayout(1766,1000,0,1340,560,false);
assert.equal(rightFeed.left,883);
assert.equal(rightFeed.width,560);
// When space is tight, only the panel moves enough to clear the live feed.
const tight=askMapLayout(1000,900,0,624,560,false);
assert.equal(tight.left,332);
assert.equal(tight.left+tight.width/2,612);
const mobile=askMapLayout(390,780,344,14,560,false);
assert.equal(mobile.narrow,true);assert.equal(mobile.width,366);
assert.equal(mobile.left,195);assert.equal(mobile.height,520);
assert.equal(askMapLayout(0,0,0,0,560,false).width,0);

const landscape=askMapLayout(1600,900,0,1200,ASK_MAP_DEFAULT_WIDTH,false);
assert.equal(landscape.width,740);
assert.equal(landscape.height,380);
assert.ok(landscape.width>landscape.height*1.8);
assert.ok(landscape.height<900*.45);
const large=askMapLayout(1600,900,0,1200,ASK_MAP_DEFAULT_WIDTH,true);
assert.equal(large.height,760);
assert.ok(large.height>landscape.height);
// Short windows and collision-constrained docks stay inside the viewport.
for(const width of [0,260,390,740,1000,1600]) for(const height of [0,100,320,600,900]) for(const expanded of [false,true]) {
  const frame=askMapLayout(width,height,0,width,ASK_MAP_DEFAULT_WIDTH,expanded);
  assert.ok(frame.width>=0&&frame.width<=Math.max(0,width-24));
  assert.ok(frame.height>=0&&frame.height<=Math.max(0,height-100));
}
console.log('Ask Map free-lane layout contracts passed');
