import React from 'react';
import { createRoot } from 'react-dom/client';
import StockDesk from '../../../src/features/stock-desk/ui';
import './appStyles';

// SYNTHETIC: two Stock Desk instances side by side, as two docked windows would show them; every API is mocked.
createRoot(document.getElementById('root')!).render(
  <div style={{ height: '100dvh', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, padding: 10, background: '#030b17' }}>
    <section aria-label="Desk A" style={{ minWidth: 0, minHeight: 0 }}><StockDesk embedded /></section>
    <section aria-label="Desk B" style={{ minWidth: 0, minHeight: 0 }}><StockDesk embedded /></section>
  </div>,
);
