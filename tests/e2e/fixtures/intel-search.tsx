import React from 'react';
import { createRoot } from 'react-dom/client';
import IntelSearch from '../../../src/features/intel-search/ui';
import './appStyles';
import {useAppStore} from '../../../src/store/useAppStore';
(window as any).intelFixtureWindows=()=>useAppStore.getState().windows;
const launchData = location.search.includes('handoff') ? { question: 'Explain this article', context: { label: 'Publisher story', text: 'Explicit public article excerpt. Not a live source read.' } } : undefined;
createRoot(document.getElementById('root')!).render(<div style={{ height: '100dvh', padding: 14 }}><IntelSearch launchData={launchData} /></div>);
