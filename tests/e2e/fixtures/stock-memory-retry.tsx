import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {useStockMemory} from '../../../src/features/stock-desk/ui/lib/useStockMemory';
import './appStyles';
function Memory(){
 const [version,setVersion]=useState(1);
 const state=useStockMemory('qualification',{title:'Snapshot '+version,question:'',context:'',symbols:['FIXTURE'],snapshot:{version,quote:{value:version*10,units:'USD',asOf:'2026-11-10'}}});
 return <main><h1>Isolated Memory capture</h1><p role="status">{state.receipt?'Saved '+state.receipt.snapshotId:state.error?'Not saved: '+state.error:'Saving context'}</p>{state.error&&<button onClick={state.retry}>Retry save</button>}<button onClick={()=>setVersion(value=>value+1)}>New snapshot</button></main>;
}
createRoot(document.getElementById('root')!).render(<Memory/>);
