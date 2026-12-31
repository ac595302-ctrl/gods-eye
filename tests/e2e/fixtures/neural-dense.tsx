import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import NeuralWorkbench from '../../../src/features/neural-map/ui/NeuralWorkbench';
import type {ResearchView} from '../../../src/shared/researchView';
import './appStyles';
const nodes=Array.from({length:40},(_,n)=>({id:'record-'+n,citationId:'C'+(n+1),label:n<2?'Synthetic source '+(n?'B':'A'):'Synthetic topic '+String(n-1).padStart(2,'0'),detail:'Supplied fictional evidence for bounded geometry and control qualification.',status:'unreviewed',kind:n<2?'document':'topic'}));
const edges=Array.from({length:76},(_,n)=>({id:'edge-'+n,source:'record-'+(n<38?0:1),target:'record-'+(2+n%38),label:'tagged with',status:'draft'}));
// Two distinct relationships to one neighbor must count as two relationships.
edges.push({id:'parallel',source:'record-0',target:'record-2',label:'mentions',status:'draft'});
const view:ResearchView={version:1,surface:'neural',revision:33,capturedAt:1,truncated:false,note:'40 supplied synthetic records and actual fixture relationships; not live research.',nodes,edges,points:[]};
function Fixture(){const[opened,setOpened]=useState('');return <main style={{padding:24,minHeight:'100dvh',background:'#07131f',color:'#c8dfef'}}><p>Synthetic evidence · actual NeuralWorkbench component · no provider call</p><output aria-label="Opened source">{opened}</output><NeuralWorkbench view={view} citations={nodes.map(node=>({id:node.citationId,provider:'memory',remoteId:node.id,title:node.label}))} onOpenCitation={citation=>setOpened(citation.id)}/><textarea aria-label="Unsent Neural follow-up" defaultValue="Keep my evidence context"/></main>}
createRoot(document.getElementById('root')!).render(<Fixture/>);
