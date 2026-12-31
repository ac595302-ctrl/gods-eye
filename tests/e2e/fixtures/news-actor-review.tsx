import React from 'react';
import { createRoot } from 'react-dom/client';
import Files from '../../../src/features/unified-files/ui';
import { useAppStore } from '../../../src/store/useAppStore';
import './appStyles';
import '../../../src/features/neural-map/ui/neuralResearch.css';
function Fixture() {
    const windows = useAppStore(state => state.windows);
    return <main style={{ height: '100vh', background: '#030d17', color: '#c1d4e3', padding: 16 }}><p className="mb-3 text-xs">Synthetic News · actual canonical Library, actor repair API and retained source · isolated profile</p><div style={{ height: 'calc(100% - 30px)' }}><Files /></div><output data-testid="opened-source" className="sr-only">{windows.filter(window => window.type === 'reader').map(window => JSON.stringify(window.data)).join('\n')}</output></main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
