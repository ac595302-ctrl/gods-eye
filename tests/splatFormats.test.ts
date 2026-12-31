import assert from 'node:assert/strict';
import {readPlyHeader,readSplatHeader,readSpzHeader,splatFormatOf} from '../src/components/nodeEngine/splat/splatFormats';
// Plan A1 parsers: a 3-splat file per format, written by hand here, with positions chosen in the test.
const positions:Array<[number,number,number]>=[[1,2,3],[-4,0.5,6],[0.25,-7,-1]];
const expectBounds=(header:{bounds?:{min:number[];max:number[]}},tolerance=1e-6)=>{
 const min=[-4,-7,-1],max=[1,2,6];
 header.bounds!.min.forEach((value,axis)=>assert.ok(Math.abs(value-min[axis])<=tolerance,`min ${axis}: ${value}`));
 header.bounds!.max.forEach((value,axis)=>assert.ok(Math.abs(value-max[axis])<=tolerance,`max ${axis}: ${value}`));
};
assert.equal(splatFormatOf('Room.PLY'),'ply');assert.equal(splatFormatOf('a.splat'),'splat');assert.equal(splatFormatOf('b.spz'),'spz');assert.equal(splatFormatOf('c.obj'),null);

// .ply: 3D Gaussian layout with 45 spherical-harmonic rest coefficients (degree 3).
{const props=['x','y','z','nx','ny','nz','f_dc_0','f_dc_1','f_dc_2',...Array.from({length:45},(_,i)=>'f_rest_'+i),'opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3'];
 const header=`ply\nformat binary_little_endian 1.0\nelement vertex 3\n${props.map(name=>'property float '+name).join('\n')}\nend_header\n`;
 const head=Buffer.from(header,'latin1'),body=Buffer.alloc(3*props.length*4);
 positions.forEach((p,i)=>p.forEach((value,axis)=>body.writeFloatLE(value,(i*props.length+axis)*4)));
 const file=new Uint8Array(Buffer.concat([head,body]));
 const read=readPlyHeader(file);
 assert.equal(read.count,3);assert.equal(read.bytesPerSplat,props.length*4);assert.equal(read.shDegree,3);assert.equal(read.sampled,3);expectBounds(read);
 assert.equal(props.length*4,248,'a standard 3D Gaussian .ply carries 248 bytes per splat');
 assert.throws(()=>readPlyHeader(file.subarray(0,file.length-10),file.length-10),/shorter than its 3 declared splats/);
 assert.throws(()=>readPlyHeader(new Uint8Array(Buffer.from('ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nend_header\n'))),/binary little-endian/);
 assert.throws(()=>readPlyHeader(new Uint8Array(Buffer.from('solid stl'))),/PLY header/);}

// .splat: 32 bytes per splat.
{const file=Buffer.alloc(3*32);positions.forEach((p,i)=>p.forEach((value,axis)=>file.writeFloatLE(value,i*32+axis*4)));
 const read=readSplatHeader(new Uint8Array(file));assert.equal(read.count,3);assert.equal(read.bytesPerSplat,32);expectBounds(read);
 assert.throws(()=>readSplatHeader(new Uint8Array(33)),/whole number of 32-byte/);}

// .spz (decompressed): NGSP header, 24-bit fixed-point positions with 12 fractional bits.
{const bits=12,file=Buffer.alloc(16+3*9);file.writeUInt32LE(0x5053474e,0);file.writeUInt32LE(2,4);file.writeUInt32LE(3,8);file[12]=0;file[13]=bits;
 positions.forEach((p,i)=>p.forEach((value,axis)=>{let v=Math.round(value*(1<<bits));if(v<0)v+=1<<24;const at=16+i*9+axis*3;file[at]=v&255;file[at+1]=(v>>8)&255;file[at+2]=(v>>16)&255;}));
 const read=readSpzHeader(new Uint8Array(file));assert.equal(read.count,3);assert.equal(read.shDegree,0);expectBounds(read,1/(1<<bits));
 const wrong=Buffer.from(file);wrong.writeUInt32LE(1,0);assert.throws(()=>readSpzHeader(new Uint8Array(wrong)),/NGSP/);}
console.log('splatFormats ok');

// Capture record (A1 step 2): refers to the original by id and hash; orientation is a rotation into the app's Y-up frame.
{const {splatCaptureSchema,orientPosition,orientedBounds}=await import('../src/components/nodeEngine/splat/splatCapture');
 const capture=splatCaptureSchema.parse({originalId:'0b6f2a36-6c3c-4a51-9d1b-2f6f4c1e8a10',sha256:'a'.repeat(64),bytes:900_000_000,name:'Room.ply',format:'ply',splatCount:3_600_000,bounds:{min:[-2,-1,0],max:[2,1,3]}});
 assert.equal(capture.orient,'y-up','default orientation');
 assert.throws(()=>splatCaptureSchema.parse({...capture,bytes:3*1024**3}),'over the large-original limit');
 assert.throws(()=>splatCaptureSchema.parse({...capture,extra:true}),'strict: no stray fields such as copied bytes');
 assert.deepEqual(orientPosition([1,2,3],'z-up'),[1,3,-2]);assert.deepEqual(orientPosition([1,2,3],'y-down'),[1,-2,-3]);
 const det=(a:number[],b:number[],c:number[])=>a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]);
 for(const orient of ['z-up','y-down'] as const)assert.equal(det(orientPosition([1,0,0],orient),orientPosition([0,1,0],orient),orientPosition([0,0,1],orient)),1,`${orient} is a rotation, not a mirror`);
 assert.deepEqual(orientedBounds({...capture,orient:'z-up'}),{min:[-2,0,-1],max:[2,3,1]});
 console.log('splatCapture ok');}
