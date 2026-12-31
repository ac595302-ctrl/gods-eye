import { NOTEPAD_ID, NOTEPAD_PREFIX, NOTEPAD_BODY_LIMIT, NOTEPAD_SNAPSHOT_LIMIT, notepadReadRefSchema, notepadSnapshotSchema, type NotepadSnapshot, type NotepadHeader, type NotepadScopeResult, type NotepadSaveRequest } from '../../../shared/notepadRetention';
import { storedNotepadPictures } from '../../../store/notepadPictures';
import { storageCall } from '../../ask-ai/ui/research/chatStorageClient';
import { noJson } from '../../../shared/noJson';
import { notifyWorldMemoryRevoked } from '../../unified-memory/runtime/worldMemoryInvalidation';
import { investigationContextSchema } from '../../../shared/investigationContext';
import { appDataSourceId } from '../../../platform/memory/adapter/appDataAdapter';
import { APP_MEMORY_RECEIVE_CONTRACT, receiveAppRecord, type ReceivedAppRecord, type RetainedAppRecordRef } from '../../../platform/memory/adapter/appDataReceiver';
import type { NotepadNote, NotepadSourceRef } from '../../../store/useNotepadStore';

/** A note or goal saved to Unified Memory opens again in Notepad (18 Dec 2026: Save to Memory sent notes, but nothing
 * read them back). The record keeps the note's title, text, tags, source references and the names of its images; the
 * image bytes were not kept with it, so a note opened from Memory names the images it had. The note keeps its own ID,
 * so saving it again updates the same record. */
export const NOTEPAD_MEMORY_FEATURE = 'notepad-notes';
const SCOPE = 'notepad-note:';
const ID = /^[A-Za-z0-9_-]{1,180}$/;
const asRecord = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, limit: number) => typeof value === 'string' ? value.slice(0, limit) : '';

export interface RetainedNotepadNote { note: NotepadNote; imagesNotKept: string[]; savedAt: number; header?: NotepadHeader }

function sourceRef(value: unknown): NotepadSourceRef | null {
  const ref = asRecord(value), source = text(ref.source, 400);
  if (!source) return null;
  const context = ref.context === undefined ? undefined : investigationContextSchema.safeParse(ref.context);
  return { source, createdAt: Number.isFinite(ref.createdAt) ? Number(ref.createdAt) : 0,
    ...(text(ref.title, 400) ? { title: text(ref.title, 400) } : {}), ...(text(ref.locator, 2_000) ? { locator: text(ref.locator, 2_000) } : {}),
    ...(context?.success ? { context: context.data } : {}) };
}

/** The exact note a Notepad record keeps, or null for any other shape. */
export function decodeNotepadRecord(payload: unknown): RetainedNotepadNote | null {
  // The adapter's payload, read as written or inside the record's data wrapper.
  const outer = asRecord(payload), root = outer.feature ? outer : asRecord(outer.data), content = asRecord(root.content);
  const scope = text(root.scope, 260), id = scope.startsWith(SCOPE) ? scope.slice(SCOPE.length) : '';
  const savedAt = Number(root.timestamp);
  if (root.feature !== NOTEPAD_MEMORY_FEATURE || !ID.test(id) || !Number.isFinite(savedAt) || typeof content.body !== 'string') return null;
  if (typeof root.id!=='string'||!ID.test(root.id)||content.body.length>NOTEPAD_BODY_LIMIT) return null;
  if (content.schema==='gods-eye.notepad.v2') {
    const parsed=notepadSnapshotSchema.safeParse(content);
    if(!parsed.success||parsed.data.noteId!==id)return null;
    const {noteId, schema: _schema, missingImages, ...snapshot}=parsed.data;
    return {savedAt,imagesNotKept:missingImages,note:{...snapshot,id:noteId,lastMemoryId:root.id,missingMemoryImages:missingImages}};
  }
  if (content.schema!==undefined || typeof content.title==='string'&&content.title.length>300 ||
      Array.isArray(content.tags)&&content.tags.filter(tag=>typeof tag==='string'&&tag.trim()).length>24 ||
      Array.isArray(content.sourceRefs)&&content.sourceRefs.length>24 ||
      Array.isArray(content.attachments)&&content.attachments.length>12) return null;
  const kind = content.kind === 'goal' ? 'goal' : 'note';
  const tags = Array.isArray(content.tags) ? content.tags.filter((tag): tag is string => typeof tag === 'string' && Boolean(tag.trim())).slice(0, 24) : [];
  const rawRefs=Array.isArray(content.sourceRefs)?content.sourceRefs:[];
  if(rawRefs.some(value=>{const ref=asRecord(value);return typeof ref.source!=='string'||!ref.source.trim()||ref.source.length>400||typeof ref.title==='string'&&ref.title.length>400||typeof ref.locator==='string'&&ref.locator.length>2000||ref.context!==undefined&&!investigationContextSchema.safeParse(ref.context).success;}))return null;
  const sourceRefs = rawRefs.map(sourceRef).filter((ref): ref is NotepadSourceRef => Boolean(ref));
  const imagesNotKept = (Array.isArray(content.attachments) ? content.attachments : []).map(item => text(asRecord(item).name, 300)).filter(Boolean).slice(0, 12);
  return { savedAt, imagesNotKept, note: { id, kind, title: text(content.title, 300) || (kind === 'goal' ? 'Goal' : 'Note'), body: content.body, tags, attachments: [], sourceRefs,
    pinned: false, completed: kind === 'goal' && content.completed === true, createdAt: savedAt, updatedAt: savedAt, lastMemoryId: root.id, missingMemoryImages: imagesNotKept } };
}

/** The record of a saved note, from its canonical object's metadata (Unified Files' Open in Notepad). */
export function notepadRecordRef(object: { id: string; displayLabel: string; metadata: Record<string, unknown> }): RetainedAppRecordRef | null {
  const sourceId = object.metadata.originSourceId, namespace = object.metadata.payloadNamespace;
  return typeof sourceId === 'string' && sourceId.startsWith(appDataSourceId(NOTEPAD_MEMORY_FEATURE, '')) && typeof namespace === 'string' && namespace
    ? { recordId: object.id, sourceId, namespace, title: object.displayLabel } : null;
}

/** Reads one saved note. Only Notepad's own records are read. */
export async function readNotepadRecord(ref: unknown, signal?: AbortSignal, deps?: { receive: typeof receiveAppRecord }): Promise<ReceivedAppRecord<RetainedNotepadNote> | { status: 'unsupported'; message: string }> {
  const raw=asRecord(ref),parsed=notepadReadRefSchema.safeParse({recordId:raw.recordId,sourceId:raw.sourceId,namespace:raw.namespace,...(raw.pin?{pin:raw.pin}:{})});
  if(!parsed.success)return {status:'unsupported',message:'This record is not a saved note.'};
  const wanted={...parsed.data,title:String(raw.title||'')};
  if(deps)return deps.receive(wanted,payload=>{
    const decoded=decodeNotepadRecord(payload);
    return decoded&&NOTEPAD_PREFIX+decoded.note.lastMemoryId===wanted.sourceId?decoded:null;
  },signal);
  const result=await storageCall<{header:NotepadHeader;payload:unknown}>('/api/world-memory/notepad/open',parsed.data,signal);
  signal?.throwIfAborted();
  const decoded=decodeNotepadRecord(result.payload);
  if(!decoded||!result.header||result.header.recordId!==wanted.recordId||result.header.sourceId!==wanted.sourceId||
    result.header.namespace!==wanted.namespace||wanted.pin&&result.header.pin!==wanted.pin||
    !/^[a-f0-9]{64}$/.test(result.header.pin)||result.header.noteId!==decoded.note.id||
    result.header.itemId!==decoded.note.lastMemoryId||NOTEPAD_PREFIX+result.header.itemId!==wanted.sourceId)
    return {status:'unsupported',message:'The saved note identity or format could not be verified.'};
  decoded.savedAt=result.header.savedAt;decoded.header=result.header;
  decoded.note.lastMemoryPin=result.header.pin;
  return {status:'received',contract:APP_MEMORY_RECEIVE_CONTRACT,ref:wanted,value:decoded};
}

export async function createNotepadSnapshot(note:NotepadNote,signal:AbortSignal):Promise<NotepadSnapshot>{
 const ids=note.attachments.filter(item=>item.stored).map(item=>item.id);
 const kept=ids.length?await storedNotepadPictures(ids,signal):new Map<string,string>();
 signal.throwIfAborted();
 const attachments=note.attachments.map(({stored:_stored,dataUrl,...item})=>{
   const picture=_stored?kept.get(item.id):dataUrl;
   if(_stored&&dataUrl&&picture!==dataUrl)throw Error('An attached picture changed on this device. Reopen the note before saving.');
   if(!picture)throw Error('An attached image is missing or could not be read. The note remains on this device.');
   return {...item,dataUrl:picture};
 });
 const result=notepadSnapshotSchema.safeParse({schema:'gods-eye.notepad.v2',noteId:note.id,kind:note.kind,title:note.title,body:note.body,
   tags:note.tags,sourceRefs:note.sourceRefs,attachments,missingImages:note.missingMemoryImages??[],completed:note.completed,pinned:note.pinned,
   createdAt:note.createdAt,updatedAt:note.updatedAt});
 if(!result.success)throw Error('This note exceeds the supported saved format. Its local content is preserved.');
 return result.data;
}
export async function resolveNotepadScope(noteId:string,signal:AbortSignal):Promise<NotepadScopeResult>{
 if(!NOTEPAD_ID.test(noteId))throw Error('Invalid note identity.');
 const result=await storageCall<NotepadScopeResult>('/api/world-memory/notepad/scope?noteId='+encodeURIComponent(noteId),undefined,signal);
 if(result.state==='absent')return result;
 const header=result.header;
 if(result.state!=='available'||!header||header.noteId!==noteId||NOTEPAD_PREFIX+header.itemId!==header.sourceId||
   !/^[a-f0-9]{64}$/.test(header.pin))throw Error('The existing saved note could not be verified.');
 return result;
}
export async function saveNotepadSnapshot(input:NotepadSaveRequest,signal:AbortSignal):Promise<NotepadHeader>{
 const text=JSON.stringify(input);
 if(new TextEncoder().encode(text).length>NOTEPAD_SNAPSHOT_LIMIT)throw Error('This complete note exceeds the retention limit. It remains here.');
 const response=await fetch('/api/world-memory/notepad/save',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',signal,
   headers:{'Content-Type':'application/octet-stream'},body:new Blob([text])});
 const value=await response.json().catch(noJson);
 if(!response.ok)throw Error(value.error||'Memory could not confirm the save.');
 if(value.noteId!==input.snapshot.noteId||value.itemId!==input.itemId||value.sourceId!==NOTEPAD_PREFIX+input.itemId||
   !/^[a-f0-9]{64}$/.test(value.pin))throw Error('Memory did not confirm the exact saved note.');
 notifyWorldMemoryRevoked();
 return value as NotepadHeader;
}
