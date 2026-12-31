import React from 'react';
import { createRoot } from 'react-dom/client';
import NodeStudio from '../../../src/features/neural-map/ui/NodeStudio';
import {NodeBuildDrafts,type NodeBuildWorkspaceHandle} from '../../../src/features/neural-map/ui/nodeBuildDrafts';
import type {NeuralGraphEngineHandle} from '../../../src/features/neural-map/ui/neuralGraphEngine';
import NeuralMap from '../../../src/features/neural-map/ui';
import './appStyles';
import { clearNeuralLayoutSession } from '../../../src/features/neural-map/ui/neuralLayoutState';
import { clearNeuralGraphWorkspaceCache } from '../../../src/features/neural-map/ui/neuralGraphWorkspaceCache';
(window as any).neuralAuditCache={clearSession:()=>{clearNeuralGraphWorkspaceCache();clearNeuralLayoutSession();}};
import { useEntityStore } from '../../../src/store/useEntityStore';
(window as any).neuralAuditDrafts = { set: useEntityStore.getState().setDrafts, read: () => useEntityStore.getState().draftEntities };

const params=new URLSearchParams(location.search),initial=params.get('initial');
function AuditWorkspace(){const [visible,setVisible]=React.useState(true);return <>
 <button onClick={()=>setVisible(value=>!value)}>{visible?'Leave fixture Neural':'Return to fixture Neural'}</button>
 {visible&&<NeuralMap tacticalLayout={params.has('maponly')?'map':'full'} {...(params.get('enrich')?{enrichmentRevisionIds:params.get('enrich')!.split(',')}:{})} {...(initial?{initialEntityId:initial,initialEntityLabel:'Synthetic persisted root',initialIncludeNeighbours:params.get('neighbors')!=='0',initialNodeLimit:100}:{})}/>}
 </>;}
const nodes=[{id:'fixture-record-1',name:'Fixture record',type:'person',x:10,y:20,z:30,metadata:{canonicalObjectId:'fixture-record-1'}}];
const links:never[]=[];
function RecordPresentationFixture(){
 const [position,setPosition]=React.useState<[number,number,number]>([10,20,30]);
 const drafts=React.useRef(new NodeBuildDrafts());
 const workspace=React.useRef<NodeBuildWorkspaceHandle|null>(null);
 // The same imperative port the canvas receives. This fixture makes its final
 // placement observable independently from the outliner's displayed state.
 const engine=React.useRef<NeuralGraphEngineHandle>({
  cameraPosition:()=>undefined,disposeSceneObjects:()=>{},
  applyPositions:updates=>{const next=updates.get(nodes[0].id);if(next)setPosition(next);},
 });
 return <main data-neural-workspace="" style={{position:'relative',minHeight:'100vh'}}>
  <output data-testid="record-presentation-position">{position.join(',')}</output>
  <NodeStudio engine={engine} mapReady cameraLocked={false} open onClose={()=>{}} onOpen={()=>{}}
   onSceneActive={()=>{}} mapNodes={nodes} mapLinks={links} workspaceId="record-presentation-fixture"
   drafts={drafts.current} workspaceHandle={workspace} onSaved={()=>{}}/>
 </main>;
}
createRoot(document.getElementById('root')!).render(params.has('record-presentation')?<RecordPresentationFixture/>:<AuditWorkspace/>);
