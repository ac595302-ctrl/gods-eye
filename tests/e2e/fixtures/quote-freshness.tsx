import React from 'react';
import {createRoot} from 'react-dom/client';
import {useQuoteMap} from '../../../src/features/stock-desk/ui/components/LiquidMarketWidgets';
import {getQuoteDisplayStatus} from '../../../src/features/stock-desk/ui/lib/quoteStatus';
import './appStyles';
function Fixture(){
  const {quotes}=useQuoteMap(['TEST']),quote=quotes.TEST,status=getQuoteDisplayStatus(quote);
  return <main style={{padding:40,color:'#e7eef5'}}><h1>Isolated source snapshot</h1><p>No account, trade or real provider call.</p><output aria-label="Retained price">{quote?.c??'Unavailable'}</output><output aria-label="Quote status">{status.label}</output><output aria-label="Market session">{status.session}</output><p>{status.detail}</p></main>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
