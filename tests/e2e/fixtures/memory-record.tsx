import React from 'react';
import {createRoot} from 'react-dom/client';
import CanonicalRecordDetails from '../../../src/features/unified-memory/ui/entities/CanonicalRecordDetails';
import MemoryRecovery from '../../../src/features/unified-memory/ui/MemoryRecovery';
import './appStyles';
import '../../../src/features/settings/ui/settingsWorkspace.css';
createRoot(document.getElementById('root')!).render(<main style={{maxWidth:780,margin:'24px auto',padding:20,background:'#07111f',color:'#b7cadb',borderRadius:16}}><h1 style={{fontSize:20,marginBottom:16}}>Synthetic canonical record qualification</h1><CanonicalRecordDetails id="fixture-article" sourceExportHost="files"/><div style={{marginTop:28}}><MemoryRecovery/></div></main>);
