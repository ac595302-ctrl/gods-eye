import React from 'react';
import {createRoot} from 'react-dom/client';
import {YieldCurvePanel} from '../../../src/features/stock-desk/ui/components/YieldCurvePanel';
import './appStyles';
import { FxReferencePanel } from '../../../src/features/stock-desk/ui/components/FxReferencePanel';
import { EconomicCalendarPanel } from '../../../src/features/stock-desk/ui/components/EconomicCalendarPanel';
import '../../../src/features/stock-desk/ui/stockDesk.css';

// Synthetic qualification page: the Stock Desk Treasury yield curve (macro view width).
createRoot(document.getElementById('root')!).render(<main style={{maxWidth:900,margin:'24px auto',padding:16,background:'#07111f',borderRadius:16}}><YieldCurvePanel/>{new URLSearchParams(location.search).get('fx')==='1'&&<div style={{marginTop:16}}><FxReferencePanel/></div>}{new URLSearchParams(location.search).get('econ')==='1'&&<div style={{marginTop:16}}><EconomicCalendarPanel/></div>}</main>);
