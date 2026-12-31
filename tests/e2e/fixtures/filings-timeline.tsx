import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {FilingsTimeline} from '../../../src/features/stock-desk/ui/components/FilingsTimeline';
import './appStyles';

// Synthetic qualification page: the Stock Desk SEC filings and events section.
createRoot(document.getElementById('root')!).render(<MemoryRouter><main style={{maxWidth:860,margin:'24px auto',padding:16,background:'#07111f',borderRadius:16}}><FilingsTimeline symbol="NWND"/></main></MemoryRouter>);
