import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {IssuerChain} from '../../../src/features/stock-desk/ui/components/IssuerChain';
import PinnedSourceCard from '../../../src/features/investigations/ui/PinnedSourceCard';
import InvestigationMemory from '../../../src/features/intel-search/ui/InvestigationMemory';
import {useAppStore} from '../../../src/store/useAppStore';
import './appStyles';
import '../../../src/features/intel-search/ui/intelSearch.css';
import '../../../src/features/unified-memory/ui/adapter/memoryAdapter.css';

// SYNTHETIC qualification page: three feature hosts of the shared Handoff menu, mounted with records the test created
// on the isolated server. The handoff itself goes to the real /api/world-memory/handoff route.
const params=new URLSearchParams(location.search);
const symbol=params.get('symbol')||'HFXC';
const memory=JSON.parse(params.get('memory')||'[]') as Array<{id:string;title:string}>;
const pin=(record:{id:string;title:string},index:number)=>({id:'pin-'+index,kind:'note',text:record.title,evidence:[],context:{kind:'memory',objectId:record.id,title:record.title},useForResearch:true}) as any;
const investigation={id:'fixture-investigation',title:'Harbour handoff check',annotations:memory.map(pin)} as any;
Reflect.set(window,'__handoffWindows',()=>useAppStore.getState().windows.map(item=>({type:item.type,title:item.title,data:item.data})));
const panel={background:'#07111f',borderRadius:16,padding:16,border:'1px solid #1d3346'};
createRoot(document.getElementById('root')!).render(<MemoryRouter><main style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:16,padding:16,color:'#d5e0eb',fontFamily:'Inter,system-ui,sans-serif'}}>
 <section aria-label="Stock Desk host" style={panel}><IssuerChain symbol={symbol}/></section>
 <section aria-label="Investigations host" style={panel}>{memory[0]&&<PinnedSourceCard item={pin(memory[0],0)} investigationTitle="Harbour handoff check" investigationId="fixture-investigation" mode="context" busy={false} remove={()=>{}} review={()=>{}}/>}</section>
 <section aria-label="Intel Search host" style={panel}><InvestigationMemory investigation={investigation} question="Harbour handoff check" retained={[]} disabled={false} onSave={async()=>true} onOpen={()=>{}}/></section>
</main></MemoryRouter>);
