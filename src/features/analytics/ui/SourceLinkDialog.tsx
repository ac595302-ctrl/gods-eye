import {useState} from 'react';
import {ArrowRight,Link,X} from 'lucide-react';
export default function SourceLinkDialog({busy,close,submit}:{busy:boolean;close():void;submit(url:string,name:string):void}){
 const [url,setUrl]=useState(''),[name,setName]=useState('');
 return <div className="analytics-dialog-backdrop"><form role="dialog" aria-modal="true" aria-label="Import download link" className="analytics-paste-dialog" onSubmit={event=>{event.preventDefault();submit(url,name);}} onKeyDown={event=>{if(event.key!=='Tab')return;const controls=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled])')),first=controls[0],last=controls.at(-1);const active=event.currentTarget.ownerDocument.activeElement;if(event.shiftKey&&active===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&active===last){event.preventDefault();first?.focus();}}}>
  <header><h2><Link size={19}/> Import from a link</h2><button type="button" className="analytics-icon-button" aria-label="Close link import" disabled={busy} onClick={close}><X size={18}/></button></header>
  <p>Use a direct public file download link. For private Drive, Dropbox or OneDrive files, choose a local or synced copy instead.</p>
  <label>Download URL<input autoFocus required type="url" placeholder="https://…/research.pdf" value={url} onChange={event=>setUrl(event.target.value)} disabled={busy}/></label>
  <label>File name <small>Optional</small><input placeholder="research.pdf" value={name} onChange={event=>setName(event.target.value)} maxLength={180} disabled={busy}/></label>
  <footer><small>Saved on this computer · up to 6 MB</small><button className="analytics-primary" disabled={busy||!url.trim()} type="submit">Import file <ArrowRight size={15}/></button></footer>
 </form></div>;
}
