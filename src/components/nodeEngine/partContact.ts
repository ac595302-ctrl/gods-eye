/** Contact check for object constructs. The owner's rule (2 Nov 2026) is no unrequested floating geometry; an outside
 * 3D pipeline (5 Dec 2026) added the matching check: snap each model to its surface, with nothing floating. Parts that
 * touch each other form one piece. A piece floats when it touches no other piece and its lowest point stands above
 * the construct's lowest point (+Y is up, as in the review render sheet).
 *
 * This is a measurement in the model's own units, never an edit. The Build panel names the floating pieces, and a
 * visual review or a refinement sends them to the model, which decides whether each one is meant to float.
 *
 * Bounded: at most `budget` dots are examined. Each part keeps an even prefix of its dots, because parts are stored in
 * dart-throwing order (see neural-map/ui/partLod.ts). Two parts touch when a dot of one lies within about three dot
 * spacings of a dot of the other: a smaller gap is hidden by the dots themselves. A piece enclosed by another part's
 * solid (an engine inside its housing) touches that part. */
/** volume: a soft (Gaussian splat) or emissive part, such as a cloud, mist, smoke, a glow or the sun. It joins the piece
 * it touches, but a piece made only of volumes is not reported: those float by nature. A soft canopy that does not reach
 * its trunk is therefore not reported either; the Build prompt asks for canopies that overlap their branches. */
export type ContactPartKind='body'|'line'|'skip'|'volume';
export type ContactPart={id:string;label:string;kind:ContactPartKind};
export type ContactPartRef={id:string;label:string};
export type FloatingPiece={parts:ContactPartRef[];partCount:number;nodes:number;gap:number;nearest:ContactPartRef};
export type PartContactReport={parts:number;pieces:number;floating:FloatingPiece[];floatingTotal:number;tolerance:number;sampled:boolean};
export type PartContactInput={positions:ArrayLike<number>;partOf:ArrayLike<number>;parts:readonly ContactPart[];
 /** The part whose closed solid holds a point (other than `except`), or −1. The builder answers from its occluders. */
 holder?:(x:number,y:number,z:number,except:number)=>number;
 /** Pairs of node indices joined by a drawn line (stroke segments). Their dots are only the vertices, so the
  * segments are filled in at the bodies' dot spacing before the check. */
 lines?:ArrayLike<number>};

export const CONTACT_BUDGET=200_000;
const MAX_REPORTED=8,MAX_NAMED_PARTS=6,MIN_KEPT=48,SPACING_SAMPLE=256,SPACING_PROBES=16,TOUCH=3,MAX_FILL_PER_SEGMENT=64;
const FORWARD:ReadonlyArray<readonly [number,number,number]>=(()=>{const out:Array<[number,number,number]>=[];
 for(let dz=-1;dz<=1;dz++)for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if(dz>0||(dz===0&&(dy>0||(dy===0&&dx>0))))out.push([dx,dy,dz]);return out;})();

export function measurePartContact({positions,partOf,parts,lines,holder}:PartContactInput,budget=CONTACT_BUDGET):PartContactReport|null{
 const n=partOf.length,P=parts.length;
 const counts=new Int32Array(P);
 for(let i=0;i<n;i++){const p=partOf[i];if(p<P&&parts[p].kind!=='skip')counts[p]++;}
 const eligible:number[]=[];for(let p=0;p<P;p++)if(counts[p])eligible.push(p);
 if(eligible.length<2)return null;
 // Each part's dots, in buffer order.
 const start=new Int32Array(P+1);for(let p=0;p<P;p++)start[p+1]=start[p]+counts[p];
 const members=new Int32Array(start[P]),fill=start.slice(0,P);
 for(let i=0;i<n;i++){const p=partOf[i];if(p<P&&counts[p])members[fill[p]++]=i;}
 // Every part keeps a few dots, fewer when there are very many parts, so the total stays near the budget.
 const ratio=Math.min(1,budget/start[P]),keep=new Int32Array(P),fewest=Math.max(2,Math.min(MIN_KEPT,Math.floor(budget/eligible.length)));
 for(const p of eligible)keep[p]=parts[p].kind==='line'?counts[p]:Math.min(counts[p],Math.max(Math.min(counts[p],fewest),Math.ceil(counts[p]*ratio)));
 const at=(node:number,axis:number)=>positions[node*3+axis];
 const between=(a:number,b:number)=>{const dx=at(a,0)-at(b,0),dy=at(a,1)-at(b,1),dz=at(a,2)-at(b,2);return dx*dx+dy*dy+dz*dz;};

 // Dot spacing per part: the median nearest-neighbour distance among an even prefix, scaled to the kept dots.
 // About four million distance tests in all, however many parts there are.
 const spacing=new Float64Array(P),sampleLimit=Math.max(8,Math.min(SPACING_SAMPLE,Math.floor(4e6/(eligible.length*SPACING_PROBES))));
 for(const p of eligible){
  const sample=Math.min(keep[p],sampleLimit);if(sample<2)continue;
  const probes=Math.min(sample,SPACING_PROBES),found:number[]=[];
  for(let k=0;k<probes;k++){
   const a=members[start[p]+Math.floor(k*sample/probes)];let best=Infinity;
   for(let m=0;m<sample;m++){const b=members[start[p]+m];if(b!==a){const d=between(a,b);if(d<best)best=d;}}
   if(best<Infinity)found.push(Math.sqrt(best));
  }
  found.sort((x,y)=>x-y);const median=found[found.length>>1]||0;
  spacing[p]=parts[p].kind==='line'?median:median*Math.sqrt(sample/keep[p]);
 }
 const bodySpacings=eligible.filter(p=>parts[p].kind==='body'&&spacing[p]>0).map(p=>spacing[p]).sort((x,y)=>x-y);

 // The dots examined: each part's kept prefix, then each line's segments filled in at the bodies' typical spacing.
 const xs:number[]=[],ys:number[]=[],zs:number[]=[],owner:number[]=[];
 const push=(x:number,y:number,z:number,p:number)=>{xs.push(x);ys.push(y);zs.push(z);owner.push(p);};
 for(const p of eligible)for(let k=0;k<keep[p];k++){const node=members[start[p]+k];push(at(node,0),at(node,1),at(node,2),p);}
 let low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<xs.length;i++){const v=[xs[i],ys[i],zs[i]];for(let axis=0;axis<3;axis++){if(v[axis]<low[axis])low[axis]=v[axis];if(v[axis]>high[axis])high[axis]=v[axis];}}
 const diagonal=Math.hypot(high[0]-low[0],high[1]-low[1],high[2]-low[2]);
 if(!(diagonal>0))return null;
 if(lines?.length){
  const step=bodySpacings[bodySpacings.length>>1]||diagonal/200;let room=Math.ceil(budget/4);
  for(let k=0;k+1<lines.length&&room>0;k+=2){
   const a=lines[k],b=lines[k+1],p=partOf[a];
   if(p!==partOf[b]||p>=P||parts[p].kind!=='line')continue;
   const length=Math.sqrt(between(a,b)),extra=Math.min(MAX_FILL_PER_SEGMENT,room,Math.ceil(length/step)-1);
   for(let s=1;s<=extra;s++){const t=s/(extra+1);push(at(a,0)+(at(b,0)-at(a,0))*t,at(a,1)+(at(b,1)-at(a,1))*t,at(a,2)+(at(b,2)-at(a,2))*t,p);}
   if(extra>0){room-=extra;spacing[p]=spacing[p]>0?Math.min(spacing[p],length/(extra+1)):length/(extra+1);}
  }
 }
 const m=xs.length;

 // Touch distance per part, and one grid cell size that holds it (a sparsely sampled part cannot widen it past 1/40
 // of the construct, nor a dense one shrink it below 1/2000).
 const touch=new Float64Array(P),floor=diagonal/2000;
 for(const p of eligible)touch[p]=Math.max(floor,TOUCH*spacing[p]);
 const sorted=eligible.map(p=>touch[p]).sort((x,y)=>x-y);
 const cell=Math.min(diagonal/40,Math.max(floor,sorted[Math.min(sorted.length-1,Math.floor(sorted.length*.9))]));
 const reach=(p:number,q:number)=>{const r=Math.min(cell,Math.max(touch[p],touch[q]));return r*r;};

 // Dots sorted by grid cell. key·m + index stays an exact integer: at most 2001 cells per axis and m ≤ about 250,000.
 const nx=Math.floor((high[0]-low[0])/cell)+1,ny=Math.floor((high[1]-low[1])/cell)+1,nz=Math.floor((high[2]-low[2])/cell)+1;
 const cellOf=(x:number,lowAxis:number,size:number)=>Math.min(size-1,Math.floor((x-lowAxis)/cell));
 const combined=new Float64Array(m);
 for(let i=0;i<m;i++){const key=cellOf(xs[i],low[0],nx)+nx*(cellOf(ys[i],low[1],ny)+ny*cellOf(zs[i],low[2],nz));combined[i]=key*m+i;}
 combined.sort();
 const order=new Int32Array(m),runKey:number[]=[],runStart:number[]=[];
 for(let k=0;k<m;k++){const i=combined[k]%m,key=(combined[k]-i)/m;order[k]=i;if(!runKey.length||runKey[runKey.length-1]!==key){runKey.push(key);runStart.push(k);}}
 runStart.push(m);
 const runOf=new Map<number,number>();runKey.forEach((key,r)=>runOf.set(key,r));
 // A run's single part, or −1 when the cell holds dots of several parts.
 const runPart=runKey.map((_,r)=>{const first=owner[order[runStart[r]]];for(let k=runStart[r]+1;k<runStart[r+1];k++)if(owner[order[k]]!==first)return -1;return first;});

 const parent=Int32Array.from({length:P},(_,p)=>p);
 const find=(p:number):number=>{while(parent[p]!==p){parent[p]=parent[parent[p]];p=parent[p];}return p;};
 const join=(p:number,q:number)=>{const a=find(p),b=find(q);if(a!==b)parent[Math.max(a,b)]=Math.min(a,b);};
 const compare=(from:number,to:number,otherFrom:number,otherTo:number,same:boolean)=>{
  for(let k=from;k<to;k++){const i=order[k],p=owner[i];
   for(let j0=same?k+1:otherFrom;j0<otherTo;j0++){const j=order[j0],q=owner[j];
    if(p===q||find(p)===find(q))continue;
    const dx=xs[i]-xs[j],dy=ys[i]-ys[j],dz=zs[i]-zs[j];if(dx*dx+dy*dy+dz*dz<=reach(p,q))join(p,q);}}
 };
 for(let r=0;r<runKey.length;r++){
  const key=runKey[r],iz=Math.floor(key/(nx*ny)),rest=key-iz*nx*ny,iy=Math.floor(rest/nx),ix=rest-iy*nx;
  if(runPart[r]<0)compare(runStart[r],runStart[r+1],0,runStart[r+1],true);
  for(const [dx,dy,dz] of FORWARD){
   const jx=ix+dx,jy=iy+dy,jz=iz+dz;if(jx<0||jy<0||jz<0||jx>=nx||jy>=ny||jz>=nz)continue;
   const other=runOf.get(jx+nx*(jy+ny*jz));if(other===undefined)continue;
   if(runPart[r]>=0&&runPart[other]>=0&&find(runPart[r])===find(runPart[other]))continue;
   compare(runStart[r],runStart[r+1],runStart[other],runStart[other+1],false);
  }
 }

 // A piece enclosed by another part's solid touches that part: most of a dozen of its dots lie inside it.
 if(holder){
  const dotsOf=new Map<number,number[]>();for(let i=0;i<m;i++){const root=find(owner[i]);let list=dotsOf.get(root);if(!list)dotsOf.set(root,list=[]);list.push(i);}
  const largest=[...dotsOf].sort((a,b)=>b[1].length-a[1].length)[0]?.[0];
  for(const [root,dots] of [...dotsOf].slice(0,2000)){
   if(root===largest)continue;
   const probes=dots.length<=12?dots:Array.from({length:12},(_,k)=>dots[Math.floor(k*dots.length/12)]);
   let held=0,by=-1;
   for(const i of probes){const q=holder(xs[i],ys[i],zs[i],owner[i]);if(q>=0&&q<P&&counts[q]&&find(q)!==root){held++;if(by<0)by=q;}}
   if(by>=0&&held>=probes.length*.75)join(root,by);
  }
 }

 // Pieces, their sizes and lowest points; a piece is grounded when it reaches the construct's lowest point.
 const pieces=new Map<number,{parts:number[];nodes:number;lowest:number}>();
 for(const p of eligible){const root=find(p);let piece=pieces.get(root);if(!piece){piece={parts:[],nodes:0,lowest:Infinity};pieces.set(root,piece);}piece.parts.push(p);piece.nodes+=counts[p];}
 for(let i=0;i<m;i++){const piece=pieces.get(find(owner[i]))!;if(ys[i]<piece.lowest)piece.lowest=ys[i];}
 const ground=low[1],main=[...pieces.entries()].sort((a,b)=>b[1].nodes-a[1].nodes)[0][0];
 const grounded=new Set([...pieces].filter(([,piece])=>piece.lowest<=ground+cell).map(([root])=>root));
 // A stray speck below the object must not make the object itself the floating piece.
 if(!grounded.has(main)){const below=[...grounded].reduce((sum,root)=>sum+pieces.get(root)!.nodes,0);if(below<pieces.get(main)!.nodes*.05){grounded.clear();grounded.add(main);}}
 const floating=[...pieces].filter(([root,piece])=>!grounded.has(root)&&piece.parts.some(p=>parts[p].kind!=='volume')).sort((a,b)=>b[1].nodes-a[1].nodes);

 const ref=(p:number):ContactPartRef=>({id:parts[p].id,label:parts[p].label});
 const stride=(indices:number[],limit:number)=>indices.length<=limit?indices:Array.from({length:limit},(_,k)=>indices[Math.floor(k*indices.length/limit)]);
 const nearestPair=(from:number[],to:number[])=>{let best=Infinity,partner=-1;
  for(const i of from)for(const j of to){const dx=xs[i]-xs[j],dy=ys[i]-ys[j],dz=zs[i]-zs[j],d=dx*dx+dy*dy+dz*dz;if(d<best){best=d;partner=j;}}
  return {gap:Math.sqrt(best),partner};};
 const reported=floating.slice(0,MAX_REPORTED).map(([root,piece]):FloatingPiece=>{
  const inside:number[]=[],outside:number[]=[];for(let i=0;i<m;i++)(find(owner[i])===root?inside:outside).push(i);
  const probe=stride(inside,300),coarse=nearestPair(probe,stride(outside,6000));
  // Then exactly against the nearest part's own kept dots.
  const nearPart=owner[coarse.partner],exact=nearestPair(probe,stride(outside.filter(i=>owner[i]===nearPart),6000));
  const named=[...piece.parts].sort((a,b)=>counts[b]-counts[a]);
  return {parts:named.slice(0,MAX_NAMED_PARTS).map(ref),partCount:named.length,nodes:piece.nodes,gap:Math.min(coarse.gap,exact.gap),nearest:ref(nearPart)};
 });
 return {parts:eligible.length,pieces:pieces.size,floating:reported,floatingTotal:floating.length,tolerance:cell,sampled:ratio<1};
}

/** What a review or refinement receives (nodeSceneSpec contactCheckSchema), or undefined when nothing floats. */
export function contactCheckForModel(report:PartContactReport|undefined,units?:string){
 if(!report?.floatingTotal||!report.floating.length)return undefined;
 const named=(part:ContactPartRef)=>({id:part.id.slice(0,80),label:part.label.slice(0,120)});
 return {...(units?{units:units.slice(0,8)}:{}),pieces:report.pieces,floatingTotal:report.floatingTotal,
  floating:report.floating.slice(0,8).map(piece=>({parts:piece.parts.slice(0,6).map(named),partCount:piece.partCount,gap:Number(piece.gap.toPrecision(3)),nearest:named(piece.nearest)}))};
}

/** The panel's sentence about floating pieces ('' when every piece is attached or grounded). It names the three largest: a
 * lattice of 160 separate parts listed hundreds of internal part names (F-436). Most pieces standing apart is a design,
 * not a loose part, so that case is one sentence without names. */
export function contactNote(report:PartContactReport|undefined,units?:string){
 if(!report?.floatingTotal)return '';
 if(report.pieces>=12&&report.floatingTotal>report.pieces/2)return `Contact check: this construct is made of ${report.pieces.toLocaleString('en-US')} separate pieces. Refine to join them if they are not meant to stand apart.`;
 const unit=units?` ${units}`:'',size=(gap:number)=>`${gap>=10?Math.round(gap):Number(gap.toPrecision(2))}${unit}`;
 const name=(piece:FloatingPiece)=>{const labels=piece.parts.map(part=>part.label),more=piece.partCount-1;
  return `${labels[0]}${more>0?` (with ${more} more part${more===1?'':'s'})`:''}, about ${size(piece.gap)} from ${piece.nearest.label}`;};
 const shown=report.floating.slice(0,3),listed=shown.map(name).join('; '),unlisted=report.floatingTotal-shown.length;
 const count=report.floatingTotal===1?'1 piece touches':`${report.floatingTotal} pieces touch`;
 return `Contact check: ${count} no other part and ${report.floatingTotal===1?'stands':'stand'} above the construct's base: ${listed}${unlisted>0?`; and ${unlisted} more`:''}. Refine to attach ${report.floatingTotal===1?'it':'them'}, or keep ${report.floatingTotal===1?'it':'them'} if meant to float.`;
}

/** The stage line's short form. */
export function contactDetail(report:PartContactReport|undefined){
 if(!report)return '';
 return report.floatingTotal?`${report.floatingTotal} floating piece${report.floatingTotal===1?'':'s'}`:'every part attached';
}
