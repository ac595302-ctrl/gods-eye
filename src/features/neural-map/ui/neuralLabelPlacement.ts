export type LabelBox = {x:number;y:number;width:number;height:number};
/** `compactHeight`: the name's height without its second line (its kind), tried where the whole name has no room.
 * `disc`: the diameter of the node with its name inside it (neuralNameDisc.ts), tried first. `away`: how far the record
 * is from the camera; a disc may cover a farther token that its own token covers already. */
export type LabelAnchor = {id:string;x:number;y:number;radius:number;width:number;height:number;compactHeight?:number;anyside?:boolean;minor?:boolean;disc?:number;away?:number};
/** `over`: the name crosses a source token (it is drawn on a plate then). `compact`: shown without its second line.
 * `inside`: the name is in its node, a disc centred on it (slot INSIDE_SLOT). */
export type LabelPlacement = LabelBox & {id:string;slot:number;anchorX:number;anchorY:number;over:boolean;compact:boolean;inside:boolean};
export const INSIDE_SLOT=8;
/** A token this small (half its width, in px; drawn at 5 px or less) is a dot of a zoomed-out, crowded large map. A small
 * map never draws its tokens this small (its crowded floor is 9 px). */
const SMALL_TOKEN=5;
const intersects=(a:LabelBox,b:LabelBox,gap=5)=>a.x<b.x+b.width+gap&&a.x+a.width+gap>b.x&&a.y<b.y+b.height+gap&&a.y+a.height+gap>b.y;

/** Ordered by semantic priority, bounded to 140 DOM names. Owner, 12 Dec 2026, second reference picture: a name sits
 * centred under its node with its kind below it; with no room there it takes the side away from the middle of the named
 * records, then the other side, then above. Only the chosen record's card (anyside) may also take a
 * corner. Remember the side, not stale screen coordinates, so a small camera move does not make names jump. A crowded
 * name is hidden rather than covering another name, a token or a control. One exception: in a dense centre every side
 * of a busy subject touches some source token (minor), so a subject with no clear side may cross source tokens; it
 * never covers a subject's token, a name or a control, and (12 Dec 2026, second pass: tokens carry pictures now) such a
 * name is marked `over` and drawn on a small plate, so it reads cleanly over the pictures. The chosen record (anyside)
 * is named in every case that has room for it on the stage: with no clear side or corner it may cross a source token,
 * then any token, never a name or a control. */
/** `before`: the names shown by the last placement, with whether each was in its short form. Owner, 14 Dec 2026: names
 * "stuttering" while the map settles and moves. Names shown last time are placed first (in their priority order), a
 * name not shown last time needs a wider clear gap from the names already placed, and a name keeps its short form while
 * it fits, so a small movement does not trade one name for another or switch a name between its two forms. */
/** `coverSmallDots`: the map's own names only (NeuralFocusLabels). A construct's names (all of which must show) never
 * hide one another this way. */
export function placeNeuralLabels(anchors:readonly LabelAnchor[],width:number,height:number,exclusions:readonly LabelBox[]=[],previous:ReadonlyMap<string,number>=new Map(),before?:ReadonlyMap<string,boolean>,options:{coverSmallDots?:boolean;nearbyCorners?:boolean}={}):LabelPlacement[]{
 const placed:LabelPlacement[]=[],ranked=anchors.slice(0,140),shown=before?.size?[...ranked.filter(a=>a.anyside),...ranked.filter(a=>!a.anyside&&before.has(a.id)),...ranked.filter(a=>!a.anyside&&!before.has(a.id))]:ranked;
 // A name never covers another named record's token.
 const tokens=shown.map(a=>{const r=Math.max(5,a.radius-2);return {id:a.id,minor:!!a.minor,away:a.away,x:a.x-r,y:a.y-r,width:r*2,height:r*2};});
 // At the whole-map view of a large map (18 Dec 2026, owner: "NOT ... READABLE") the subjects that matter most sit in
 // the crowded middle, where every side of a hub's name touched some other candidate's dot, so only names at the edge
 // showed. A subject's name may now cover the small dot of a record ranked after it (a source's never does); that record is then not named, so no name
 // ever covers a named record's token. Large tokens (pictures, a zoomed-in view) still block every name.
 const rankOf=new Map(shown.map((a,index)=>[a.id,index])),unnamed=new Set<string>();
 const yields=(t:{id:string;width:number},a:LabelAnchor)=>!!options.coverSmallDots&&!a.minor&&t.width<=SMALL_TOKEN*2&&(rankOf.get(t.id)??0)>(rankOf.get(a.id)??0)&&!placed.some(p=>p.id===t.id);
 type Cross='none'|'minor'|'all';
 const middle=shown.length?shown.reduce((sum,a)=>sum+a.x,0)/shown.length:width/2;
 for(const a of shown){
  if(unnamed.has(a.id)&&!a.anyside)continue;
  // A name inside its node (owner, 12 Dec 2026): the disc covers no other token, name or control. Against tokens it is
  // tested as the circle it is; against names and controls as its square, so no two shown boxes ever meet.
  if(a.disc){const d=a.disc,box={x:a.x-d/2,y:a.y-d/2,width:d,height:d};
   const clear=box.x>=8&&box.y>=8&&box.x+d<=width-8&&box.y+d<=height-8&&!exclusions.some(b=>intersects(box,b,8))&&!placed.some(b=>intersects(box,b))&&
    !tokens.some(b=>{if(b.id===a.id)return false;const apart=Math.hypot(b.x+b.width/2-a.x,b.y+b.height/2-a.y),reach=b.width/2;
     if(a.away!==undefined&&b.away!==undefined&&b.away>a.away&&apart<a.radius+reach)return false;
     return apart<d/2+reach+2;});
   if(clear){placed.push({...box,id:a.id,slot:INSIDE_SLOT,anchorX:a.x,anchorY:a.y,over:false,compact:false,inside:true});continue;}
  }
  const {x,y,width:w}=a,r=Math.max(8,a.radius)+(a.anyside?7:5);
  const reach={x:x-w-r-2,y:y-a.height-r-2,width:2*(w+r+2),height:2*(a.height+r+2)};
  const localTokens=tokens.filter(token=>token.id!==a.id&&intersects(token,reach,2));
  const candidates=(h:number)=>[{x:x+r,y:y-h/2},{x:x-w-r,y:y-h/2},{x:x-w/2,y:y+r},{x:x-w/2,y:y-r-h},
   {x:x+r,y:y+r},{x:x-w-r,y:y+r},{x:x+r,y:y-h-r},{x:x-w-r,y:y-h-r}];
  // The whole name first, then the name alone (12 Dec 2026: two-line names in a dense map left a third as many named).
  const heights=a.compactHeight&&a.compactHeight<a.height?(before?.get(a.id)?[a.compactHeight,a.height]:[a.height,a.compactHeight]):[a.height];
  const gap=before?.size&&!before.has(a.id)?12:5;
  const sides=x>=middle?[2,0,1,3]:[2,1,0,3],allowed=a.anyside||options.nearbyCorners?[...sides,4,5,6,7]:sides,old=previous.get(a.id);
  const order=old!==undefined&&allowed.includes(old)?[old,...allowed.filter(i=>i!==old)]:allowed;
  const fits=(slot:number,cross:Cross,h:number)=>{const p=candidates(h)[slot];if(!p)return null;const box={...p,width:w,height:h};
   if(p.x<8||p.y<8||p.x+w>width-8||p.y+h>height-8||exclusions.some(b=>intersects(box,b,8))||placed.some(b=>intersects(box,b,gap))||localTokens.some(b=>cross!=='all'&&!(cross==='minor'&&b.minor)&&!yields(b,a)&&intersects(box,b,1)))return null;
   return box;};
  const passes:Cross[]=a.minor?['none']:a.anyside?['none','minor','all']:['none','minor'];
  found:for(const cross of passes)for(const h of heights){
   const slot=order.find(i=>fits(i,cross,h));
   if(slot!==undefined){const box=fits(slot,cross,h)!,covered=localTokens.filter(b=>yields(b,a)&&intersects(box,b,1));
    for(const b of covered)unnamed.add(b.id);
    placed.push({...box,id:a.id,slot,anchorX:x,anchorY:y,over:cross!=='none'||covered.length>0,compact:h<a.height,inside:false});break found;}
  }
 }
 return placed;
}

/** At rest, distribute the bounded label candidates across the visible graph.
 * Keep the semantic rank inside each screen cell and admit the active record first. */
export function spreadCaptionCandidates(candidates: readonly {id:string;x:number;y:number}[], limit:number, selected?:string){
 const cells=new Map<string,string[]>(),ids=new Set<string>();
 if(selected&&candidates.some(candidate=>candidate.id===selected))ids.add(selected);
 for(const {id,x,y} of candidates){
  if(ids.has(id))continue;
  const key=`${Math.floor(x/128)}:${Math.floor(y/80)}`;
  const cell=cells.get(key)||[];
  if(cell.length<limit){cell.push(id);cells.set(key,cell);}
 }
 for(let pass=0;ids.size<limit;pass++){
  let progressed=false;
  for(const cell of cells.values()){
   if(pass>=cell.length)continue;
   ids.add(cell[pass]);progressed=true;
   if(ids.size>=limit)break;
  }
  if(!progressed)break;
 }
 return ids;
}
