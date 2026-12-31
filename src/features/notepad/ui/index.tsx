import {investigationLaunch} from '../../../shared/investigationContext';
import { isText, oneOf, useRememberedState } from '../../../platform/rememberedPlace';
import React, { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useNotificationStore } from '../../../store/useNotificationStore';
import { trashNotepadItem } from '../runtime/notepadTrash';
import { listLocalTrash } from '../../recycle-bin/runtime/localTrash';
import { SavedNoteView, type SavedNoteViewData } from './SavedNoteView';
import { prepareRestoredPictures } from '../../../store/notepadPictures';
import { createNotepadSnapshot, resolveNotepadScope, saveNotepadSnapshot, readNotepadRecord } from '../runtime/notepadMemory';
import type { NotepadHeader } from '../../../shared/notepadRetention';
import {
  CheckCircle2,
  Circle,
  Clipboard,
  Database,
  FileText,
  ImagePlus,
  ListTodo,
  NotebookPen,
  Pin,
  Plus,
  Search,
  Send,
  StickyNote,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useFileDrop } from '../../../hooks/useFileDrop';
import { BELOW_LG_VIEWPORT_QUERY, useCompactViewport } from '../../../hooks/useCompactViewport';
import { useRoomFor } from '../../../platform/windows/useBoxWidth';
import { useAppStore } from '../../../store/useAppStore';
import { MAX_BODY_CHARS, flushNotebookTransfer, persistedNotebookNotes, sameNotepadItem, isNotepadPictureLost, isUntitledNoteTitle, MAX_ATTACHMENT_DATA_URL_CHARS, noteMemoryQuery, useNotepadStore } from '../../../store/useNotepadStore';
import { compressNotepadImage } from './imageAttachment';
import {notepadLaunchSourceRefs,requestedNotepadId, formatNotepadLaunchContext } from './launchContext';
import {
  buildNotepadIntelPendingContext,
  notepadMarkdownForNote,
  notepadPictureFiles,
} from '../runtime/notepadPackets';
import { handPendingFiles, writeIntelPendingContext } from '../../intel-search/runtime/execution/intelPendingContext';
import { useStorageFull } from '../../../store/storageHealth';
import { MemoryControl, RelatedMemory } from '../../unified-memory/ui/adapter/MemoryAdapterLazy';
import { loadMemoryAdapterStatus, saveMemoryAdapterConfig } from '../../../platform/memory/adapter/memoryAdapterClient';
import { researchModelsMayRead } from '../../../platform/memory/adapter/memoryAdapterGate';
import './notepad.css';

type NotepadProps = {
  launchData?: unknown;
};

/** The first written line of a note, whole, for its card in the list. */
const firstLine = (text: string) => text.split('\n').find((line) => line.trim())?.trim() || '';

export default function Notepad({ launchData }: NotepadProps) {
  const navigate = useNavigate();
  const notes = useNotepadStore((state) => state.notes);
  const activeNoteId = useNotepadStore((state) => state.activeNoteId);
  const createNote = useNotepadStore((state) => state.createNote);
  const setActiveNote = useNotepadStore((state) => state.setActiveNote);
  const updateNote = useNotepadStore((state) => state.updateNote);
  const addAttachment = useNotepadStore((state) => state.addAttachment);
  const removeAttachment = useNotepadStore((state) => state.removeAttachment);
  const [creationError, setCreationError] = useState('');
  const [pendingContext, setPendingContext] = useState<string | null>(null);
  // Its place comes back after another feature was open (owner, 6 Dec 2026: every feature keeps its last view).
  const [filter, setFilter] = useRememberedState('notepad:filter', '', isText);
  const [collection, setCollection] = useRememberedState<'all' | 'notes' | 'goals' | 'pinned'>('notepad:collection', 'all', oneOf(['all', 'notes', 'goals', 'pinned'] as const));
  const addNote = React.useCallback((seed: Parameters<typeof createNote>[0]) => {
    try {
      const id = createNote(seed); setCreationError('');
      // The new item is open in the editor, so the list must show it: drop the search and a collection that hides it.
      setFilter('');
      setCollection(current => current === 'all' || (current === 'pinned' ? seed?.pinned : current === (seed?.kind === 'goal' ? 'goals' : 'notes')) ? current : 'all');
      return id;
    }
    catch (error) { setCreationError(error instanceof Error ? error.message : 'The note could not be created. Existing notes are preserved.'); return null; }
  }, [createNote, setFilter, setCollection]);
  const [status, setStatus] = useState<string | null>(null);
  const storageFull = useStorageFull('gods-eye-notepad-store');
  // The image that was removed last, until another message takes its place: Undo puts it back.
  const [removedImage, setRemovedImage] = useState<{ noteId: string; text: string; attachment: Parameters<typeof addAttachment>[1] } | null>(null);
  const [isSavingMemory, setIsSavingMemory] = useState(false);
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  // Its own width, not only the screen's: at 1120 px (a 1024 px Windows window at 0.9 zoom) or in a narrow floating window
  // the attachments column was pushed out of view. Below 1000 px the attachments open as a panel instead.
  const viewportCompact = useCompactViewport(BELOW_LG_VIEWPORT_QUERY);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const roomForImages = useRoomFor(rootRef, 1000);
  const isCompactLayout = viewportCompact || !roomForImages;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Tags as typed. The stored list drops an unfinished comma or space, so the field shows its own text while in use.
  const [tagDraft, setTagDraft] = useState<{ id: string; text: string } | null>(null);
  const importedLaunchDataRef = useRef<unknown>(undefined);
  const [openRetry,setOpenRetry]=useState(0);
  const [pendingSaved,setPendingSaved]=useState<{header:NotepadHeader;updatedAt:number}|null>(null);
  const saveOwner=useRef<AbortController|null>(null);
  const importedContext=useRef(false);
  const [view,setView]=useState<SavedNoteViewData|null>(null);
  const closeView=React.useCallback((changed=false)=>{
    setView(null);
    if(changed){
      importedLaunchDataRef.current=undefined;
      setCreationError('Access to this saved edition changed. Open it again to check its availability.');
    }
  },[]);
  const imageReadRef = useRef<AbortController | null>(null);
  // A message for a note about to become the open note; the switch below would clear a message set before it.
  const openedStatusRef = useRef<{ id: string; text: string } | null>(null);
  const [isReadingImages, setIsReadingImages] = useState(false);

  React.useEffect(() => {
    if (!launchData||importedLaunchDataRef.current===launchData) return;
    setView(null);
    const memoryNote=launchData&&typeof launchData==='object'?(launchData as {memoryNote?:unknown}).memoryNote:undefined;
    if(memoryNote){
      const request=new AbortController(),initial=useNotepadStore.getState().activeNoteId;
      setCreationError('');
      const signal=AbortSignal.any([request.signal,AbortSignal.timeout(20_000)]);
      void readNotepadRecord(memoryNote,signal).then(async result=>{
        if(request.signal.aborted)return;
        if(result.status!=='received'){setCreationError('message' in result?result.message:'The saved note could not be read.');return;}
        const {note,imagesNotKept,savedAt,header}=result.value;
        if(!header)throw Error('The saved note could not be verified.');
        if(header.canRestore!==true||header.expiresAt){
          importedLaunchDataRef.current=launchData;
          setView({...result.value,header});
          return;
        }
        const saved=new Date(savedAt).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
        const show=(text:string)=>{openedStatusRef.current={id:note.id,text};setStatus(text);setActiveNote(note.id);importedLaunchDataRef.current=launchData;setFilter('');setCollection('all');};
        const store=useNotepadStore.getState();
        if(store.activeNoteId!==initial){setCreationError('Another note is now open. Retry opening the saved note when ready.');return;}
        const local=store.notes.find(item=>item.id===note.id);
        if(local){
          const sameEdition=local.lastMemoryId===note.lastMemoryId&&local.lastMemoryPin===note.lastMemoryPin&&local.updatedAt===note.updatedAt;
          show(sameEdition?'Opened the matching saved note on this device.':`Opened the local copy. A different retained edition was saved on ${saved}; it remains in Unified Memory. Review it before replacing it.`);
          return;
        }
        if(listLocalTrash().some(entry=>entry.kind==='note'&&(entry.payload as {id?:string})?.id===note.id)){
          setCreationError('This note is in the Recycle Bin. Restore that copy before opening a saved edition.');return;
        }
        if(note.attachments.length){
          if(store.notes.some(other=>other.attachments.some(picture=>note.attachments.some(item=>item.id===picture.id&&picture.dataUrl&&picture.dataUrl!==item.dataUrl))))
            throw Error('A different picture already uses this identifier. Both notes remain available.');
          await prepareRestoredPictures(note.attachments,signal);
          const proof=await resolveNotepadScope(note.id,signal);
          if(proof.state!=='available'||proof.header.pin!==header.pin||proof.header.canRestore!==true)
            throw Error('Saved note access changed. Reopen it in Unified Files.');
        }
        signal.throwIfAborted();
        const current=useNotepadStore.getState();
        if(current.activeNoteId!==initial||current.notes.some(item=>item.id===note.id)||
           listLocalTrash().some(entry=>entry.kind==='note'&&(entry.payload as {id?:string})?.id===note.id)){
          setCreationError('The notebook changed. Retry opening the note.');return;
        }
        const copy={...note,attachments:note.attachments.map(picture=>({...picture,dataUrl:'',stored:true}))};
        if(!current.restoreNote(copy)){setCreationError('Notepad is full (48 items). Remove an item, then open the saved note again.');return;}
        try{
          flushNotebookTransfer();
          if(!persistedNotebookNotes().some(item=>item.id===note.id&&sameNotepadItem(item,copy)))throw Error('Notebook write incomplete.');
        }catch{
          // Synchronous receipt check. Roll back only this admission before rendering it.
          useNotepadStore.setState({notes:current.notes,activeNoteId:current.activeNoteId});
          flushNotebookTransfer();
          throw Error('This device could not keep the note. The original remains in Unified Memory.');
        }
        show(`Opened from Unified Memory as it was saved (${saved}).${imagesNotKept.length?` Its earlier saved images are unavailable: ${imagesNotKept.join(', ')}.`:''}`);
      }).catch(reason=>{if(!request.signal.aborted)setCreationError(reason instanceof Error?reason.message:'The saved note could not be read.');});
      return ()=>request.abort();
    }
    const requested=requestedNotepadId(launchData);
    if(requested){importedLaunchDataRef.current=launchData;if(useNotepadStore.getState().notes.some(note=>note.id===requested))setActiveNote(requested);else setCreationError('The referenced note is unavailable. No new note was created.');return;}
    // Generic context seeds the window once. An explicit retained-record
    // or note launch above can still navigate a live Notepad window.
    if(importedContext.current)return;
    const formatted = formatNotepadLaunchContext(launchData);
    if (!formatted) return;
    importedContext.current=true;
    importedLaunchDataRef.current = launchData;
    const created = addNote({
      title: 'Imported app context',
      body: formatted,
      tags: ['app-context'],
      sourceRefs: notepadLaunchSourceRefs(launchData),
    });
    if (!created) setPendingContext(formatted);
  }, [addNote, setActiveNote, setCollection, setFilter, launchData, openRetry]);

  const activeNote = useMemo(
    () => notes.find((note) => note.id === activeNoteId) || notes[0],
    [activeNoteId, notes],
  );
  React.useEffect(() => {
    setIsReadingImages(false);
    setPendingSaved(null);
    setOfferModels(false);
    const opened = openedStatusRef.current;
    openedStatusRef.current = null;
    setStatus(opened && opened.id === activeNote?.id ? opened.text : null);
    return () => {
      imageReadRef.current?.abort();
      imageReadRef.current = null;
    };
  }, [activeNote?.id]);
  const filteredNotes = useMemo(() => {
    const query = filter.trim().toLowerCase();
    const sorted = [...notes].sort((left, right) => Number(Boolean(right.pinned)) - Number(Boolean(left.pinned)) || right.updatedAt - left.updatedAt);
    return sorted.filter((note) => {
      const matchesCollection = collection === 'all'
        || (collection === 'notes' && note.kind === 'note')
        || (collection === 'goals' && note.kind === 'goal')
        || (collection === 'pinned' && note.pinned);
      if (!matchesCollection) return false;
      return !query || [note.title, note.body, note.tags.join(' ')].join('\n').toLowerCase().includes(query);
    });
  }, [collection, filter, notes]);

  const handleFiles = async (files: File[]) => {
    if (!activeNote) return;
    if (imageReadRef.current) return;
    if (!files.length) {
      setStatus('Only image files are attached for now.');
      return;
    }
    // A note holds ten pictures. The ones over that are counted in the message, not dropped in silence.
    const images = files.slice(0, Math.max(0, 10 - activeNote.attachments.length));
    if (!images.length) { setStatus('A note holds 10 images. Remove one first, or start a new note.'); return; }
    setStatus(`Processing ${images.length} image${images.length === 1 ? '' : 's'}…`);
    const controller = new AbortController();
    imageReadRef.current = controller;
    setIsReadingImages(true);
    let attached = 0;
    let rejected = files.length - images.length;
    try {
      for (const file of images) {
        try {
          const attachment = await compressNotepadImage(file, controller.signal);
          controller.signal.throwIfAborted();
          const currentNotes = useNotepadStore.getState();
          const currentNote = currentNotes.notes.find((note) => note.id === currentNotes.activeNoteId) || currentNotes.notes[0];
          if (currentNote?.id !== activeNote.id) return;
          if (attachment.dataUrl.length > MAX_ATTACHMENT_DATA_URL_CHARS || !addAttachment(activeNote.id, attachment)) {
            rejected += 1;
          } else {
            attached += 1;
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          console.error(error);
          rejected += 1;
        }
      }
      if (rejected) {
        setStatus(`${attached ? `Attached ${attached}. ` : ''}${rejected} image${rejected === 1 ? ' was' : 's were'} too large, invalid, or over the 10-attachment limit.`);
      } else {
        setStatus(`Attached ${attached} image${attached === 1 ? '' : 's'}.`);
      }
    } finally {
      if (imageReadRef.current === controller) {
        imageReadRef.current = null;
        setIsReadingImages(false);
      }
    }
  };

  const { isDragging, dropZoneProps } = useFileDrop({ onFiles: handleFiles, disabled: isReadingImages || !!view });

  React.useEffect(() => {
    if (!isCompactLayout) setAttachmentsOpen(false);
  }, [isCompactLayout]);

  // Notes are kept to models on this Mac unless the operator says otherwise (F-066): said at the save, changed in one click.
  const [offerModels,setOfferModels]=React.useState(false);
  const letModelsRead = async () => {
    const noteId=useNotepadStore.getState().activeNoteId;
    setOfferModels(false);
    try {
      const { config } = await loadMemoryAdapterStatus();
      await saveMemoryAdapterConfig({ ...config, features: { ...config.features, notepad: { ...config.features.notepad, research: true } } });
      if(useNotepadStore.getState().activeNoteId===noteId)setStatus('Research access for future Notepad saves was enabled. Existing source restrictions still apply.');
    } catch (error) { if(useNotepadStore.getState().activeNoteId===noteId)setStatus(error instanceof Error ? error.message : 'The setting was not saved.'); }
  };
  const saveToMemory = async (confirmUpdate=false) => {
    if(!activeNote||saveOwner.current)return;
    const note=activeNote,request=new AbortController();saveOwner.current=request;
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(60_000)]);
    const statusForNote=(message:string)=>{if(useNotepadStore.getState().activeNoteId===note.id)setStatus(message);};
    setOfferModels(false);setIsSavingMemory(true);statusForNote('Saving to Unified Memory…');
    try{
      const snapshot=await createNotepadSnapshot(note,signal);
      const state=await resolveNotepadScope(note.id,signal);
      const existing=state.state==='available'?state.header:null;
      const compatibility=useAppStore.getState();
      if(!existing&&[...(compatibility.storage['notepad-notes']??[]),...(compatibility.archivedStorage['notepad-notes']??[])].some(item=>item.scope==='notepad-note:'+note.id))throw Error('An earlier save identity remains on this device, but its canonical note is unavailable. Review the previous save before creating another.');
      if(note.lastMemoryId&&(!existing||note.lastMemoryId!==existing.itemId))throw Error('The previous saved note is unavailable. Its identity was preserved; review it in Unified Files.');
      const confirmed=confirmUpdate&&existing&&pendingSaved?.header.pin===existing.pin&&pendingSaved.updatedAt===note.updatedAt;
      if(existing&&note.lastMemoryPin!==existing.pin&&!confirmed){
        if(useNotepadStore.getState().activeNoteId===note.id){
          setPendingSaved({header:existing,updatedAt:note.updatedAt});
          statusForNote(`A retained edition was saved on ${new Date(existing.savedAt).toLocaleString()}. Review it before replacing it with this local note.`);
        }
        return;
      }
      setPendingSaved(null);
      const header=await saveNotepadSnapshot({snapshot,itemId:existing?.itemId??note.id,expectedPin:existing?.pin??null},signal);
      const latest=useNotepadStore.getState().notes.find(item=>item.id===note.id);
      if(latest){useNotepadStore.getState().bindMemory(note.id,header.itemId,header.pin);flushNotebookTransfer();}
      statusForNote(latest?.updatedAt!==note.updatedAt?'Saved the selected edition to Unified Memory. Newer local changes remain unsaved.':note.kind==='goal'?'Saved to Unified Memory as a goal.':'Saved to Unified Memory as a note.');
      if(useNotepadStore.getState().activeNoteId===note.id)setOfferModels(!researchModelsMayRead('notepad-notes'));
    }catch(reason){statusForNote(reason instanceof Error?`Memory could not confirm this save: ${reason.message} The local note is kept.`:'Memory could not confirm this save. The local note is kept.');}
    finally{if(saveOwner.current===request){saveOwner.current=null;setIsSavingMemory(false);}}
  };
  React.useEffect(()=>()=>{saveOwner.current?.abort();saveOwner.current=null;},[]);

  const sendToIntelSearch = () => {
    if (!activeNote) return;
    const context = buildNotepadIntelPendingContext(activeNote);
    if (!writeIntelPendingContext(context)) {
      setStatus('This note could not be sent to Intel Search. It is still here.');
      return;
    }
    handPendingFiles(context.createdAt, notepadPictureFiles(activeNote));
    navigate('/dashboard/intel-search');
  };

  const copyMarkdown = async () => {
    if (!activeNote) return;
    try { await navigator.clipboard.writeText(notepadMarkdownForNote(activeNote)); setStatus('Copied.'); }
    catch { setStatus('This could not be copied. Select the text and copy it by hand.'); }
  };

  const trashActive = async () => {
    if (!activeNote) return;
    if (!await trashNotepadItem(activeNote.id)) { setStatus('This item could not be moved. Check for changes or free some space in Trash.'); return; }
    const text = 'Moved to Trash. Restore it from the Recycle Bin.';
    // Trashing opens another note, and that switch clears any message not addressed to it.
    openedStatusRef.current = { id: useNotepadStore.getState().activeNoteId!, text };
    setStatus(text);
    setOfferModels(false); // the save's note about models does not belong to this message
  };

  const duplicate = () => {
    if (!activeNote) return;
    const { kind, title, body, tags, sourceRefs, attachments } = activeNote;
    // An untitled name stays as it is, so the copy asks Memory for no subject of its own.
    const id = addNote({ kind, title: !title.trim() || isUntitledNoteTitle(title) ? title : `${title} (copy)`, body, tags: [...tags], sourceRefs: sourceRefs.map(ref => ({ ...ref })) });
    if (id && attachments.length) openedStatusRef.current = { id, text: 'Copy made. Images stayed with the original.' };
  };

  if(view)return <div ref={rootRef} className="notepad-feature h-full"><SavedNoteView key={view.header.pin} value={view} close={closeView}/></div>;
  const relatedQuery = noteMemoryQuery(activeNote);
  const changed = activeNote ? new Date(activeNote.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  return (
    <div ref={rootRef} className="notepad-feature h-full">
      {/* The page is inside the root so the root's width can stack it (notepad.css). */}
      <div className="notepad-page flex h-full">
      <aside className="notepad-rail flex shrink-0 flex-col">
        <div className="notepad-rail-top">
          <div className="notepad-new">
            <button onClick={() => addNote({ kind: 'note' })} className="ge-btn">
              <Plus /> Note
            </button>
            <button onClick={() => addNote({ kind: 'goal' })} className="ge-btn">
              <ListTodo /> Goal
            </button>
          </div>
          <label className="notepad-search ge-field">
            <Search size={14} aria-hidden="true" />
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Search notes and goals…"
            />
          </label>
          <nav className="notepad-filters" aria-label="Note collections">
            {([
              ['all', NotebookPen, 'All items', notes.length],
              ['notes', StickyNote, 'Notes', notes.filter((item) => item.kind === 'note').length],
              ['goals', ListTodo, 'Goals', notes.filter((item) => item.kind === 'goal').length],
              ['pinned', Pin, 'Pinned', notes.filter((item) => item.pinned).length],
            ] as const).map(([id, Icon, label, count]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCollection(id)}
                aria-current={collection === id ? 'page' : undefined}
                className="notepad-filter"
              >
                <Icon aria-hidden="true" />
                <span>{label}</span>
                <span className="ge-figure">{count}</span>
              </button>
            ))}
          </nav>
        </div>
        <div className="notepad-list">
          {filteredNotes.map((note) => (
            <button
              key={note.id}
              type="button"
              onClick={() => setActiveNote(note.id)}
              aria-current={activeNote?.id === note.id ? 'true' : undefined}
              className="notepad-note"
            >
              <span className="notepad-note-title">
                {note.pinned && <Pin aria-hidden="true" />}
                {note.kind === 'goal' && (note.completed ? <CheckCircle2 aria-hidden="true" /> : <Circle aria-hidden="true" />)}
                <strong>{note.title || 'Untitled'}</strong>
              </span>
              <span className="notepad-note-line">{firstLine(note.body) || 'Empty note'}</span>
              {note.tags.length > 0 && <span className="notepad-note-tags">{note.tags.map((tag, index) => <span key={index}>{tag}</span>)}</span>}
            </button>
          ))}
          {filteredNotes.length === 0 && (
            <p className="notepad-none">No items match this collection and search.</p>
          )}
        </div>
      </aside>

      <main className="notepad-main flex min-w-0 flex-1 flex-col" onPaste={(event) => {
        const pictures = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith('image/'));
        if (!pictures.length || !activeNote) return;
        if(!event.clipboardData.getData('text/plain'))event.preventDefault();
        void handleFiles(pictures);
      }}>
        <div className="notepad-top">
          <h1 className="sr-only">Notes & Goals</h1>
          <div className="notepad-top-row">
            <div className="notepad-top-actions">
              <MemoryControl featureId="notepad" />
              <button onClick={()=>void saveToMemory()} disabled={isSavingMemory} className="ge-btn">
                <Database className="h-3.5 w-3.5" /> {isSavingMemory?'Saving…':'Save to Memory'}
              </button>
              <button onClick={sendToIntelSearch} className="ge-btn ge-btn-primary">
                <Send className="h-3.5 w-3.5" /> Intel Search
              </button>
            </div>
          </div>
          {storageFull && <div className="notepad-notice" role="alert"><span>The app’s storage on this device is full, so your last changes are only in this window. Save this note to Unified Memory, or remove notes that you do not need.</span></div>}
          {status && <div className="notepad-notice"><span role="status">{status}</span>{offerModels && <span> Only models on this computer read it. <button type="button" onClick={()=>void letModelsRead()} className="notepad-link">Allow research models for future saves</button></span>}{removedImage?.noteId === activeNote?.id && removedImage?.text === status && <> <button type="button" onClick={() => { const back = addAttachment(removedImage.noteId, removedImage.attachment); setStatus(back ? 'The image is back.' : 'There is no room for the image now.'); setRemovedImage(null); }} className="notepad-link">Undo</button></>}</div>}
          {creationError && <p role="alert" className="notepad-notice">{creationError} {Boolean(launchData&&(launchData as {memoryNote?:unknown}).memoryNote)&&<button type="button" className="notepad-link" onClick={()=>setOpenRetry(value=>value+1)}>Retry opening saved note</button>}</p>}
          {pendingSaved&&pendingSaved.header.noteId===activeNote?.id&&pendingSaved.updatedAt===activeNote?.updatedAt&&<div className="notepad-notice"><span>Replace the retained edition with this local note?</span><button type="button" className="notepad-link" onClick={()=>void saveToMemory(true)} disabled={isSavingMemory}>Confirm update</button><button type="button" className="notepad-link" onClick={()=>setPendingSaved(null)}>Cancel</button></div>}
          {pendingContext && <details open className="notepad-pending"><summary>Sent here · not saved yet</summary><textarea aria-label="Pending app context" readOnly value={pendingContext}/><div><button type="button" className="ge-btn ge-btn-small" onClick={async()=>{try{await navigator.clipboard.writeText(pendingContext);setStatus('Pending context copied. It has not been saved as a note.');}catch{setStatus('Copy is unavailable. Select and copy the pending context text.');}}}>Copy pending context</button><button type="button" className="ge-btn ge-btn-small" onClick={()=>{if(addNote({title:'Imported app context',body:pendingContext,tags:['app-context'],sourceRefs:notepadLaunchSourceRefs(launchData)}))setPendingContext(null);}}>Retry context import</button></div></details>}

        </div>

        {activeNote && (
          <div className={`notepad-work relative grid min-h-0 flex-1 overflow-hidden ${isCompactLayout ? 'grid-cols-1' : 'lg:grid-cols-[minmax(0,1fr)_280px]'}`}>
            <section className="notepad-editor ge-card flex min-h-0 flex-col">
              <div className="notepad-editor-head">
                {activeNote.kind === 'goal' && (
                  <button
                    onClick={() => updateNote(activeNote.id, { completed: !activeNote.completed })}
                    className="notepad-done"
                    data-done={activeNote.completed || undefined}
                    title={activeNote.completed ? 'Reopen goal' : 'Complete goal'}
                    aria-label={activeNote.completed ? 'Reopen goal' : 'Complete goal'}
                  >
                    {activeNote.completed ? <CheckCircle2 /> : <Circle />}
                  </button>
                )}
                {/* One line that wraps: a long title grows instead of leaving the field. */}
                <textarea
                  rows={1}
                  value={activeNote.title}
                  onChange={(event) => updateNote(activeNote.id, { title: event.target.value.replace(/\n+/g, ' ') })}
                  onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
                  className="notepad-title ge-page-field"
                  placeholder="Note title"
                />
                <button onClick={() => updateNote(activeNote.id, { pinned: !activeNote.pinned })} className="ge-btn ge-btn-quiet" aria-pressed={activeNote.pinned} title={activeNote.pinned ? 'Unpin' : 'Pin'} aria-label={activeNote.pinned ? 'Unpin' : 'Pin'}>
                  <Pin />
                </button>
                <button onClick={trashActive} className="ge-btn ge-btn-quiet" title="Move to Trash" aria-label={`Move ${activeNote.kind === 'goal' ? 'goal' : 'note'} to Trash`}>
                  <Trash2 />
                </button>
                {isCompactLayout && (
                  <button
                    type="button"
                    onClick={() => setAttachmentsOpen((open) => !open)}
                    className="ge-btn ge-btn-quiet"
                    aria-pressed={attachmentsOpen}
                    aria-expanded={attachmentsOpen}
                    aria-controls="notepad-attachment-pane"
                    data-testid="notepad-attachments-toggle"
                    title="Toggle attachments"
                    aria-label="Toggle attachments"
                  >
                    <ImagePlus />
                  </button>
                )}
              </div>
              <div className="notepad-meta">
                <div className="notepad-kind">
                  <button
                    onClick={() => updateNote(activeNote.id, { kind: 'note', completed: false })}
                    aria-pressed={activeNote.kind === 'note'}
                  >
                    Note
                  </button>
                  <button
                    onClick={() => updateNote(activeNote.id, { kind: 'goal' })}
                    aria-pressed={activeNote.kind === 'goal'}
                  >
                    Goal
                  </button>
                </div>
                <label className="notepad-tags">
                  <Tag size={13} aria-hidden="true" />
                  <input
                    value={tagDraft?.id === activeNote.id ? tagDraft.text : activeNote.tags.join(', ')}
                    onChange={(event) => { setTagDraft({ id: activeNote.id, text: event.target.value }); updateNote(activeNote.id, { tags: event.target.value.split(',').map((tag) => tag.trim()).filter(Boolean) }); }}
                    onBlur={() => setTagDraft(null)}
                    className="ge-page-field"
                    placeholder="Tags, comma separated"
                  />
                </label>
                <p className="notepad-state">Changed {changed}</p>
              </div>
              <textarea
                value={activeNote.body}
                onChange={(event) => {
                  const body = event.target.value;
                  // The store keeps a fixed number of characters. A longer paste is not cut in silence: the note stays as it was.
                  if (body.length > MAX_BODY_CHARS && body.length > activeNote.body.length) { setStatus(`This text does not fit. A note holds ${MAX_BODY_CHARS.toLocaleString()} characters; put the rest in a new note.`); return; }
                  updateNote(activeNote.id, { body });
                }}
                className="notepad-body ge-page-field"
                placeholder="Write here, or paste findings, links and sources…"
              />
            </section>

            {(!isCompactLayout || attachmentsOpen) && (
            <aside
              id="notepad-attachment-pane"
              data-testid="notepad-attachment-pane"
              data-floating={isCompactLayout || undefined}
              className="notepad-side"
            >
              <div className="notepad-side-card ge-card" data-dragging={isDragging || undefined} {...dropZoneProps}>
              <section className="notepad-images-part" aria-labelledby="notepad-images-title">
              <header>
                <h2 id="notepad-images-title">Images{activeNote.attachments.length > 0 && <small>{activeNote.attachments.length} of 10</small>}</h2>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,image/heic,image/heif,.heic,.heif"
                  multiple
                  disabled={isReadingImages}
                  className="hidden"
                  onChange={(event) => {
                    void handleFiles(Array.from(event.target.files || []));
                    event.currentTarget.value = '';
                  }}
                />
                <button type="button" disabled={isReadingImages} onClick={() => fileInputRef.current?.click()} className="ge-btn ge-btn-small">
                  <ImagePlus /> Add images
                </button>
                {isCompactLayout && <button type="button" aria-label="Close attachments" onClick={() => setAttachmentsOpen(false)} className="ge-btn ge-btn-small ge-btn-icon"><X /></button>}
              </header>
              {!activeNote.attachments.length && <p className="notepad-drop">{isReadingImages ? 'Reading the pictures…' : 'Drop or paste pictures here. Intel Search reads them with the note.'}</p>}

              {activeNote.attachments.length > 0 && <div className="notepad-images">
                {activeNote.attachments.map((attachment) => (
                  <div key={attachment.id} className="notepad-image">
                    {attachment.dataUrl ? <img src={attachment.dataUrl} alt={attachment.name} />
                      : <p className="notepad-picture-wait" role="status">{isNotepadPictureLost(attachment.id) ? 'This picture is no longer on this device. Remove it, or add it again.' : 'Reading the picture…'}</p>}
                    <div className="notepad-image-name">
                      <div>
                        <strong>{attachment.name}</strong>
                        <small>{Math.round(attachment.size / 1024).toLocaleString()} KB</small>
                      </div>
                      <button type="button" onClick={() => { const text = `Removed ${attachment.name}.`; removeAttachment(activeNote.id, attachment.id); setRemovedImage({ noteId: activeNote.id, text, attachment }); setOfferModels(false); setStatus(text); }} className="ge-btn ge-btn-small ge-btn-danger" aria-label={`Remove ${attachment.name}`} title="Remove image">
                        <X />
                      </button>
                    </div>
                    <label className="ge-field">
                      <input
                        value={attachment.note || ''}
                        onChange={(event) => updateNote(activeNote.id, {
                          attachments: activeNote.attachments.map((item) => item.id === attachment.id ? { ...item, note: event.target.value } : item),
                        })}
                        placeholder="What the picture shows"
                      />
                    </label>
                  </div>
                ))}
              </div>}
              </section>

              <section className="notepad-use" aria-label="Use this note">
              {activeNote.sourceRefs.some(ref=>ref.context)&&<section className="notepad-sources" aria-label="Sources of this note"><h3>Source references</h3>{activeNote.sourceRefs.filter(ref=>ref.context).map((ref,index)=><div key={index}><button type="button" className="notepad-link" onClick={()=>{const target=investigationLaunch(ref.context!);useAppStore.getState().openWindow(target.type,target.title,target.data);}}>{ref.context!.title} ↗</button><p>{ref.context!.kind==='analytics'?'Version '+ref.context!.sourceRevision.slice(0,8)+(ref.context!.unitId?' · exact passage':' · whole file'):ref.context!.kind==='memory'?'Canonical record'+(ref.context!.textRevision?' · version '+ref.context!.textRevision.slice(0,8):' · version not captured'):'Retained '+ref.context!.kind+' context'}</p></div>)}</section>}
                <div className="notepad-new">
                  <button onClick={copyMarkdown} className="ge-btn">
                    <Clipboard /> Copy
                  </button>
                  <button onClick={duplicate} className="ge-btn">
                    <FileText /> Duplicate
                  </button>
                </div>
                <details className="notepad-receives">
                  <summary>What Intel Search receives</summary>
                  <pre>{notepadMarkdownForNote(activeNote)}</pre>
                </details>
                <RelatedMemory featureId="notepad" query={relatedQuery} ownTitle={activeNote.title} subject={activeNote.id} title="Related in Memory" />
              </section>
              </div>
            </aside>
            )}
          </div>
        )}
      </main>
      </div>
    </div>
  );
}
