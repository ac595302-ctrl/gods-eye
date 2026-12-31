import React, {useEffect,useRef} from 'react';

/** Workspace removal changes presentation only (the map's own record in Unified Memory is withdrawn with it);
 * retained research has its own lifecycle. */
export default function WorkspaceDeleteDialog({name,onCancel,onDelete}:{name:string;onCancel():void;onDelete():void}){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const node=dialog.current;node?.showModal();return()=>node?.close();},[]);
 return <dialog ref={dialog} className="ge-ask" aria-labelledby="neural-workspace-delete-title" onCancel={event=>{event.preventDefault();onCancel();}}>
  <h2 id="neural-workspace-delete-title">Delete “{name}”?</h2>
  <p>This removes this map workspace and its unsaved layout, here and from Unified Memory. Articles, records and saved constructs in Unified Memory stay available.</p>
  <footer><button type="button" className="ge-btn" autoFocus onClick={onCancel}>Keep workspace</button><button type="button" className="ge-btn ge-btn-danger" onClick={onDelete}>Delete workspace</button></footer>
 </dialog>;
}
