export type MemoryGraphSelection={objectId:string;query?:never}|{query:string;objectId?:never};
/** Bounded OR selection inside the existing source, object and policy boundary. */
export function normalizeMemoryGraphSelections(raw:unknown):MemoryGraphSelection[]|undefined{
 if(raw===undefined)return;
 const fail=()=>{throw Object.assign(Error('Choose 1–8 exact records, places, topics or text filters.'),{statusCode:400});};
 if(!Array.isArray(raw)||!raw.length||raw.length>8)return fail();
 const values:MemoryGraphSelection[]=raw.map((value):MemoryGraphSelection=>{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==1)return fail();
  if(typeof value.objectId==='string'&&value.objectId.trim()&&value.objectId.length<=256)return {objectId:value.objectId.trim()};
  if(typeof value.query==='string'&&/^(?:topic|text|place|place-exact):\S/.test(value.query)&&value.query.length<=206)return {query:value.query.trim()};
  return fail();
 });
 return [...new Map(values.map(value=>[JSON.stringify(value),value])).entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,value])=>value);
}
