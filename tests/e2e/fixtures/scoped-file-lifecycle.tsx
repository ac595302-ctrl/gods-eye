import React from 'react';
import {createRoot} from 'react-dom/client';
import {useFileSystem} from '../../../src/hooks/useFileSystem';
import {useAppStore} from '../../../src/store/useAppStore';
function Fixture(){const fs=useFileSystem();const storage=useAppStore(s=>s.storage),archive=useAppStore(s=>s.archivedStorage);const state={files:storage.files,trash:storage.trash,archive:archive.files};return <main>
 <button onClick={()=>{for(const name of ['A','B'])fs.saveFile(name,'application/json',{fixture:name},'ANALYTICS ENGINE',{scope:`fixture:${name}`,projectToWorldMemory:false});}}>Save two files</button>
 <button onClick={()=>fs.files.forEach(f=>fs.trashFile(f.id))}>Trash files</button>
 <button onClick={()=>fs.trashFiles.forEach(f=>fs.restoreFile(f.id))}>Restore files</button>
 <button onClick={()=>fs.files.forEach(f=>fs.updateFile(f.id,{name:`Edited ${f.name}`}))}>Edit files</button>
 <button onClick={()=>fs.files.forEach(f=>useAppStore.getState().archiveAppData('files',f.id))}>Archive files</button>
 <button onClick={()=>{for(const f of useAppStore.getState().archivedStorage.files||[])useAppStore.getState().restoreArchivedAppData('files',f.id);}}>Restore archive</button>
 <output data-testid="file-state">{JSON.stringify(state)}</output>
 </main>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
