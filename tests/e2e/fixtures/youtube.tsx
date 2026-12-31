import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import YouTubeWorkspace from '../../../src/features/external-apps/ui/YouTubeWorkspace';
import './appStyles';
import '../../../src/features/external-apps/ui/externalApps.css';

// SYNTHETIC: the YouTube app view alone, with its routes mocked by the spec; search and header controls portal into the
// same slots External Apps gives them.
const discussed: unknown[] = []; (window as any).discussed = discussed;
function Host() {
  const [search, setSearch] = useState<HTMLDivElement | null>(null), [controls, setControls] = useState<HTMLDivElement | null>(null), [state, setState] = useState('checking');
  return <div className="external-apps liquid-app-scope" style={{ background: '#030b17', height: '100dvh', display: 'flex', flexDirection: 'column', color: '#e6f0f6' }}>
    <header style={{ display: 'flex', gap: 12, padding: 12, alignItems: 'center' }}><div ref={setControls} /><div ref={setSearch} className="external-search" style={{ flex: 1, display: 'flex' }} /><span id="connection-state">{state}</span></header>
    <div style={{ display: 'flex', flex: 1, minHeight: 0 }}><YouTubeWorkspace active searchTarget={search} controlsTarget={controls} onConnectionChange={setState} onDiscussVideo={(item) => discussed.push(item)} /></div>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Host />);
