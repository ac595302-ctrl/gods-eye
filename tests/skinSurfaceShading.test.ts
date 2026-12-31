import assert from 'node:assert/strict';
import {occlusionJob} from '../src/components/nodeEngine/surfaceOcclusion';

// Owner, 25 Nov 2026: the saved portrait had blotchy skin and a line across the chin. The face rules ask for skin
// volumes that overlap their neighbour by 5 to 10 percent; the shading bake counted the neighbour's surface, just
// outside this one near the join, as something in front of it, so every join got a dark ring. Two overlapping tubes
// stand in for a jaw and a neck: the lower one's rim sits a little outside the upper one.
const spacing=.05,positions:number[]=[],normals:number[]=[],parts:number[]=[];
const tube=(part:number,radius:number,from:number,to:number,inside?:(y:number,r:number)=>boolean)=>{
  for(let y=from;y<=to+1e-9;y+=spacing*.8)for(let a=0;a<Math.PI*2;a+=spacing/radius){
    if(inside?.(y,radius))continue; // interior culling: the part of a surface hidden inside the other volume
    positions.push(Math.cos(a)*radius,y,Math.sin(a)*radius);normals.push(Math.cos(a),0,Math.sin(a));parts.push(part);
  }
};
tube(0,1,0,1,(y)=>y>=.9);                      // jaw; its top (y .9 to 1) lies inside the neck and is culled
tube(1,1.03,.9,2);                             // neck, overlapping the jaw from y .9 to 1, a little outside it
const count=parts.length,joined=new Uint32Array(count).fill(7);
const bake=(surfaceOf?:Uint32Array)=>{const job=occlusionJob(positions,normals,0,count,spacing,.55,parts,surfaceOf);job.step(Infinity);return job.result;};
const nearJoin=(light:Float32Array)=>Math.min(...[...light].filter((_,i)=>parts[i]===0&&positions[i*3+1]>.8&&positions[i*3+1]<.9));
const away=(light:Float32Array)=>Math.min(...[...light].filter((_,i)=>parts[i]===0&&positions[i*3+1]>.2&&positions[i*3+1]<.6));

const separate=bake(),skin=bake(joined);
assert.ok(away(separate)>.99,'an open stretch of skin is not darkened');
assert.ok(nearJoin(separate)<.95,`separate parts: the join gets a dark ring (${nearJoin(separate).toFixed(3)})`);
assert.ok(nearJoin(skin)>.99,`one skin surface: no ring at the join (${nearJoin(skin).toFixed(3)})`);

// A real crease still shades: a finger-like part turned across the skin (normals facing other ways) keeps occluding.
const crease=occlusionJob([0,0,0,0,.04,.04,.02,.03,.05,0,.05,0,.03,.04,0,-.01,.03,.04,.01,.02,.04,.02,.01,.05],
  [0,0,1,0,-1,0,0,-1,0,0,-1,0,0,-1,0,0,-1,0,0,-1,0,0,-1,0],0,8,.02,.55,new Uint32Array([0,1,1,1,1,1,1,1]),new Uint32Array(8).fill(7));
crease.step(Infinity);
assert.ok(crease.result[0]<.95,'a surface facing another way still occludes, even within one skin surface');
console.log('Skin parts shade as one surface: overlap joins leave no dark ring, real creases still shade.');
