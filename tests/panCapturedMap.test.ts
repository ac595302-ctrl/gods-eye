import assert from 'node:assert/strict';
import {panCapturedMap,capturedMapWrappedX} from '../src/features/world-map/runtime/panCapturedMap';
const frame={left:200,top:100,width:200,height:100},pixels={width:800,height:400};
assert.deepEqual(panCapturedMap(frame,80,40,pixels),{x:280,y:140},'Content follows the drag in screen space');
assert.deepEqual(panCapturedMap(frame,0,10000,pixels),{x:300,y:50});assert.deepEqual(panCapturedMap(frame,0,-10000,pixels),{x:300,y:310});
assert.equal(panCapturedMap(frame,10000,0,pixels).x,680,'Longitude wraps without blank horizontal edges');
assert.equal(capturedMapWrappedX(710,10),-10);assert.equal(capturedMapWrappedX(5,710),725);assert.equal(capturedMapWrappedX(350,360),350);
assert.equal(panCapturedMap({left:-12,top:-12,width:744,height:384},0,10000,{width:1000,height:500}).y,180,'A whole-world vertical fit does not expose blank polar space');
console.log('Captured map drag direction, latitude bounds and dateline wrapping preserve geographic coordinates.');
