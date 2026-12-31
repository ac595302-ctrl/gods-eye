import React from 'react';
import { createRoot } from 'react-dom/client';
import OptionsModelPanel from '../../../src/features/stock-desk/ui/components/OptionsModelPanel';
import './appStyles';

// SYNTHETIC: a fixture quote; the curve and daily bars are mocked by the spec.
const quote = { symbol: 'NWND', c: 182.4, d: 1.2, dp: 0.66, pc: 181.2, source: 'Fixture last sale', attribution: 'Fixture', licence: 'personal-use', sourceQuality: 'live' as const, marketTimestamp: Math.floor(Date.now() / 1000), receivedAt: Date.now() };
const asked: unknown[] = [];
(window as any).asked = asked;
createRoot(document.getElementById('root')!).render(<div style={{ maxWidth: 1080, margin: '0 auto', padding: 20, background: '#030b17', minHeight: '100dvh' }}><OptionsModelPanel symbol="NWND" quote={quote} onResearch={(request) => asked.push(request)} /></div>);
