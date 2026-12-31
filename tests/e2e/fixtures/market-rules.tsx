import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {MarketRulesPanel} from '../../../src/features/stock-desk/ui/components/MarketRulesPanel';
import './appStyles';

// Synthetic qualification page: Stock Desk market rules, scoped to one instrument (as in the asset view, 410 px aside)
// and unscoped with the legacy Terminal import (as in the Terminal).
const scope=new URLSearchParams(location.search).get('scope');
createRoot(document.getElementById('root')!).render(<MemoryRouter><main style={{maxWidth:scope==='all'?620:410,margin:'24px auto',padding:16,background:'#07111f',borderRadius:16}}>
 {scope==='all'?<MarketRulesPanel migrateLegacy/>:<MarketRulesPanel symbol="NWND" referencePrice={152.4}/>}
</main></MemoryRouter>);
