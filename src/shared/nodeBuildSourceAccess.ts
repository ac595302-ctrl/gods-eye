import {z} from 'zod';
import {nodeSceneSpecSchema,type NodeSceneSpec} from './nodeSceneSpec';

/** Local-operator recovery metadata only: never sent to the model or treated as a grant. */
export const nodeBuildSourceBlockSchema=z.object({total:z.number().int().min(1).max(200),blockedIds:z.array(z.string().min(1).max(300)).min(1).max(200)}).strict();
export type NodeBuildSourceBlock=z.infer<typeof nodeBuildSourceBlockSchema>;

/** An explicit model-context subset, not a deletion from the canonical map. Remove both endpoints'
 * links and layout overrides, so excluded records cannot leak through their labels or relationships. */
export function modelSceneSubset(scene:NodeSceneSpec,blocked:readonly string[]):NodeSceneSpec{
 const denied=new Set(blocked),points=scene.points.filter(point=>!point.evidenceId||!denied.has(point.evidenceId)),ids=new Set(points.map(point=>point.id));
 const links=(pairs:NodeSceneSpec['links'])=>pairs.filter(([a,b])=>ids.has(a)&&ids.has(b));
 const positions=(value:NodeSceneSpec['arrangements'][number]['positions'])=>value?Object.fromEntries(Object.entries(value).filter(([id])=>ids.has(id))):undefined;
 return nodeSceneSpecSchema.parse({...scene,points,links:links(scene.links),arrangements:scene.arrangements.map(item=>({...item,...(item.positions?{positions:positions(item.positions)}:{}),...(item.links?{links:links(item.links)}:{})}))});
}
