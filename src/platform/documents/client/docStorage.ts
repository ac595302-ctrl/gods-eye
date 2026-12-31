import { markStorageFull, markStorageOk, STUDIO_DRAFTS } from '../../../store/storageHealth';
import { noJson } from '../../../shared/noJson';
import { appDataSourceId, flushAppMemory, planAppMemoryWrite, writeAppMemory, type AdapterItem } from '../../memory/adapter/appDataAdapter';
import { boundDraftIndex } from '../../studio/shared/draftIndex';
import type { ReceivedAppRecord, RetainedAppRecordRef } from '../../memory/adapter/appDataReceiver';
import type { RetainedOriginal } from '../../workspace/shared/originals';
import { gunzipText, gzipText } from '../../sheets/client/sheetStorage';
import { checkStudioDocument, DOC_SCHEMA, documentStats, type DocFidelityNote, type StudioDocument } from '../shared/docModel';

/**
 * Storage for Report Studio Documents (F-407 C2): localStorage drafts for instant reload resilience + Unified Memory
 * checkpoints with SHA-256 verification and earlier-version listing, plus server open/save for .docx and .odt.
 */

export const DOC_TOPIC = 'Documents';
const DRAFT_PREFIX = 'ge.doc-draft.v1:';
const INDEX_KEY = 'ge.doc-index.v1';

export type DocIndexEntry = { id: string; title: string; updatedAt: number; draftSha256: string; committedSha256?: string; committedAt?: number; words: number; blank?: boolean };
export type DocReference = {
  schema: typeof DOC_SCHEMA;
  id: string;
  title: string;
  words: number;
  blocks: number;
  body: { originalId: string; sha256: string; bytes: number; encoding: 'gzip+json' };
  source?: { format: string; name?: string; sha256?: string; originalId?: string };
  originalId: string;
  originalIds?: string[];
  updatedAt: number;
};

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

export async function docBody(doc: StudioDocument): Promise<{ text: string; sha256: string }> {
  const text = JSON.stringify({ schema: DOC_SCHEMA, doc });
  return { text, sha256: hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))) };
}

export const docMemoryItemId = (docId: string) => `report-studio-document-${docId}`;
export const docMemorySourceId = (docId: string) => appDataSourceId('files', docMemoryItemId(docId));

export function docMemoryItem(reference: DocReference, revision: number): AdapterItem {
  return {
    id: docMemoryItemId(reference.id),
    type: 'file',
    scope: `report-studio-document:${reference.id}`,
    timestamp: revision,
    content: { name: reference.title, type: 'report-studio-document', kind: 'report-studio-document', data: reference, sourceApp: 'Report Studio' },
    memoryContract: { record: 'report', labels: [DOC_TOPIC] },
  };
}

export function saveLocalDocDraft(doc: StudioDocument, sha256: string, committed?: { sha256: string; at: number }, blank = false): void {
  try {
    localStorage.setItem(DRAFT_PREFIX + doc.id, JSON.stringify({ doc, sha256, savedAt: Date.now() }));
    const previous = listLocalDocIndex().find(e => e.id === doc.id);
    const list = listLocalDocIndex().filter(e => e.id !== doc.id);
    // A draft keeps the record of its last confirmed Memory checkpoint until a newer one replaces it.
    const kept = committed ?? (previous?.committedSha256 ? { sha256: previous.committedSha256, at: previous.committedAt ?? 0 } : undefined);
    const stats = documentStats(doc);
    list.unshift({
      id: doc.id,
      title: doc.title,
      updatedAt: Date.now(),
      draftSha256: sha256,
      ...(kept ? { committedSha256: kept.sha256, committedAt: kept.at } : {}),
      words: stats.words,
      // Once listed, an entry stays listed.
      ...(blank && (!previous || previous.blank) ? { blank: true } : {}),
    });
    localStorage.setItem(INDEX_KEY, JSON.stringify(boundDraftIndex(list, id => localStorage.removeItem(DRAFT_PREFIX + id))));
    markStorageOk(STUDIO_DRAFTS);
  } catch { markStorageFull(STUDIO_DRAFTS); /* said beside the save state; the Memory checkpoint still works */ }
}

export function readLocalDocDraft(docId: string): { doc: StudioDocument; sha256: string; savedAt: number } | null {
  try {
    const raw = localStorage.getItem(DRAFT_PREFIX + docId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { doc: unknown; sha256: string; savedAt: number };
    return { doc: checkStudioDocument(parsed.doc), sha256: parsed.sha256, savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

export function listLocalDocIndex(): DocIndexEntry[] {
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function commitStudioDocument(doc: StudioDocument, lastSha256?: string, signal: AbortSignal = new AbortController().signal): Promise<{ status: 'unchanged' | 'queued' | 'confirmed'; sha256: string; at: number }> {
  if (!doc.title.trim()) doc = { ...doc, title: 'Untitled document' }; // saved from the keyboard with the field cleared
  const body = await docBody(doc);
  const now = Date.now();
  if (body.sha256 === lastSha256) return { status: 'unchanged', sha256: body.sha256, at: now };
  const packed = await gzipText(body.text);
  const { retainOriginal } = await import('../../workspace/client/originalClient');
  const original = await retainOriginal(new File([packed], `${doc.id}.doc.json.gz`, { type: 'application/gzip' }), signal, { role: 'record-body' });
  const stats = documentStats(doc);
  const reference: DocReference = {
    schema: DOC_SCHEMA,
    id: doc.id,
    title: doc.title,
    words: stats.words,
    blocks: stats.blocks,
    body: { originalId: original.id, sha256: body.sha256, bytes: new TextEncoder().encode(body.text).byteLength, encoding: 'gzip+json' },
    ...(doc.source ? { source: { format: doc.source.format, ...(doc.source.name ? { name: doc.source.name } : {}), ...(doc.source.sha256 ? { sha256: doc.source.sha256 } : {}), ...(doc.source.originalId ? { originalId: doc.source.originalId } : {}) } } : {}),
    originalId: original.id,
    ...(doc.source?.originalId && doc.source.originalId !== original.id ? { originalIds: [original.id, doc.source.originalId] } : {}),
    updatedAt: now,
  };
  const plan = planAppMemoryWrite('files', docMemoryItem(reference, now));
  if (plan.mode !== 'retained') throw new Error(`Memory does not keep this document: ${plan.reason}`);
  await writeAppMemory(plan);
  // Saved means Memory has the record with this body: one check after sending, never a poll.
  let confirmed = false;
  try {
    await flushAppMemory();
    const receiver = await import('../../memory/adapter/appDataReceiver');
    const ref = await receiver.findRetainedAppRecord(docMemorySourceId(doc.id), signal);
    const received = ref ? await receiver.receiveAppRecord(ref, decodeDocReference, signal) : null;
    confirmed = received?.status === 'received' && received.value.body.sha256 === body.sha256;
  } catch { confirmed = false; }
  if (confirmed) saveLocalDocDraft(doc, body.sha256, { sha256: body.sha256, at: now });
  return { status: confirmed ? 'confirmed' : 'queued', sha256: body.sha256, at: now };
}

export function decodeDocReference(payload: unknown): DocReference | null {
  const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const root = rec(payload);
  const data = [rec(root.content).data, rec(rec(root.data).content).data, root.data].map(rec).find(item => item.schema === DOC_SCHEMA);
  if (!data) return null;
  const body = rec(data.body);
  if (typeof data.id !== 'string' || typeof body.originalId !== 'string' || typeof body.sha256 !== 'string') return null;
  return data as unknown as DocReference;
}

export async function openStoredStudioDocument(docId: string, signal?: AbortSignal): Promise<{ doc: StudioDocument; sha256?: string; saved: boolean }> {
  const local = readLocalDocDraft(docId);
  if (local) {
    // The draft is saved only when it is exactly the last checkpoint Memory confirmed.
    const committed = listLocalDocIndex().find(e => e.id === docId)?.committedSha256;
    return { doc: local.doc, ...(committed ? { sha256: committed } : {}), saved: committed === local.sha256 };
  }
  const receiver = await import('../../memory/adapter/appDataReceiver');
  const ref = await receiver.findRetainedAppRecord(docMemorySourceId(docId), signal);
  if (!ref) throw new Error('This document is not in Memory yet.');
  const received: ReceivedAppRecord<DocReference> = await receiver.receiveAppRecord(ref, decodeDocReference, signal);
  if (received.status !== 'received') throw new Error(received.message);
  const res = await fetch(`/api/workspace/originals/${encodeURIComponent(received.value.body.originalId)}/content`, { signal, credentials: 'same-origin', cache: 'no-store' });
  if (!res.ok) throw new Error(`Memory answered ${res.status}.`);
  const text = await gunzipText(await res.arrayBuffer());
  const sha256 = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  if (sha256 !== received.value.body.sha256) throw new Error('Saved document checksum mismatch.');
  const parsed = JSON.parse(text) as { doc: unknown };
  return { doc: checkStudioDocument(parsed.doc), sha256, saved: true };
}

export async function listDocVersions(docId: string, signal?: AbortSignal): Promise<{ recordId: string; sourceId: string; versions: Array<{ namespace: string; sha256: string; bytes: number; savedAt: number; current?: boolean }> }> {
  const receiver = await import('../../memory/adapter/appDataReceiver');
  const ref: RetainedAppRecordRef | null = await receiver.findRetainedAppRecord(docMemorySourceId(docId), signal);
  if (!ref) return { recordId: '', sourceId: docMemorySourceId(docId), versions: [] };
  const query = new URLSearchParams({ sourceId: ref.sourceId, payloadOffset: '0' });
  const response = await fetch(`/api/world-memory/records/${encodeURIComponent(ref.recordId)}?${query}`, { signal, credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok) return { recordId: ref.recordId, sourceId: ref.sourceId, versions: [] };
  const data = (await response.json()) as { payloads?: Array<{ namespace: string; sha256: string; byteSize: number; createdAt: string }> };
  const versions = (data.payloads ?? [])
    .filter(item => item.namespace.startsWith('saved-file-'))
    .map(item => ({
      namespace: item.namespace,
      sha256: item.sha256,
      bytes: item.byteSize,
      savedAt: Date.parse(item.createdAt) || 0,
      ...(item.namespace === ref.namespace ? { current: true } : {}),
    }));
  return { recordId: ref.recordId, sourceId: ref.sourceId, versions };
}

export async function readDocVersion(target: { recordId: string; sourceId: string; namespace: string; title: string }, signal?: AbortSignal): Promise<StudioDocument> {
  const receiver = await import('../../memory/adapter/appDataReceiver');
  const received = await receiver.receiveAppRecord(target, decodeDocReference, signal);
  if (received.status !== 'received') throw new Error(received.message);
  const res = await fetch(`/api/workspace/originals/${encodeURIComponent(received.value.body.originalId)}/content`, { signal, credentials: 'same-origin', cache: 'no-store' });
  if (!res.ok) throw new Error(`Memory answered ${res.status}.`);
  const text = await gunzipText(await res.arrayBuffer());
  const sha256 = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  if (sha256 !== received.value.body.sha256) throw new Error('This earlier version does not match its checksum.');
  const parsed = JSON.parse(text) as { doc: unknown };
  return checkStudioDocument(parsed.doc);
}

export async function openDocFileBytes(file: File, id: string, signal?: AbortSignal): Promise<{ doc: StudioDocument; original?: RetainedOriginal }> {
  const opening = fetch(`/api/documents/open?${new URLSearchParams({ name: file.name, id })}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
    signal,
    credentials: 'same-origin',
  });
  const keeping = import('../../workspace/client/originalClient').then(m => m.retainOriginal(file, signal)).catch(() => undefined); // The caller says it (originalNotKept).
  const response = await opening;
  if (!response.ok) throw new Error(((await response.json().catch(noJson)) as { error?: string }).error || `Could not open document (${response.status}).`);
  const { doc } = (await response.json()) as { doc: StudioDocument };
  const original = await keeping;
  if (original && doc.source) doc.source.originalId = original.id;
  return { doc: checkStudioDocument(doc), original };
}

export async function saveDocFileBytes(doc: StudioDocument, format: 'docx' | 'odt', signal?: AbortSignal): Promise<{ blob: Blob; name: string; fidelity: DocFidelityNote[] }> {
  const response = await fetch(`/api/documents/save?${new URLSearchParams({ format })}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: JSON.stringify(doc),
    signal,
    credentials: 'same-origin',
  });
  if (!response.ok) throw new Error(((await response.json().catch(noJson)) as { error?: string }).error || `Could not save document (${response.status}).`);
  const disposition = response.headers.get('content-disposition') || '';
  const encoded = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1];
  let fidelity: DocFidelityNote[] = [];
  try {
    fidelity = JSON.parse(decodeURIComponent(response.headers.get('x-document-fidelity') || '%5B%5D'));
  } catch {
    fidelity = [];
  }
  return { blob: await response.blob(), name: encoded ? decodeURIComponent(encoded) : `${doc.title || 'Document'}.${format}`, fidelity };
}

export function findDocOrigin(documentId: string): { id: string; title: string } | null {
  const local = listLocalDocIndex().find(item => item.id === documentId);
  return local ? { id: local.id, title: local.title } : null;
}
