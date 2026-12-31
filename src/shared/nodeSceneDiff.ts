import type {NodeSceneSpec} from './nodeSceneSpec';

/** What a refinement did to the construct's parts (22 Nov): kept exactly, moved only, changed, added or removed,
 * compared by part id with the construct as it was. Read from the result itself, so it reports what happened
 * whether or not the model used keepParts. */
export interface PartChanges{before:number;kept:number;moved:number;changed:number;added:number;removed:number}
const stable=(value:unknown):string=>Array.isArray(value)?`[${value.map(stable).join(',')}]`
 :value&&typeof value==='object'?`{${Object.keys(value as object).sort().filter(key=>(value as Record<string,unknown>)[key]!==undefined).map(key=>JSON.stringify(key)+':'+stable((value as Record<string,unknown>)[key])).join(',')}}`
 :JSON.stringify(value);
export function partChanges(before:Pick<NodeSceneSpec,'parts'>,after:Pick<NodeSceneSpec,'parts'>):PartChanges{
 const old=new Map(before.parts.map(part=>[part.id,part])),next=new Map(after.parts.map(part=>[part.id,part]));
 let kept=0,moved=0,changed=0,added=0;
 for(const [id,part] of next){
  const prior=old.get(id);
  if(!prior){added++;continue;}
  if(stable(prior)===stable(part)){kept++;continue;}
  const {at:_a,...restPrior}=prior as unknown as Record<string,unknown>,{at:_b,...restNext}=part as unknown as Record<string,unknown>;
  if(stable(restPrior)===stable(restNext))moved++;else changed++;
 }
 return {before:old.size,kept,moved,changed,added,removed:[...old.keys()].filter(id=>!next.has(id)).length};
}
export function describePartChanges(c:PartChanges){
 const rest=[c.moved&&`moved ${c.moved}`,c.changed&&`changed ${c.changed}`,c.added&&`added ${c.added}`,c.removed&&`removed ${c.removed}`].filter(Boolean);
 return `This refinement kept ${c.kept} of ${c.before} part${c.before===1?'':'s'} exactly${rest.length?`; ${rest.join(', ')}`:''}.`;
}
