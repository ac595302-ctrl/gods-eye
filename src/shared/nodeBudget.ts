/** A model reply whose scene runs past the operator's node budget (27 Nov 2026: the temple-entrance eval reply was
 * refused whole at 1,000,000 nodes). Instead of discarding a complete reply, every part's node count is scaled down by
 * one factor until the scene fits, and the correction is named, like repairSdfSoftLimits names its clamps. Shapes,
 * parts, points and strokes are all kept; only how densely parts are sampled changes.
 *
 * A part keeps at least MIN_PART_NODES nodes per copy (or its own count, when that is smaller); points and stroke
 * vertices are not scaled. When even that does not fit, the reply is still refused, saying how many nodes it needs.
 * A scene inside the budget is returned unchanged (the same object), so it builds exactly as before. */
export const MIN_PART_NODES=100;

type Countable={count:number;copies:number};
const partCopies=(part:Record<string,unknown>)=>{
 const repeat=part.repeat as {times?:unknown}|undefined,times=typeof repeat?.times==='number'&&Number.isInteger(repeat.times)&&repeat.times>=2?repeat.times:1;
 return times*(typeof part.mirror==='string'?2:1);
};
const isCount=(value:unknown):value is number=>typeof value==='number'&&Number.isInteger(value)&&value>=1;

/** The scene's node count as countSceneSpecNodes counts it, on a reply that is not yet validated. */
export function rawSceneNodes(value:{parts?:unknown;points?:unknown;strokes?:unknown}){
 const parts=Array.isArray(value.parts)?value.parts:[],points=Array.isArray(value.points)?value.points.length:0;
 const strokes=Array.isArray(value.strokes)?value.strokes.reduce((sum:number,stroke)=>sum+(stroke&&typeof stroke==='object'&&Array.isArray((stroke as {path?:unknown}).path)?((stroke as {path:unknown[]}).path.length):0),0):0;
 const items:Countable[]=parts.flatMap(part=>part&&typeof part==='object'&&isCount((part as {count?:unknown}).count)?[{count:(part as {count:number}).count,copies:partCopies(part as Record<string,unknown>)}]:[]);
 return {fixed:points+strokes,items,total:points+strokes+items.reduce((sum,item)=>sum+item.count*item.copies,0)};
}

const floorOf=(item:Countable)=>Math.min(item.count,MIN_PART_NODES);
const totalOf=(items:readonly Countable[],counts:readonly number[])=>counts.reduce((sum,count,index)=>sum+count*items[index].copies,0);
/** One factor R/S for every part: count = ⌊count · R / S⌋ in exact integer arithmetic. A part that would fall below
 * its floor is held at the floor, and the factor is worked out again for the rest, until none falls below. The total
 * then never exceeds the room (each count is rounded down). */
function scaleCounts(items:readonly Countable[],room:number){
 const pinned=new Uint8Array(items.length);
 for(;;){
  let R=room,S=0;items.forEach((item,index)=>{if(pinned[index])R-=floorOf(item)*item.copies;else S+=item.count*item.copies;});
  const counts=items.map((item,index)=>pinned[index]||!S?floorOf(item):Math.floor(item.count*R/S));
  let changed=false;items.forEach((item,index)=>{if(!pinned[index]&&counts[index]<floorOf(item)){pinned[index]=1;changed=true;}});
  if(!changed)return {counts,factor:S?R/S:0,held:items.filter((item,index)=>pinned[index]&&floorOf(item)<item.count).length};
 }
}

export function fitSceneToNodeBudget<T extends {parts?:unknown;points?:unknown;strokes?:unknown}>(value:T,maxNodes:number):{value:T;notes:string[]}|{problem:string}{
 const {fixed,items,total}=rawSceneNodes(value);
 if(total<=maxNodes)return {value,notes:[]};
 const room=maxNodes-fixed,least=fixed+items.reduce((sum,item)=>sum+floorOf(item)*item.copies,0);
 if(!items.length||least>maxNodes)return {problem:`The scene needs at least ${least.toLocaleString('en-US')} nodes even with every part at its minimum (${MIN_PART_NODES} nodes per copy, or fewer where the model asked for fewer), above your ${maxNodes.toLocaleString('en-US')} limit. Raise the budget or refine the request.`};
 const {counts,factor,held}=scaleCounts(items,room);let next=0;
 const parts=(value.parts as unknown[]).map(part=>{
  if(!(part&&typeof part==='object'&&isCount((part as {count?:unknown}).count)))return part;
  return {...(part as object),count:counts[next++]};
 });
 const after=fixed+totalOf(items,counts);
 const note=`node counts scaled to ${(Math.floor(factor*1000)/10).toFixed(1)}% (${total.toLocaleString('en-US')} → ${after.toLocaleString('en-US')} nodes) to fit the ${maxNodes.toLocaleString('en-US')}-node budget${held?`; ${held} part${held===1?'':'s'} held at the minimum of ${MIN_PART_NODES} per copy`:''}; every part, point and stroke is kept`;
 return {value:{...value,parts},notes:[note]};
}
