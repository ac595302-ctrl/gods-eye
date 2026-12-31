import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import MarketChart from '../../../src/features/stock-desk/ui/components/MarketChart';
import './appStyles';
function Fixture(){const [symbol,setSymbol]=useState('SPY'),[show,setShow]=useState(true);return <main style={{height:'100dvh',padding:30,background:'#050c18',color:'#9db5c9'}}><header style={{display:'flex',gap:20,marginBottom:20}}><span>Synthetic chart qualification · not trading data</span><button onClick={()=>setSymbol(value=>value==='SPY'?'QQQ':'SPY')}>Switch symbol</button><button onClick={()=>setShow(value=>!value)}>Toggle chart</button></header><div style={{height:550}}>{show&&<MarketChart symbol={symbol}/>}</div></main>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
