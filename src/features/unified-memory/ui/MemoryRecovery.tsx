import React,{useState} from 'react';
type Counted={count?:number;bytes?:number;segments?:number};
const size=(bytes=0)=>bytes>=1024**3?`${(bytes/1024**3).toFixed(1)} GB`:`${Math.max(1,Math.round(bytes/1024**2))} MB`;
const plural=(count:number,word:string)=>`${count.toLocaleString()} ${word}${count===1?'':'s'}`;
/** What the archive carries beyond the database, and what it leaves out, from the receipt's own counts (F-250). */
function carried(receipt:{largeOriginals?:Counted;largeOriginalsNotIncluded?:Counted;coldValuesNotIncluded?:Counted}){
 const parts:string[]=[],large=receipt.largeOriginals,missing=receipt.largeOriginalsNotIncluded,cold=receipt.coldValuesNotIncluded;
 if(large?.count)parts.push(`It holds ${plural(large.count,'large original')} (${size(large.bytes)}).`);
 if(missing?.count)parts.push(`${plural(missing.count,'large original')} (${size(missing.bytes)}) ${missing.count===1?'was':'were'} left out: ${missing.count===1?'its files are':'their files are'} not on this computer. A file that waits in Google Drive stays there; open it once to include it.`);
 if(cold?.count)parts.push(`${plural(cold.count,'value')} kept in the Google Drive cold tier stay there; the archive holds their index.`);
 return parts.join(' ');
}
export default function MemoryRecovery(){
 const [phrase,setPhrase]=useState(''),[file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const run=async(restore:boolean)=>{
  if(busy)return;setBusy(true);setError('');setMessage('');
  try{
   const response=await fetch('/api/world-memory/recovery/'+(restore?'verify':'export'),{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:restore?{'Content-Type':'application/octet-stream','X-Memory-Passphrase':encodeURIComponent(phrase)}:{'Content-Type':'application/json'},body:restore?file:JSON.stringify({passphrase:phrase}),signal:AbortSignal.timeout(300000)});
   const value=await response.json();if(!response.ok)throw Error(value.error||'The Memory backup did not finish.');setPhrase('');
   if(restore){setMessage(['The backup is complete. It is open in '+value.receipt.databasePath+'.',carried(value.receipt),value.receipt.activation].filter(Boolean).join(' '));setFile(null);}
   else{const link=document.createElement('a');link.href=value.downloadUrl;link.download='';link.click();setMessage(['The backup is ready and downloads now.',carried(value),'Keep the passphrase in another place. Check the file below before you rely on it. SHA-256: '+value.sha256].filter(Boolean).join(' '));}
  }catch(reason){setError(reason instanceof Error?reason.message:'The Memory backup did not finish.');}finally{setBusy(false);}
 };
 return <section className="memory-recovery" aria-label="Memory backup"><h3>Memory backup</h3><p>One encrypted file with your whole Memory: articles and their versions, people, places, events, the links between them, your decisions, saved analysis and your original files.</p><p>Not in it: keys, sign-ins and webhooks, market data, the data of connected apps, and recordings that only this window holds.</p>
  <label>Passphrase of the backup<input type="password" autoComplete="new-password" minLength={12} maxLength={1024} value={phrase} onChange={event=>setPhrase(event.target.value)} placeholder="At least 12 characters" disabled={busy}/></label>
  <div className="reader-background-actions"><button type="button" disabled={busy||phrase.length<12} onClick={()=>void run(false)}>{busy?'Working…':'Download encrypted Memory backup'}</button></div>
  <details><summary>Check or open a backup</summary><p>Choose the file and enter its passphrase above. The backup opens in a new folder on this computer, every part is checked, and you see where the folder is. The Memory in use is never replaced. A backup can be up to 32 GB, and needs that much free space.</p><input aria-label="Memory backup file" type="file" accept=".gememory" disabled={busy} onChange={event=>setFile(event.target.files?.[0]||null)}/><button type="button" disabled={busy||!file||phrase.length<12} onClick={()=>void run(true)}>Check it in a new folder</button></details>
  {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}
 </section>;
}
