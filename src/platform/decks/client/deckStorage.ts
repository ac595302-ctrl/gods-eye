import { markStorageFull, markStorageOk, STUDIO_DRAFTS } from '../../../store/storageHealth';
import { noJson } from '../../../shared/noJson';
import { appDataSourceId, flushAppMemory, planAppMemoryWrite, writeAppMemory, type AdapterItem } from '../../memory/adapter/appDataAdapter';
import { boundDraftIndex } from '../../studio/shared/draftIndex';
import type { ReceivedAppRecord, RetainedAppRecordRef } from '../../memory/adapter/appDataReceiver';
import type { RetainedOriginal } from '../../workspace/shared/originals';
import { gunzipText, gzipText } from '../../sheets/client/sheetStorage';
import { checkDeckDocument, DECK_SCHEMA, deckStats, type DeckDocument, type DeckFidelityNote } from '../shared/deckModel';

/**
 * Storage for Report Studio Decks (F-407 C3): localStorage drafts + Unified Memory checkpoints with SHA-256
 * verification and earlier-version restore, plus server open/save for .pptx and .odp.
 */

export const DECK_TOPIC = 'Decks';
const DRAFT_PREFIX = 'ge.deck-draft.v1:';
const INDEX_KEY = 'ge.deck-index.v1';

export type DeckIndexEntry = { id: string; title: string; updatedAt: number; draftSha256: string; committedSha256?: string; committedAt?: number; slides: number; blank?: boolean };
export type DeckReference = {
  schema: typeof DECK_SCHEMA;
  id: string;
  title: string;
  slides: number;
  words: number;
  body: { originalId: string; sha256: string; bytes: number; encoding: 'gzip+json' };
  source?: { format: string; name?: string; sha256?: string; originalId?: string };
  originalId: string;
  originalIds?: string[];
  updatedAt: number;
};

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

export async function deckBody(deck: DeckDocument): Promise<{ text: string; sha256: string }> {
  const text = JSON.stringify({ schema: DECK_SCHEMA, deck });
  return { text, sha256: hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))) };
}

export const deckMemoryItemId = (deckId: string) => `report-studio-deck-${deckId}`;
export const deckMemorySourceId = (deckId: string) => appDataSourceId('files', deckMemoryItemId(deckId));

export function deckMemoryItem(reference: DeckReference, revision: number): AdapterItem {
  return {
    id: deckMemoryItemId(reference.id),
    type: 'file',
    scope: `report-studio-deck:${reference.id}`,
    timestamp: revision,
    content: { name: reference.title, type: 'report-studio-deck', kind: 'report-studio-deck', data: reference, sourceApp: 'Report Studio' },
    memoryContract: { record: 'report', labels: [DECK_TOPIC] },
  };
}

export function saveLocalDeckDraft(deck: DeckDocument, sha256: string, committed?: { sha256: string; at: number }, blank = false): void {
  try {
    localStorage.setItem(DRAFT_PREFIX + deck.id, JSON.stringify({ deck, sha256, savedAt: Date.now() }));
    const previous = listLocalDeckIndex().find(e => e.id === deck.id);
    const list = listLocalDeckIndex().filter(e => e.id !== deck.id);
    // A draft keeps the record of its last confirmed Memory checkpoint until a newer one replaces it.
    const kept = committed ?? (previous?.committedSha256 ? { sha256: previous.committedSha256, at: previous.committedAt ?? 0 } : undefined);
    list.unshift({
      id: deck.id,
      title: deck.title,
      updatedAt: Date.now(),
      draftSha256: sha256,
      ...(kept ? { committedSha256: kept.sha256, committedAt: kept.at } : {}),
      slides: deck.slides.length,
      // Once listed, an entry stays listed.
      ...(blank && (!previous || previous.blank) ? { blank: true } : {}),
    });
    localStorage.setItem(INDEX_KEY, JSON.stringify(boundDraftIndex(list, id => localStorage.removeItem(DRAFT_PREFIX + id))));
    markStorageOk(STUDIO_DRAFTS);
  } catch { markStorageFull(STUDIO_DRAFTS); /* said beside the save state; the Memory checkpoint still works */ }
}

export function readLocalDeckDraft(deckId: string): { deck: DeckDocument; sha256: string; savedAt: number } | null {
  try {
    const raw = localStorage.getItem(DRAFT_PREFIX + deckId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { deck: unknown; sha256: string; savedAt: number };
    return { deck: checkDeckDocument(parsed.deck), sha256: parsed.sha256, savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

export function listLocalDeckIndex(): DeckIndexEntry[] {
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function commitDeckDocument(deck: DeckDocument, lastSha256?: string, signal: AbortSignal = new AbortController().signal): Promise<{ status: 'unchanged' | 'queued' | 'confirmed'; sha256: string; at: number }> {
  if (!deck.title.trim()) deck = { ...deck, title: 'Untitled deck' }; // saved from the keyboard with the field cleared
  const body = await deckBody(deck);
  const now = Date.now();
  if (body.sha256 === lastSha256) return { status: 'unchanged', sha256: body.sha256, at: now };
  const packed = await gzipText(body.text);
  const { retainOriginal } = await import('../../workspace/client/originalClient');
  const original = await retainOriginal(new File([packed], `${deck.id}.deck.json.gz`, { type: 'application/gzip' }), signal, { role: 'record-body' });
  const stats = deckStats(deck);
  const reference: DeckReference = {
    schema: DECK_SCHEMA,
    id: deck.id,
    title: deck.title,
    slides: stats.slides,
    words: stats.words,
    body: { originalId: original.id, sha256: body.sha256, bytes: new TextEncoder().encode(body.text).byteLength, encoding: 'gzip+json' },
    ...(deck.source ? { source: { format: deck.source.format, ...(deck.source.name ? { name: deck.source.name } : {}), ...(deck.source.sha256 ? { sha256: deck.source.sha256 } : {}), ...(deck.source.originalId ? { originalId: deck.source.originalId } : {}) } } : {}),
    originalId: original.id,
    ...(deck.source?.originalId && deck.source.originalId !== original.id ? { originalIds: [original.id, deck.source.originalId] } : {}),
    updatedAt: now,
  };
  const plan = planAppMemoryWrite('files', deckMemoryItem(reference, now));
  if (plan.mode !== 'retained') throw new Error(`Memory does not keep this deck: ${plan.reason}`);
  await writeAppMemory(plan);
  // Saved means Memory has the record with this body: one check after sending, never a poll.
  let confirmed = false;
  try {
    await flushAppMemory();
    const receiver = await import('../../memory/adapter/appDataReceiver');
    const ref = await receiver.findRetainedAppRecord(deckMemorySourceId(deck.id), signal);
    const received = ref ? await receiver.receiveAppRecord(ref, decodeDeckReference, signal) : null;
    confirmed = received?.status === 'received' && received.value.body.sha256 === body.sha256;
  } catch { confirmed = false; }
  if (confirmed) saveLocalDeckDraft(deck, body.sha256, { sha256: body.sha256, at: now });
  return { status: confirmed ? 'confirmed' : 'queued', sha256: body.sha256, at: now };
}

export function decodeDeckReference(payload: unknown): DeckReference | null {
  const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const root = rec(payload);
  const data = [rec(root.content).data, rec(rec(root.data).content).data, root.data].map(rec).find(item => item.schema === DECK_SCHEMA);
  if (!data) return null;
  const body = rec(data.body);
  if (typeof data.id !== 'string' || typeof body.originalId !== 'string' || typeof body.sha256 !== 'string') return null;
  return data as unknown as DeckReference;
}

export async function openStoredDeckDocument(deckId: string, signal?: AbortSignal): Promise<{ deck: DeckDocument; sha256?: string; saved: boolean }> {
  const local = readLocalDeckDraft(deckId);
  if (local) {
    // The draft is saved only when it is exactly the last checkpoint Memory confirmed.
    const committed = listLocalDeckIndex().find(e => e.id === deckId)?.committedSha256;
    return { deck: local.deck, ...(committed ? { sha256: committed } : {}), saved: committed === local.sha256 };
  }
  const receiver = await import('../../memory/adapter/appDataReceiver');
  const ref = await receiver.findRetainedAppRecord(deckMemorySourceId(deckId), signal);
  if (!ref) throw new Error('This deck is not in Memory yet.');
  const received: ReceivedAppRecord<DeckReference> = await receiver.receiveAppRecord(ref, decodeDeckReference, signal);
  if (received.status !== 'received') throw new Error(received.message);
  const res = await fetch(`/api/workspace/originals/${encodeURIComponent(received.value.body.originalId)}/content`, { signal, credentials: 'same-origin', cache: 'no-store' });
  if (!res.ok) throw new Error(`Memory answered ${res.status}.`);
  const text = await gunzipText(await res.arrayBuffer());
  const sha256 = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  if (sha256 !== received.value.body.sha256) throw new Error('Saved deck checksum mismatch.');
  const parsed = JSON.parse(text) as { deck: unknown };
  return { deck: checkDeckDocument(parsed.deck), sha256, saved: true };
}

export async function listDeckVersions(deckId: string, signal?: AbortSignal): Promise<{ recordId: string; sourceId: string; versions: Array<{ namespace: string; sha256: string; bytes: number; savedAt: number; current?: boolean }> }> {
  const receiver = await import('../../memory/adapter/appDataReceiver');
  const ref: RetainedAppRecordRef | null = await receiver.findRetainedAppRecord(deckMemorySourceId(deckId), signal);
  if (!ref) return { recordId: '', sourceId: deckMemorySourceId(deckId), versions: [] };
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

export async function readDeckVersion(target: { recordId: string; sourceId: string; namespace: string; title: string }, signal?: AbortSignal): Promise<DeckDocument> {
  const receiver = await import('../../memory/adapter/appDataReceiver');
  const received = await receiver.receiveAppRecord(target, decodeDeckReference, signal);
  if (received.status !== 'received') throw new Error(received.message);
  const res = await fetch(`/api/workspace/originals/${encodeURIComponent(received.value.body.originalId)}/content`, { signal, credentials: 'same-origin', cache: 'no-store' });
  if (!res.ok) throw new Error(`Memory answered ${res.status}.`);
  const text = await gunzipText(await res.arrayBuffer());
  const sha256 = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  if (sha256 !== received.value.body.sha256) throw new Error('This earlier version does not match its checksum.');
  const parsed = JSON.parse(text) as { deck: unknown };
  return checkDeckDocument(parsed.deck);
}

export async function openDeckFileBytes(file: File, id: string, signal?: AbortSignal): Promise<{ deck: DeckDocument; original?: RetainedOriginal }> {
  const opening = fetch(`/api/decks/open?${new URLSearchParams({ name: file.name, id })}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
    signal,
    credentials: 'same-origin',
  });
  const keeping = import('../../workspace/client/originalClient').then(m => m.retainOriginal(file, signal)).catch(() => undefined); // The caller says it (originalNotKept).
  const response = await opening;
  if (!response.ok) throw new Error(((await response.json().catch(noJson)) as { error?: string }).error || `Could not open deck (${response.status}).`);
  const { deck } = (await response.json()) as { deck: DeckDocument };
  const original = await keeping;
  if (original && deck.source) deck.source.originalId = original.id;
  return { deck: checkDeckDocument(deck), original };
}

export async function saveDeckFileBytes(deck: DeckDocument, format: 'pptx' | 'odp', signal?: AbortSignal): Promise<{ blob: Blob; name: string; fidelity: DeckFidelityNote[] }> {
  const response = await fetch(`/api/decks/save?${new URLSearchParams({ format })}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: JSON.stringify(deck),
    signal,
    credentials: 'same-origin',
  });
  if (!response.ok) throw new Error(((await response.json().catch(noJson)) as { error?: string }).error || `Could not save deck (${response.status}).`);
  const disposition = response.headers.get('content-disposition') || '';
  const encoded = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1];
  let fidelity: DeckFidelityNote[] = [];
  try {
    fidelity = JSON.parse(decodeURIComponent(response.headers.get('x-deck-fidelity') || '%5B%5D'));
  } catch {
    fidelity = [];
  }
  return { blob: await response.blob(), name: encoded ? decodeURIComponent(encoded) : `${deck.title || 'Deck'}.${format}`, fidelity };
}

export function findDeckOrigin(documentId: string): { id: string; title: string } | null {
  const local = listLocalDeckIndex().find(item => item.id === documentId);
  return local ? { id: local.id, title: local.title } : null;
}
