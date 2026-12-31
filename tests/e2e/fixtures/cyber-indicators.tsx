import React from 'react';
import { createRoot } from 'react-dom/client';
import './appStyles';
import '../../../src/features/global-feed/ui/discoveryView.css';
import { DiscoveryThreatIndicators } from '../../../src/features/global-feed/ui/DiscoveryThreatIndicators';

// Synthetic qualification page: the Cyber category's threat-indicator panel at side-panel width.
createRoot(document.getElementById('root')!).render(<main className="discovery-context" style={{ maxWidth: 380, margin: '24px auto', padding: 16, background: '#07111f', borderRadius: 16 }}><DiscoveryThreatIndicators /></main>);
