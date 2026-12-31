/** Back-to-front order for one capture's splats, off the main thread, so orbiting a capture of a million splats does
 * not stall drawing. The page sends the view's depth row (model-view row 2) whenever it moves; the reply is the order as
 * float indices for the instanced attribute. A 65,536-bin counting sort: O(n), stable within a bin. */
let centers:Float32Array|null=null,depth:Float32Array|null=null,bins:Uint32Array|null=null;
const BINS=65536;
const post=(message:unknown,transfer:ArrayBuffer[]=[])=>(self as unknown as Worker).postMessage(message,transfer);
self.onmessage=(event:MessageEvent<{type:'init';centers:Float32Array}|{type:'sort';row:[number,number,number,number];id:number;out?:Float32Array}>)=>{
 const data=event.data;
 if(data.type==='init'){centers=data.centers;depth=new Float32Array(centers.length/3);bins=new Uint32Array(BINS+1);return;}
 if(!centers||!depth||!bins)return;
 const n=depth.length,[zx,zy,zz,zw]=data.row,out=data.out&&data.out.length===n?data.out:new Float32Array(n);
 let near=Infinity,far=-Infinity;
 for(let k=0;k<n;k++){const at=k*3,d=-(zx*centers[at]+zy*centers[at+1]+zz*centers[at+2]+zw);depth[k]=d;if(d<near)near=d;if(d>far)far=d;}
 bins.fill(0);const span=far-near,scale=span>1e-12?(BINS-1)/span:0;
 for(let k=0;k<n;k++)bins[1+Math.min(BINS-1,Math.floor((far-depth[k])*scale))]++;
 for(let b=1;b<=BINS;b++)bins[b]+=bins[b-1];
 for(let k=0;k<n;k++){const b=Math.min(BINS-1,Math.floor((far-depth[k])*scale));out[bins[b]++]=k;}
 post({type:'order',id:data.id,order:out},[out.buffer as ArrayBuffer]);
};
