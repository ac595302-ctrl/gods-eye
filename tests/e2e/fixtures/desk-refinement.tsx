import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import Sidebar from '../../../src/components/layout/Sidebar';
import StockDesk from '../../../src/features/stock-desk/ui';
import IntelSearch from '../../../src/features/intel-search/ui';
import './appStyles';

const intel = new URLSearchParams(location.search).get('feature') === 'intel';
createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={[intel ? '/dashboard/intel-search' : '/dashboard/global-feed']}><div style={{ height:'100dvh', display:'flex', padding:10, gap:12, background:'#030b17' }}><Sidebar/><main style={{ flex:1, minWidth:0, minHeight:0, borderRadius:24, overflow:'auto', padding:12 }}>{intel ? <IntelSearch/> : <StockDesk embedded/>}</main></div></MemoryRouter>);
