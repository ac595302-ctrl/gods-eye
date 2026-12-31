/** Back-to-front order for translucent Gaussian splats. Blending "over" needs the farthest splat drawn
 * first; a counting sort on quantised view depth costs O(n) (about 1 ms for 50,000 splats), so it runs
 * only when the camera has actually moved. */
const BINS=4096;

/** Writes `members` into `out`, farthest first. `view` is a column-major model-view matrix (Three.js
 * `elements`); depth is the view-space distance along -Z. Returns false when there is nothing to sort. */
export function sortSplatsBackToFront(positions:Float32Array,members:Uint32Array,count:number,view:ArrayLike<number>,out:Uint32Array,scratch:{depth?:Float32Array;bins?:Uint32Array}={}){
 if(count<=0)return false;
 const depth=scratch.depth&&scratch.depth.length>=count?scratch.depth:(scratch.depth=new Float32Array(Math.max(count,1024)));
 const bins=scratch.bins||(scratch.bins=new Uint32Array(BINS+1));
 // Row 2 of the model-view matrix gives view z; distance in front of the camera is -z.
 const zx=view[2],zy=view[6],zz=view[10],zw=view[14];
 let near=Infinity,far=-Infinity;
 for(let k=0;k<count;k++){const at=members[k]*3,d=-(zx*positions[at]+zy*positions[at+1]+zz*positions[at+2]+zw);depth[k]=d;if(d<near)near=d;if(d>far)far=d;}
 bins.fill(0);
 const span=far-near,scale=span>1e-9?(BINS-1)/span:0;
 // Bin 0 holds the farthest splats so that a running sum gives each one its place from the start.
 for(let k=0;k<count;k++)bins[1+Math.min(BINS-1,Math.floor((far-depth[k])*scale))]++;
 for(let b=1;b<=BINS;b++)bins[b]+=bins[b-1];
 for(let k=0;k<count;k++){const b=Math.min(BINS-1,Math.floor((far-depth[k])*scale));out[bins[b]++]=members[k];}
 return true;
}

/** True when the view transform differs enough to change the order (rotation or a translation that is
 * large relative to the scene). Compares the depth row only: that is all the order depends on. */
export function depthRowChanged(previous:Float32Array,view:ArrayLike<number>,tolerance=1e-4){
 let changed=false;
 for(const [slot,index] of [[0,2],[1,6],[2,10],[3,14]] as const){if(Math.abs(previous[slot]-view[index])>tolerance*(slot===3?Math.max(1,Math.abs(view[index])):1))changed=true;previous[slot]=view[index];}
 return changed;
}
