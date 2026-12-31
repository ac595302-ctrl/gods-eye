import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { appDataSourceId, planAppMemoryWrite } from '../../../../platform/memory/adapter/appDataAdapter';
import { createWorldMemoryIngressEnvelope } from '../../../unified-memory/runtime/worldMemoryIngressIdentity';
import type { SavedResearchConversation } from '../../../../shared/researchConversations';
import type { IntelAnnotation } from '../../../../shared/intelInvestigation';
import { turnUsedPrivateContext } from './researchMemory';

/** Investigation notes (kept passages, competing claims, verification tasks,
 * questions, decisions) are operator analysis. Each note is one canonical record
 * with a stable source ID, written through the shared app-data adapter, so it is
 * found, read and withdrawn like any other saved work. A note is not a verified
 * fact: it keeps its kind and assessment, and links to the records it cites. */
export const INVESTIGATION_NOTE_FEATURE = 'investigation-notes';
export const INVESTIGATION_NOTE_TYPE = 'investigation-note';
export const INVESTIGATION_NOTE_SCHEMA = 'gods-eye.investigation-note.v1';
const LABELS: Record<IntelAnnotation['kind'], string> = { note: 'Investigation note', claim: 'Competing claim', question: 'Verification task', decision: 'Investigation decision' };

export const investigationNoteItemId = (chatId: string, noteId: string) => `${chatId}-${noteId}`;
export const investigationNoteSourceId = (chatId: string, noteId: string) => appDataSourceId(INVESTIGATION_NOTE_FEATURE, investigationNoteItemId(chatId, noteId));

export interface InvestigationNoteReceipt { status: 'retained' | 'skipped'; retained: number; withdrawn: number; reason?: string; failed: string[] }
type NoteStore = Pick<IntelRuntimeStore, 'retainLibraryCapture' | 'deleteWorldMemorySource'>;

/** True when any saved turn of this chat read private files, plugins or connectors. */
export function chatUsedPrivateContext(chat: Pick<SavedResearchConversation, 'turns'>) {
  return chat.turns.some(turn => turnUsedPrivateContext(turn.traces || []));
}

/** The canonical Memory records a note cites: its pinned Memory record and any
 * Memory citations it names. These become the note's parents, so it never gets
 * broader access than they have and is withdrawn with them. */
export function investigationNoteParents(chat: Pick<SavedResearchConversation, 'turns'>, note: IntelAnnotation) {
  const ids = new Set<string>();
  if (note.context?.kind === 'memory') ids.add(note.context.objectId);
  if (note.context?.kind === 'artifact') for (const input of note.context.inputs) if (input.kind === 'memory') ids.add(input.objectId);
  for (const ref of note.evidence) {
    const citation = chat.turns.find(turn => turn.id === ref.turnId)?.citations.find(item => item.id === ref.citationId);
    if (citation?.provider === 'memory') ids.add(citation.remoteId);
  }
  return [...ids].slice(0, 200);
}

export function investigationNoteItem(chat: Pick<SavedResearchConversation, 'id' | 'title' | 'turns'>, note: IntelAnnotation, savedAt: number) {
  const evidence = note.evidence.map(ref => {
    const citation = chat.turns.find(turn => turn.id === ref.turnId)?.citations.find(item => item.id === ref.citationId);
    return { turnId: ref.turnId, citationId: ref.citationId, ...(citation ? { provider: citation.provider, remoteId: citation.remoteId, title: citation.title, ...(citation.url ? { url: citation.url } : {}), ...(citation.date ? { date: citation.date } : {}) } : {}) };
  });
  const title = `${LABELS[note.kind]}: ${note.text.replace(/\s+/g, ' ').slice(0, 160)}`;
  const parents = investigationNoteParents(chat, note);
  return {
    id: investigationNoteItemId(chat.id, note.id), type: INVESTIGATION_NOTE_TYPE, scope: 'investigation:' + chat.id, timestamp: savedAt,
    content: { title, data: { schema: INVESTIGATION_NOTE_SCHEMA, conversationId: chat.id, conversationTitle: chat.title, noteId: note.id, kind: note.kind, text: note.text,
      ...(note.questionState ? { questionState: note.questionState } : {}), ...(note.assessment ? { assessment: note.assessment } : {}), ...(note.context ? { context: note.context } : {}),
      evidence, basis: 'operator_annotation', verified: false } },
    memoryContract: { record: 'note' as const, labels: [LABELS[note.kind], 'Investigation'], ...(parents.length ? { parentRecordIds: parents } : {}) },
  };
}

/** Brings a chat's note records in line with its saved investigation: writes
 * new and changed notes, withdraws removed ones. A chat that used private input
 * keeps its notes in the chat only (the rule its answers follow) and withdraws
 * any it retained before. Failures are named, never hidden. */
export function syncInvestigationNotes(store: NoteStore, chat: SavedResearchConversation, previous: IntelAnnotation[] = [], now = Date.now()): InvestigationNoteReceipt {
  const notes = chat.investigation?.annotations || [];
  const failed: string[] = [];
  let retained = 0, withdrawn = 0;
  const withdraw = (note: IntelAnnotation, reason: string) => {
    try { if (store.deleteWorldMemorySource(investigationNoteSourceId(chat.id, note.id), { reason })) withdrawn++; }
    catch (error) { failed.push(`${note.id}: ${error instanceof Error ? error.message : String(error)}`); }
  };
  if (chatUsedPrivateContext(chat)) {
    for (const note of [...previous, ...notes]) withdraw(note, 'investigation_note_private_chat');
    return { status: 'skipped', retained: 0, withdrawn, failed, reason: 'This chat used private files, plugins or connectors, so its notes stay in the chat.' };
  }
  const current = new Set(notes.map(note => note.id));
  for (const note of previous) if (!current.has(note.id)) withdraw(note, 'investigation_note_removed');
  const before = new Map(previous.map(note => [note.id, JSON.stringify(note)]));
  for (const note of notes) {
    if (before.get(note.id) === JSON.stringify(note)) continue;
    try {
      const plan = planAppMemoryWrite(INVESTIGATION_NOTE_FEATURE, investigationNoteItem(chat, note, now));
      if (plan.mode !== 'retained') throw Error(plan.reason);
      const result = store.retainLibraryCapture(createWorldMemoryIngressEnvelope(plan.packet, { sourceRevisionNumber: now }));
      if ('skipped' in result) { if (result.reason !== 'withdrawn') failed.push(`${note.id}: ${result.reason}`); continue; }
      retained++;
    } catch (error) { failed.push(`${note.id}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  return { status: 'retained', retained, withdrawn, failed };
}

/** Deleting a chat withdraws the records of all its notes; deleting it forever removes them for good. */
export function withdrawInvestigationNotes(store: NoteStore, chat: Pick<SavedResearchConversation, 'id' | 'investigation'>, reason = 'investigation_deleted', forever = false) {
  let withdrawn = 0;
  for (const note of chat.investigation?.annotations || []) if (store.deleteWorldMemorySource(investigationNoteSourceId(chat.id, note.id), { reason, ...(forever ? { hard: true } : {}) })) withdrawn++;
  return withdrawn;
}
