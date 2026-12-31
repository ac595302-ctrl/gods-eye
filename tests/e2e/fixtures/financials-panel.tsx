import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {FinancialsPanel} from '../../../src/features/stock-desk/ui/components/FinancialsPanel';
import './appStyles';

// Synthetic qualification page: Stock Desk financial statements as filed (asset view width).
createRoot(document.getElementById('root')!).render(<MemoryRouter><main style={{maxWidth:980,margin:'24px auto',padding:16,background:'#07111f',borderRadius:16}}><FinancialsPanel symbol="NWND"/></main></MemoryRouter>);
