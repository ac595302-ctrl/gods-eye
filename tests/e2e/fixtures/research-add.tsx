import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import ResearchAddMenu from '../../../src/features/ask-ai/ui/research/ResearchAddMenu';
import type {ResearchClient} from '../../../src/features/ask-ai/ui/research/researchClient';
import './appStyles';
const calls:{engine:string;signal?:AbortSignal;resolve:(value:any)=>void}[]=[];
(window as any).extensionsFixture={calls,resolve(index:number,name:string){calls[index].resolve({engine:calls[index].engine,items:[{id:name,name,description:'Synthetic metadata only',kind:'plugin',state:'cached',callable:false}],note:'Synthetic fixture'});}};
const client={getExtensions(engine,signal){return new Promise(resolve=>calls.push({engine,signal,resolve}));}} as ResearchClient;
function Fixture(){const [engine,setEngine]=useState<'codex'|'opencode'>('codex');return <div style={{position:'fixed',bottom:40,left:40}}><button onClick={()=>setEngine(value=>value==='codex'?'opencode':'codex')}>Change fixture engine</button><ResearchAddMenu engine={engine} client={client} busy={false} onFiles={()=>{}}/></div>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
