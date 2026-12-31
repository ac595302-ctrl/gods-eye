import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import MarketChart from '../../../src/features/stock-desk/ui/components/MarketChart';
import ChartDesk from '../../../src/features/stock-desk/ui/components/ChartDesk';
import {withoutAnnotations,type ChartSnapshot} from '../../../src/features/stock-desk/ui/lib/chartSnapshot';
import ResearchMarketChart from '../../../src/features/ask-ai/ui/research/ResearchMarketChart';
import './appStyles';

// Synthetic qualification page: the Stock Desk price chart with Memory event markers (asset view width).
createRoot(document.getElementById('root')!).render(<MemoryRouter>{location.search.includes('desk')?<DeskFixture/>:location.search.includes('answer')?<AnswerFixture/>:<main style={{width:'min(660px, 100%)',height:460,margin:'24px auto',padding:12,background:'#07111f',borderRadius:16}}><MarketChart symbol="NWND"/></main>}</MemoryRouter>);

function DeskFixture() {
 const [chart,setChart]=React.useState<ChartSnapshot|null>(null);
 return <main style={{height:'100vh',overflow:'auto',background:'var(--ge-window)',color:'var(--ge-ink)'}}>
  <ChartDesk symbol="NWND" symbols={['TEST','EXMP','DEMO']} onSnapshot={setChart}
    initialTimeRange={location.search.includes('pin')?{basis:'observation',start:'2026-11-10T14:30:00Z',end:'2026-11-23T21:00:00Z'}:undefined}/>
  <output hidden>{JSON.stringify(chart && withoutAnnotations(chart))}</output>
 </main>;
}

function AnswerFixture() {
 const [symbol,setSymbol]=React.useState('TEST');
 return <main><button onClick={()=>setSymbol(value=>value==='TEST'?'NWND':'TEST')}>Switch block</button>
   <ResearchMarketChart code={JSON.stringify({version:1,symbol,range:'6M'})}/>
 </main>;
}
