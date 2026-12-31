import assert from 'node:assert/strict';
import {captureNodeScene,createSplatSampler,subjectFrame} from '../src/components/nodeEngine/splat/sampleCapture';
import {validateNodeScene} from '../src/components/nodeEngine/nodeScene';
import {captureSplatLimit,covariance,fromHalf,shColor,SH_C0,toHalf,TEXTURE_WIDTH} from '../src/components/nodeEngine/splat/gaussianData';
import zlib from 'node:zlib';

// SYNTHETIC captures written in memory: a 3D Gaussian PLY and the 32-byte .splat layout, streamed in uneven chunks.
const near=(a:number,b:number,tolerance=1e-4,message='')=>assert.ok(Math.abs(a-b)<=tolerance,`${message} ${a} vs ${b}`);
const props=['x','y','z','nx','ny','nz','f_dc_0','f_dc_1','f_dc_2','opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3'];
function ply(count:number,splat:(i:number)=>number[]){
 const header=`ply\nformat binary_little_endian 1.0\nelement vertex ${count}\n${props.map(p=>`property float ${p}`).join('\n')}\nend_header\n`;
 const head=new TextEncoder().encode(header),bytes=new Uint8Array(head.length+count*props.length*4),view=new DataView(bytes.buffer);
 bytes.set(head);for(let i=0;i<count;i++)splat(i).forEach((v,k)=>view.setFloat32(head.length+(i*props.length+k)*4,v,true));
 return bytes;
}
const feed=(bytes:Uint8Array,sampler:ReturnType<typeof createSplatSampler>,sizes=[7,100,3,4096,1,65536])=>{let at=0,k=0;while(at<bytes.length){const n=sizes[k++%sizes.length];sampler.push(bytes.subarray(at,at+n));at+=n;}return sampler.finish();};

// One splat, worked by hand: grey base colour, opacity logit 0, scales e^-2, e^-2, e^-5, identity rotation.
const one=feed(ply(1,()=>[1,2,3,0,0,0,0,0,0,0,-2,-2,-5,1,0,0,0]),createSplatSampler('ply',0,'y-up'));
assert.equal(one.drawn,1);assert.deepEqual([...one.positions],[1,2,3]);
near(one.tints[0],Math.pow((0.5+0.055)/1.055,2.4),1e-5,'sRGB 0.5 to linear');near(one.alpha[0],.5);
near(one.radius[0],3*Math.exp(-2),1e-6,'three standard deviations of the two wide axes');near(one.aspect[0],Math.exp(-3),1e-6);
assert.deepEqual([...one.normals],[0,0,1],'the flattest axis is the normal');

// A quarter turn about X (w=cos45, x=sin45) carries the thin Z axis to -Y; z-up orientation turns Z to Y.
const turned=feed(ply(1,()=>[0,0,1,0,0,0,0,0,0,3,-1,-1,-4,Math.SQRT1_2,Math.SQRT1_2,0,0]),createSplatSampler('ply',0,'z-up'));
near(turned.normals[0],0);near(turned.normals[1],0);near(turned.normals[2],1,1e-5,'rotated normal, then oriented');
assert.deepEqual([...turned.positions].map(v=>Math.round(v*1e6)/1e6+0),[0,1,0],'z-up capture stands upright');

// 10,000 splats with a 2,500 limit keep every 4th, evenly; invisible and broken splats are skipped.
const many=feed(ply(10000,i=>[i,0,0,0,0,0,0,0,0,i===8?-20:0,-2,-2,-5,1,0,0,0]),createSplatSampler('ply',0,'y-up',2500));
assert.equal(many.step,4);assert.equal(many.total,10000);assert.equal(many.drawn,2499,'the transparent 9th splat (index 8) is not drawn');
assert.equal(many.positions[3],4);assert.equal(many.positions[6],12);

// The 32-byte .splat layout.
const splat=new Uint8Array(64),view=new DataView(splat.buffer);
for(let i=0;i<2;i++){const b=i*32;view.setFloat32(b,i,true);view.setFloat32(b+12,.1,true);view.setFloat32(b+16,.1,true);view.setFloat32(b+20,.01,true);splat.set([255,0,0,255],b+24);splat.set([255,128,128,128],b+28);}
const s=feed(splat,createSplatSampler('splat',64,'y-up'),[5,40,19]);
assert.equal(s.drawn,2);near(s.tints[0],1);near(s.tints[1],0);near(s.alpha[0],1);near(s.radius[0],.3,1e-6);

assert.throws(()=>{const t=createSplatSampler('ply',0,'y-up');t.push(ply(10,()=>Array(17).fill(0)).subarray(0,500));t.finish();},/ended after/,'a truncated file is refused, not drawn partly');
assert.throws(()=>feed(new TextEncoder().encode('ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nend_header\n'),createSplatSampler('ply',0,'y-up')),/binary little-endian/);

// The scene: fitted like a construct, then placed; sizes scale with positions.
const scene=captureNodeScene({originalId:'00000000-0000-4000-8000-000000000001',name:'room.ply',format:'ply',splatCount:10000},many,{offset:[1,0,0],scale:2,label:'Room'});
assert.deepEqual(validateNodeScene(scene),[]);
const xs=[...scene.formations[0].positions].filter((_,k)=>k%3===0);
// The frame fits the central 90% on each axis (5th to 95th percentile). The 2,500 kept splats sit at x = 0, 4, ..., 9996,
// so the box runs from the 125th (x=500) to the 2,375th (x=9500): the full width is 9996 × 2.4 × 2 / 9000.
near(Math.max(...xs)-Math.min(...xs),9996*2.4*2/9000,1e-3,'subject reach times construct scale');// The box centre (x=5000) is placed on the offset; the drawn extremes' midpoint (4998) sits 2 units of 4.8/9000 to its left.
near((Math.max(...xs)+Math.min(...xs))/2,1-2*2.4*2/9000,1e-4,'box centre on the offset');
near(scene.cloud!.splat!.radius[0],many.radius[0]*2.4/9000*2,1e-6,'sizes scale with the subject frame');
assert.equal(scene.groups![0].material,'capture');assert.equal(scene.cloud!.parts[0].ref.kind,'observation');

// Full Gaussians (22 Nov). Covariance: identity rotation keeps the axes; a quarter turn about X swaps y and z.
const cov=covariance([1,2,3],1,0,0,0);[1,0,0,4,0,9].forEach((v,k)=>near(cov[k],v,1e-9,'axis-aligned covariance'));
const cx=covariance([1,2,3],Math.SQRT1_2,Math.SQRT1_2,0,0);[1,0,0,9,0,4].forEach((v,k)=>near(cx[k],v,1e-9,'quarter turn about X'));
for(const v of [0,1,-2.5,0.333,65504,1e-5,-0.0001])near(fromHalf(toHalf(v)),v,Math.max(Math.abs(v)*1e-3,6e-8),'half round trip '+v);
assert.equal(fromHalf(toHalf(1e9)),65504,'overflow saturates');
assert.equal(captureSplatLimit(3),Math.floor(256*1024*1024/160));assert.equal(captureSplatLimit(0),2_000_000);assert.ok(captureSplatLimit(3,4)<captureSplatLimit(3,16),'less device memory, fewer splats');

// Degree-1 PLY: f_rest is channel-major in the file (r0 r1 r2 g0 g1 g2 b0 b1 b2) and packed as [coefficient][channel].
const shProps=[...props,...Array.from({length:9},(_,i)=>'f_rest_'+i)];
const shHead=new TextEncoder().encode(`ply\nformat binary_little_endian 1.0\nelement vertex 1\n${shProps.map(p=>`property float ${p}`).join('\n')}\nend_header\n`);
const shBytes=new Uint8Array(shHead.length+shProps.length*4),shView=new DataView(shBytes.buffer);shBytes.set(shHead);
[1,2,3,0,0,1,0.2,-0.2,0,2,-2,-2,-5,1,0,0,0,.1,.2,.3,.4,.5,.6,.7,.8,.9].forEach((v,k)=>shView.setFloat32(shHead.length+k*4,v,true));
const withSh=feed(shBytes,createSplatSampler('ply',0,'y-up'));const g=withSh.gaussians!;
assert.equal(g.shDegree,1);assert.equal(g.count,1);assert.deepEqual([...g.centers],[1,2,3]);
near(g.main[3],1/(1+Math.exp(-2)),1e-6,'opacity');[Math.exp(-4),0,0,Math.exp(-4),0,Math.exp(-10)].forEach((v,k)=>near(g.main[4+k],v,1e-9,'covariance texels'));
near(g.main[12],0.5+SH_C0*0.2,1e-6,'base colour, unclamped');near(g.main[13],0.5-SH_C0*0.2,1e-6);
assert.deepEqual([...g.sh.slice(0,9)].map(h=>Math.round(fromHalf(h)*1000)/1000),[.1,.4,.7,.2,.5,.8,.3,.6,.9],'[coefficient][channel]');
// Seen along +Z, degree 1 adds C1·(rest of the z-coefficient), per channel.
const rest=[...g.sh.slice(0,9)].map(fromHalf),seen=shColor([.5,.5,.5],rest,1,[0,0,1]);
[.5+0.4886025119029199*.2,.5+0.4886025119029199*.5,.5+0.4886025119029199*.8].forEach((v,c)=>near(seen[c],v,2e-3,'view-dependent colour'));
assert.equal(g.mainRows,1);assert.equal(g.main.length,TEXTURE_WIDTH*4);

// .spz (Niantic), versions 2 and 3, degree 1, gzip-decoded as the worker does, fed in uneven chunks.
function spz(version:2|3){
 const n=2,head=new Uint8Array(16),view=new DataView(head.buffer);view.setUint32(0,0x5053474e,true);view.setUint32(4,version,true);view.setUint32(8,n,true);head[12]=1;head[13]=12;
 const fixed=(v:number)=>{const i=Math.round(v*4096)&0xffffff;return [i&255,(i>>8)&255,(i>>16)&255];};
 const positions=[...fixed(1),...fixed(-2),...fixed(0.5),...fixed(0),...fixed(0),...fixed(0)];
 const alphas=[255,128],colors=[Math.round((0.15*1+0.5)*255),128,128,128,128,128],scales=[(Math.log(0.1)+10)*16,(Math.log(0.1)+10)*16,(Math.log(0.01)+10)*16,160,160,160].map(Math.round);
 // Identity rotation: v2 stores x,y,z = 0 as 127.5 → 128 (≈0); v3 stores largest = w (index 3) with zero magnitudes.
 const rotations=version===2?[128,128,128,128,128,128]:[0,0,0,0xc0,0,0,0,0xc0];
 const sh=[...Array(9)].map((_,i)=>128+i*8).concat(Array(9).fill(128));
 return new Uint8Array([...head,...positions,...alphas,...colors,...scales,...rotations,...sh]);
}
for(const version of [2,3] as const){
 const raw=spz(version),decoded=new Uint8Array(await new Response(new Blob([zlib.gzipSync(raw)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
 assert.deepEqual([...decoded],[...raw],'gzip round trip');
 const out=feed(decoded,createSplatSampler('spz',0,'y-up'),[3,17,1,9,40]);const sg=out.gaussians!;
 assert.equal(out.format,'spz');assert.equal(out.drawn,2);assert.equal(sg.shDegree,1);
 near(sg.centers[0],1,1/4096);near(sg.centers[1],-2,1/4096);near(sg.centers[2],.5,1/4096);
 near(sg.main[3],1,1e-6,'opacity byte 255');near(sg.main[16+3],128/255,1e-6);
 near(sg.main[12],0.5+SH_C0*((Math.round((0.15+0.5)*255)/255-.5)/.15),1e-6,'DC colour');
 near(sg.main[4],0.01,4e-4,'scale e^(byte/16-10) squared, identity rotation (v'+version+')');near(sg.main[9],1e-4,5e-6,'scale quantized to 1/16 in log space');near(sg.main[5],0,1e-3);
 assert.deepEqual([...sg.sh.slice(0,3)].map(h=>Math.round(fromHalf(h)*1000)/1000),[0,.063,.125],'SH (byte-128)/128 as [coefficient][channel]');
}
assert.throws(()=>{const t=createSplatSampler('spz',0,'y-up');t.push(spz(2).subarray(0,40));t.finish();},/ended inside its data/);
console.log('Splat captures sample evenly, decode exactly and place like a construct; full Gaussians, SH and .spz decode exactly.');

// A real capture keeps a sparse shell of distant splats: 980 splats in a unit-wide cluster and 20 at x=1000 are framed on
// the cluster (full bounds would shrink it to a dot about 1/1000 of the view).
{const cluster=Array.from({length:1000},(_,i)=>i<980?[(i%98)/97,((i*7)%98)/97,((i*13)%98)/97]:[1000,0,0]).flat();
 const frame=subjectFrame(cluster);
 const span=2.4/frame.scale;assert.ok(span>.85&&span<1.01,`subject span ${span} is the unit cluster (5th-95th percentile), not the 1000-unit outliers`);near(frame.centre[0],.5,.05);
 const sparse=subjectFrame([0,0,0,10,0,0]);near(2.4/sparse.scale,10,1e-9,'too few splats fall back to the full bounds');}
