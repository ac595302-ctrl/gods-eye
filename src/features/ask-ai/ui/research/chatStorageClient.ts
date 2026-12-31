import { noJson } from '../../../../shared/noJson';
/** Client for /api/connectors/research/storage (server: research/chatStorageRoutes.ts), shared by Settings → Data and the
 * Recycle Bin. Reads measure folder sizes only; nothing here starts a model. */
export const chatStorageBase = '/api/connectors/research/storage';
export interface ChatStorageChat { id: string; title: string; archived: boolean; trashedAt?: string; trashVersion?: string; updatedAt: string; messageCount: number; recordBytes: number; fileBytes?: number; engines: string[]; folderBytes: number; inDrive?: boolean }
export interface ChatStorageReport {
  measuredAt: string; complete: boolean; savedChatsFileBytes: number;
  chats: ChatStorageChat[];
  leftoverFolders: Array<{ engine: string; key: string; bytes: number }>; temporaryFolders: Array<{ name: string; bytes: number }>;
  related: Array<{ id: string; label: string; bytes: number; note: string }>;
  totals: { chats: number; chatFolders: number; leftovers: number; temporary: number; related: number; trash?: number };
}
export const formatBytes = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(0)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(2)} GB`;
export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
export async function storageCall<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const value = await response.json().catch(noJson);
  if (!response.ok) throw Object.assign(new Error(value.error || `The request did not complete (HTTP ${response.status}).`), { status: response.status });
  return value as T;
}

/** Rows, group confirmations and Undo all submit the move the operator reviewed. */
export async function changeTrashedChats(action: 'restore' | 'delete', rows: Pick<ChatStorageChat, 'id' | 'trashVersion'>[]) {
  const chats = rows.map(({ id, trashVersion }) => {
    if (!trashVersion) throw new Error('Refresh Trash to verify these chats.');
    return { id, trashVersion };
  });
  return storageCall<{ restored?: number; deleted?: number; report: ChatStorageReport }>(
    `${chatStorageBase}/trash/${action}`, action === 'restore' ? { chats } : { confirm: true, chats });
}
