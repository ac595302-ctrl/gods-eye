import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import CanonicalRecordDetails from '../../../src/features/unified-memory/ui/entities/CanonicalRecordDetails';
import './appStyles';

// Synthetic qualification page: the shared record inspector with navigation between records.
function Page(){
 const [id,setId]=useState('fixture-output-fell');
 return <main style={{maxWidth:780,margin:'24px auto',padding:20,background:'#07111f',color:'#b7cadb',borderRadius:16}}><h1 style={{fontSize:20,marginBottom:16}}>Synthetic event chain qualification</h1><CanonicalRecordDetails id={id} onNavigate={setId}/></main>;
}
createRoot(document.getElementById('root')!).render(<Page/>);
