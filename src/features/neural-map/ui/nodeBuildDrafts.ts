import type {ResearchSelection} from '../../ask-ai/runtime/researchSelection';
import type {NodeScene} from '../../../components/nodeEngine/nodeScene';
import type {LocalSceneRecipe} from '../../../shared/nodeSceneSnapshot';
import type {SavedNodeConstruct} from '../../../shared/nodeConstruct';
import type {NodeConstructLaunch} from '../../../shared/nodeConstructLocator';
import type {SceneEditorHistory} from '../../../shared/neuralSceneComposition';
/** Session-only editing drafts owned by a single Neural Map host. Canonical saved
 * work stays in Memory; this bounded cache holds procedural specs, not another DB. */
/** unsavedChanges: the draft holds work newer than its saved construct (restore the draft, not the saved copy). */
export type NodeBuildDraft=SavedNodeConstruct&{identity:string;draft:string;refining:boolean;budget:string;attached?:{id:string;title:string;text:string};saved?:NodeConstructLaunch;unsavedChanges?:boolean};
export type NodeBuildWorkspaceDraft={selection?:ResearchSelection;construct?:NodeBuildDraft;sceneHistory?:SceneEditorHistory;freeScene?:NodeScene;freeRecipe?:LocalSceneRecipe;mapRecords?:boolean;draft:string;budget:string;attached?:{id:string;title:string;text:string}};
export class NodeBuildDrafts{
 private drafts=new Map<string,{value:NodeBuildWorkspaceDraft;bytes:number}>();
 constructor(private maxBytes=16*1024*1024,private maxEntries=32){}
 get(id:string){return this.drafts.get(id)?.value;}
 delete(id:string){this.drafts.delete(id);}
 put(id:string,value:NodeBuildWorkspaceDraft){
  const {freeScene,...text}=value;let bytes=JSON.stringify(text).length*2;
  if(freeScene){const descriptors=[...freeScene.nodes,...(freeScene.cloud?.parts||[])];for(const node of descriptors){bytes+=384+(node.id.length+node.label.length+node.ref.id.length)*2;for(const [label,value] of node.details)bytes+=64+(label.length+value.length)*2;}bytes+=(freeScene.cloud?.part.byteLength||0)+(freeScene.links?.byteLength||0);const counted=new Set<ArrayBufferLike>();for(const formation of freeScene.formations)for(const value of [formation.positions,formation.normals,formation.links,formation.linkWeights,formation.hidden,formation.shape])if(value&&!counted.has(value.buffer)){counted.add(value.buffer);bytes+=value.byteLength;}}
  const total=[...this.drafts.entries()].reduce((sum,[key,item])=>sum+(key===id?0:item.bytes),bytes);
  if(total>this.maxBytes||!this.drafts.has(id)&&this.drafts.size>=this.maxEntries)return false;
  this.drafts.set(id,{value,bytes});return true;
 }
}
/** One bounded, memory-only draft store for the app session, so a Build draft outlives the Neural Map
 * host being unmounted when the operator opens another feature and comes back. Nothing is written to disk. */
export const sessionBuildDrafts=new NodeBuildDrafts();
export type NodeBuildWorkspaceHandle={prepareLeave(closing?:boolean):boolean;clear():void};
