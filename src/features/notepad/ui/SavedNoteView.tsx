import React, { useEffect, useState } from 'react';
import { ArrowLeft, LockKeyhole } from 'lucide-react';
import { listenForMemoryChanges, invalidatedSources } from '../../unified-memory/runtime/worldMemoryInvalidation';
import { resolveNotepadScope, type RetainedNotepadNote } from '../runtime/notepadMemory';
import type { NotepadHeader } from '../../../shared/notepadRetention';

export interface SavedNoteViewData extends RetainedNotepadNote {
  header: NotepadHeader;
}

/** This edition never enters the notebook, device search, draft, transfer or model stores. */
export function SavedNoteView({value, close}: {value: SavedNoteViewData; close: (changed?:boolean) => void}) {
  const {note,header,imagesNotKept} = value;
  const [checking,setChecking] = useState(false);
  const deadline = header.expiresAt ? Date.parse(header.expiresAt) : Infinity;
  useEffect(() => {
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expire = () => {
      if (Date.now() >= deadline) { close(true); return; }
      if (Number.isFinite(deadline)) timer = setTimeout(expire, Math.min(2147483647, deadline - Date.now()));
    };
    const validate = (event: Event) => {
      const sources = event.type === 'world-memory:invalidated' ? invalidatedSources(event) : null;
      if (sources && !sources.includes(header.sourceId)) return;
      request?.abort();
      setChecking(true);
      if (document.hidden) return;
      const current = request = new AbortController();
      const signal = AbortSignal.any([current.signal,AbortSignal.timeout(12_000)]);
      void resolveNotepadScope(header.noteId,signal).then(result => {
        if (current.signal.aborted) return;
        if (result.state !== 'available' || result.header.pin !== header.pin || Date.now() >= deadline) close(true);
        else setChecking(false);
      }).catch(() => { if (!current.signal.aborted) close(true); });
    };
    expire();
    const stop = listenForMemoryChanges();
    window.addEventListener('world-memory:invalidated', validate);
    window.addEventListener('focus', validate);
    document.addEventListener('visibilitychange', validate);
    return () => {
      request?.abort();
      clearTimeout(timer);
      stop();
      window.removeEventListener('world-memory:invalidated',validate);
      window.removeEventListener('focus',validate);
      document.removeEventListener('visibilitychange',validate);
    };
  }, [close,header,deadline]);
  return <section aria-label="Saved edition" className="notepad-saved">
    <header><button type="button" className="ge-btn" onClick={()=>close()}><ArrowLeft size={15}/> Back to notebook</button>
      <span><LockKeyhole size={14}/> View only</span></header>
    {checking || Date.now() >= deadline ? <p role="status">Checking saved edition…</p> :
      <article onCopy={event=>event.preventDefault()} onDragStart={event=>event.preventDefault()}>
        <h2>{note.title || 'Untitled note'}</h2>
        <p className="notepad-saved-date">Saved {new Date(value.savedAt).toLocaleString()} · Unified Memory</p>
        <p className="notepad-saved-body">{note.body}</p>
        {note.attachments.map(picture=><figure key={picture.id}><img draggable={false} src={picture.dataUrl} alt={picture.name}/><figcaption>{picture.note || picture.name}</figcaption></figure>)}
        {imagesNotKept.length>0&&<p>Unavailable images · {imagesNotKept.join(', ')}</p>}
        {note.sourceRefs.length>0&&<footer><h3>Sources</h3>{note.sourceRefs.map((ref,i)=><p key={i}>{ref.title || ref.source}</p>)}</footer>}
      </article>}
  </section>;
}
