import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {IssuerChain} from '../../../src/features/stock-desk/ui/components/IssuerChain';
import './appStyles';

// Synthetic qualification page: the Stock Desk issuer card with its public identifier lookup.
createRoot(document.getElementById('root')!).render(<MemoryRouter><main style={{maxWidth:460,margin:'24px auto',padding:16,background:'#07111f',borderRadius:16}}><IssuerChain symbol="AAPL" companyName="Apple Inc"/></main></MemoryRouter>);
