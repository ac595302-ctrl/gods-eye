import { useCallback, useMemo } from 'react';
import { AppData, useAppStore } from '../store/useAppStore';
import {isEchoMemoContent,type EchoMemoLifecycle} from '../shared/echoMemoLifecycle';
import {useEchoMemoLifecycle} from '../features/echo-memos/runtime/useEchoMemoLifecycle';
import {moveEchoMemoCompatibility} from '../features/echo-memos/runtime/echoMemoCompatibility';
import type { AppDataAdmissionReceipt } from '../store/appDataRetention';
import { withdrawAppMemory, type AppMemoryContract } from '../platform/memory/adapter/appDataAdapter';

/** Why a file cannot go back, in words a person can act on. */
const restoreRefused = (reason?: AppDataAdmissionReceipt['reason']) => reason === 'item-too-large' ? 'It is larger than one saved file may be.'
  : reason === 'not-serializable' ? 'Its content cannot be read.'
  : 'There is no room for it: delete or export other saved files, then restore it.';

export interface SystemFile {
  id: string;
  name: string;
  type: string;
  kind?: string;
  data: any;
  sourceApp: string;
  timestamp: number;
  scope?: string;
  projectToWorldMemory?: boolean;
  /** Typed Memory contract (record type, sensitivity, policy) carried through trash/restore. */
  memoryContract?: AppMemoryContract;
  memoryLifecycle?:EchoMemoLifecycle;
}

const EMPTY_APP_DATA: AppData[] = [];

function cleanText(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function titleFromKind(kind: string) {
  return kind
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function inferMimeType(kind: string, content: any) {
  const explicitType = cleanText(content?.type);
  if (explicitType.includes('/')) return explicitType;
  if (kind.includes('json') || kind.includes('bundle') || typeof content === 'object') return 'application/json';
  return explicitType || 'text/plain';
}

export function normalizeAppDataToSystemFile(item: AppData): SystemFile {
  const content = item.content || {};
  const kind = cleanText(content.kind) || cleanText(content.storageType) || cleanText(item.type) || 'file';
  const data = content.data ?? content.payload ?? content.fileData ?? content;
  const artifactCount = Number(content.artifactCount || content.includedArtifacts?.length || 0);
  const generatedName = artifactCount
    ? `${cleanText(content.sceneName) || 'Scene'} Evidence Bundle (${artifactCount})`
    : titleFromKind(kind);
  const name = cleanText(content.name)
    || cleanText(content.title)
    || cleanText(data?.name)
    || cleanText(data?.title)
    || generatedName;
  const sourceApp = cleanText(content.sourceApp)
    || cleanText(content.source)
    || cleanText(content.appId)
    || cleanText(content.sceneName)
    || titleFromKind(kind);

  return {
    id: item.id,
    name,
    type: inferMimeType(kind, content),
    kind,
    data,
    sourceApp,
    timestamp: item.timestamp,
    ...(item.scope ? { scope:item.scope } : {}),
    ...(content.memoryProjection === 'none' ? {projectToWorldMemory:false} : {}),
    ...(item.memoryContract ? { memoryContract:item.memoryContract } : {}),
  };
}

export function useSaveFile() {
  const addAppData = useAppStore((state) => state.addAppData);
  return useCallback((name: string, type: string, data: any, sourceApp: string, options?: { id?: string; scope?: string; projectToWorldMemory?: boolean; memory?: AppMemoryContract; onDelivered?:(error:Error|null)=>void }) => {
    // An explicit scope names one artifact: a re-save revises that record instead
    // of minting another file and another canonical source for the same work.
    const existing = options?.scope ? (useAppStore.getState().storage.files || []).find(item => item.scope === options.scope) : undefined;
    // A caller with a stable artifact ID (e.g. a Studio report) shares it with that
    // artifact's own canonical retention, so Files adds no second record.
    const id = existing?.id || options?.id || crypto.randomUUID();
    return addAppData('files', {
      id, type: 'file',
      scope: options?.scope || 'retained-file:' + id,
      content: { name, type, kind: type, data, sourceApp, ...(options?.projectToWorldMemory === false ? {memoryProjection:'none'} : {}) }
    }, {
      ...(options?.projectToWorldMemory === false ? { projectToWorldMemory: false } : {}),
      ...(options?.memory ? { memory: options.memory } : {}),
      ...(options?.onDelivered ? {onDelivered: options.onDelivered} : {}),
    });
  }, [addAppData]);
}

export function useFileSystem(echoLifecycle=false) {
  const fileItems = useAppStore((state) => state.storage.files ?? EMPTY_APP_DATA);
  const trashItems = useAppStore((state) => state.storage.trash ?? EMPTY_APP_DATA);
  const addAppData = useAppStore((state) => state.addAppData);
  const removeAppData = useAppStore((state) => state.removeAppData);
  const updateAppData = useAppStore((state) => state.updateAppData);
  const saveFile = useSaveFile();
  
  const memoStatus=useEchoMemoLifecycle(echoLifecycle,fileItems,trashItems);
  const files: SystemFile[] = useMemo(() => fileItems.map(item=>({...normalizeAppDataToSystemFile(item),memoryLifecycle:memoStatus[item.id]})), [fileItems,memoStatus]);

  const trashFiles: SystemFile[] = useMemo(() => trashItems.map(item=>({...normalizeAppDataToSystemFile(item),memoryLifecycle:memoStatus[item.id]})), [trashItems,memoStatus]);

  /** Empty when the file is in Trash; otherwise why it stays in its place. */
  const trashFile = useCallback(async (id: string): Promise<string> => {
    // Read from the live store so rapid successive trash operations do not
    // act on a stale render snapshot of the file list.
    const liveItems = useAppStore.getState().storage.files || [];
    const liveFile = liveItems.find((item) => item.id === id);
    if (!liveFile) return 'This file is no longer available.';
    if(isEchoMemoContent(liveFile.content))return moveEchoMemoCompatibility(id,'move');
    const file = normalizeAppDataToSystemFile(liveFile);

    // Add to trash
    const admitted = addAppData('trash', {
      id: liveFile.id, scope: file.scope || 'retained-file:' + liveFile.id,
      type: 'file',
      content: { name: file.name, type: file.type, kind: file.kind, data: file.data, sourceApp: file.sourceApp, ...(file.projectToWorldMemory===false?{memoryProjection:'none'}:{}) },
      ...(file.memoryContract ? { memoryContract: file.memoryContract } : {}),
    },file.projectToWorldMemory===false?{projectToWorldMemory:false}:undefined);
    if(admitted.status==='rejected')return admitted.reason==='item-too-large'?'It is larger than one file in Trash may be.':'Trash has no room for it. Empty Trash, then try again.';

    // Remove from files
    removeAppData('files', id);
    return '';
  }, [addAppData, removeAppData]);

  /** Empty when the file is back in its place; otherwise why it stays in Trash. */
  const restoreFile = useCallback(async (id: string): Promise<string> => {
    const liveFile = (useAppStore.getState().storage.trash || []).find(item => item.id === id);
    if (!liveFile) return 'This file is no longer in Trash.';
    if(isEchoMemoContent(liveFile.content))return moveEchoMemoCompatibility(id,'restore');
    const file = normalizeAppDataToSystemFile(liveFile);
    
    // Add back to files
    const admitted = addAppData('files', {
      id,
      scope: file.scope || 'retained-file:' + id,
      type: 'file',
      content: { name: file.name, type: file.type, kind: file.kind, data: file.data, sourceApp: file.sourceApp, ...(file.projectToWorldMemory===false?{memoryProjection:'none'}:{}) }
    },{
      ...(file.projectToWorldMemory===false?{projectToWorldMemory:false}:{}),
      // Restore replays the original record type and policy (never a weaker default).
      ...(file.memoryContract?{memory:file.memoryContract}:{}),
    });
    if(admitted.status==='rejected')return restoreRefused(admitted.reason);

    // Remove from trash
    removeAppData('trash', id);
    return '';
  }, [addAppData, removeAppData]);

  const permanentlyDeleteFile = useCallback(async (id: string):Promise<string> => {
    const item=(useAppStore.getState().storage.trash||[]).find(entry=>entry.id===id);
    if(!item)return 'This file is no longer in Trash.';
    if(isEchoMemoContent(item.content))return moveEchoMemoCompatibility(id,'delete');
    removeAppData('trash', id);
    // Trash stays restorable in Memory (a withdrawn source cannot be re-retained);
    // permanent deletion is the operator's explicit withdrawal of the saved file.
    void withdrawAppMemory('files', id, 'user_permanently_deleted_file')
      .catch((error) => console.warn('Unified Memory withdrawal of a deleted file failed.', { id, error }));
    return '';
  }, [removeAppData]);

  const updateFile = useCallback((id: string, updates: Partial<Omit<SystemFile, 'id' | 'timestamp'>>) => {
    const file = files.find(f => f.id === id);
    if (!file) return;
    
    updateAppData('files', id, {
      content: {
        name: updates.name ?? file.name,
        type: updates.type ?? file.type,
        kind: updates.kind ?? file.kind,
        data: updates.data ?? file.data,
        sourceApp: updates.sourceApp ?? file.sourceApp,
        ...(file.projectToWorldMemory===false?{memoryProjection:'none'}:{}),
      }
    });
  }, [files, updateAppData]);

  return { 
    files, 
    trashFiles, 
    saveFile, 
    trashFile, 
    restoreFile, 
    permanentlyDeleteFile, 
    updateFile 
  };
}
