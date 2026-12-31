import {sportsCitationIdentity,inspectSportsCitation} from '../../../../platform/memory/server/sources/sportsCitation';
import { mapProducerGrant } from '../../../../shared/situationUse';
import type { MapSituationPin } from '../../../../shared/mapResearch';
import type {CanonicalSelection} from '../../../../shared/canonicalParentPins';
import {resolveUniversalHandoff} from '../../../../platform/memory/server/universalHandoff';
import {cloudModelMayRead} from '../../../../platform/memory/server/worldMemoryReadPolicySql';
import { createHash } from 'node:crypto';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import type { ResearchCitation } from '../../../../shared/externalResearch';
import { researchOutputUrl } from '../../../../shared/researchOutputUrl';
import { investigationUrlKey } from '../../../../shared/investigationLensMatch';
import { splitAnswerVisuals } from '../../runtime/answerVisuals';
import type { WorldMemoryObject, WorldMemoryPromotionBatchRequest } from '../../../../types/worldMemory';
import { PRIVATE_RESEARCH_ATTACHMENT_NAMESPACE, type ResearchMemoryReceipt } from '../../../../shared/researchMemory';
import { intersectSourcePolicies, type SourcePolicy } from '../../../../platform/memory/adapter/sourcePolicy';
export type { ResearchMemoryReceipt } from '../../../../shared/researchMemory';
import type { SavedResearchConversation } from '../../../../shared/researchConversations';
import type { IntelAnnotation } from '../../../../shared/intelInvestigation';
import { syncInvestigationNotes, withdrawInvestigationNotes } from './investigationNoteMemory';
import type { PrivatePluginResult } from './pluginGateway';
import { researchPluginGrantSource, retainResearchPluginResult } from './pluginMemory';

export interface RetainedResearchEvidence { citation: ResearchCitation; excerpt: string; coverage: string }
export interface ObservedMemoryRecord { objectId: string; revision: number; receipt: string; privateContext: boolean;
  /** What the answer could have used: the record's own words, how private it was, and each source as it was read. */
  content: string; sensitivity: string; sources: string[] }
export interface ResearchMemoryInput {
  /** Only the pin checked by this turn's own map reader. Never taken from the answer. */
  mapSituation?: MapSituationPin;
  surface: string; engine: string; model: string; effort?: string; question: string; answer: string;
  evidence: RetainedResearchEvidence[];
  /** Read-time receipts owned by the host, including records the answer did not cite. */
  observedMemory?: ReadonlyMap<string, ObservedMemoryRecord | null>;
  modelAudience?: import('../../../../platform/memory/server/worldMemoryReadPolicySql').MemoryModelAudience;
  /** Plugin results and mailbox actions have no policy-preserving admission owner; the turn stays in its history. */
  privateContext?: boolean;
  /** The operator explicitly chose to keep this private turn (request.retainPrivateTurn). */
  privateRetentionChosen?: boolean;
  requiresPluginEvidence?: boolean;
  privatePluginReads?: PrivatePluginResult[];
  /** Files attached to this turn, by the hash of their exact bytes. Retained only when each is a saved original. */
  attachedFiles?: Array<{ name: string; sha256?: string; original?: () => { bytes: Uint8Array; mime: string } | null }>;
  attachmentRetentionChosen?: boolean;
  /** Host-verified: an earlier turn of this saved chat used private files, plugins or connectors. */
  priorPrivateContext?: boolean;
  /** Prior turns came from the browser, not the server's saved chat, so their privacy cannot be checked. */
  unverifiedHistory?: boolean;
  /** Connector items read in this turn. Retained only when each is saved connector evidence. */
  privateReads?: PrivateConnectorRead[];
  /** Private connectors were selected for this conversation's turn. */
  privateScope?: boolean;
  /** A continued conversation may carry earlier private reads that this turn cannot list. */
  continuedConversation?: boolean;
  /** The research view the answer was drawn over (its stories, nodes and points). Kept with the answer's body. */
  view?: unknown;
  /** Generated pictures shown with the answer, read from their encrypted store, and the markdown that showed them. */
  generatedImages?: Array<{ url: string; mime: string; base64: string; markdown: string }>;
}
/** Where an analysis keeps its complete answer as written (17 Dec 2026, owner: "Codex makes visuals inside Intel Search,
 * and that doesn't seem to be sent over or saved in unified memory"). */
export const RESEARCH_ANSWER_NAMESPACE = 'research-answer';
const ANSWER_VIEW_BYTES = 400_000, ANSWER_IMAGE_BYTES = 3 * 1024 * 1024, ANSWER_IMAGES = 4, ANSWER_IMAGE_TOTAL = 8 * 1024 * 1024;
/** Optional copies (pictures) are kept only while canonical payloads use less than this share of their bound. */
const ANSWER_IMAGE_ROOM = 0.6, PAYLOAD_BOUND = 256 * 1024 * 1024;
export type RetainedResearchAnswer = { schema: 'gods-eye.research-answer/v1'; answer: string; capturedAt: string; engine: string; model: string;
  /** Turn citation IDs (C1, C3) inside the answer and its visuals, mapped to the retained records they stand for. */
  citations: Array<{ citation: string; id: string; version: string; coverage: string }>;
  visuals: Array<{ id: string; kind: string; language?: string; caption: string }>;
  view?: unknown; viewOmitted?: string;
  images: Array<{ url: string; mime: string; base64: string; markdown: string }>; imagesOmitted?: string };
export interface PrivateConnectorRead { provider: 'gmail' | 'x'; remoteId: string; mailboxKey?: string; contentRevision?: string }
/** Resolves a read to its live saved-evidence source under the current connection, or null. */
export type SavedPrivateEvidenceResolver = (read: PrivateConnectorRead) => string | null;
/** Saved Memory-trace reasons that mean a turn used private files, plugins or connectors.
 * The legacy wording is kept so chats saved before this change are recognised too. */
export const PRIVATE_TURN_MARKERS = ['File and plugin research remains in its scoped history', 'Plugin and mailbox-action research remains in its scoped history',
  'Attached-file analysis stays in its history', 'private items read in this turn are not saved', 'attached files are not saved in Unified Files', 'This private conversation continues earlier turns',
  'An earlier turn in this chat used private', 'A saved private item was withdrawn during this turn', 'Private turn (plan mode): not retained', 'Private turn: later turns of this chat stay in their scoped history'];
/** True when a turn read anything private, whether or not its analysis was retained. */
export const turnHasPrivateInput = (input: ResearchMemoryInput) => Boolean(input.privateContext || input.attachedFiles?.length || input.privateReads?.length || input.privateScope ||
  (input.observedMemory && [...input.observedMemory.values()].some(record => !record || record.privateContext)));
export function turnUsedPrivateContext(traces: ReadonlyArray<{ tool?: string; summary?: string }>) {
  return traces.some(trace => trace.tool === 'gmail_source' || trace.tool === 'codex_plugin' || trace.tool === 'unified_memory' && PRIVATE_TURN_MARKERS.some(marker => String(trace.summary || '').includes(marker)));
}
/** Resolves exact attached bytes to the live canonical source of a saved original, or null. */
export type SavedOriginalResolver = (sha256: string) => string | null;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const byteBound = (value: string, limit: number) => Buffer.from(value).subarray(0, limit).toString('utf8').replace(/\uFFFD$/, '');
/** Evidence per turn is already bounded at 200 records by retainCompleted. */
const RESEARCH_TURN_RECEIPT_BYTES = 8 * 1024 * 1024;
const surfaceApplications: Record<string,string> = {feed:'global-feed',intel:'intel-search',neural:'neural-map',map:'world-map'};
const memoryChanged = 'Unified Memory evidence could not be verified at its read-time revision. Run the research again to save it.';
type LiveParent = Extract<ReturnType<IntelRuntimeStore['parentRecordPolicies']>[number], { live: true }>;
const sensitivityRank = (value: string) => ({ public: 0, internal: 1, sensitive: 2, restricted: 3 })[value] ?? 1;
function memoryReadReceipt(parent: LiveParent, content: string): ObservedMemoryRecord {
  const sources = [...parent.sources].sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  const policy = intersectSourcePolicies({ sensitivity: parent.sensitivity },
    ...sources.flatMap(source => [{ sensitivity: source.sensitivity as SourcePolicy['sensitivity'] }, source.policy as SourcePolicy]));
  return {
    objectId: parent.objectId,
    revision: parent.revision,
    receipt: hash([parent.objectId, parent.revision, parent.sensitivity, sources, parent.inputReceipt]),
    content, sensitivity: parent.sensitivity, sources: sources.map(source => hash(source)),
    // A local_only record that is not private is readable by cloud models (owner, 3 Dec 2026; worldMemoryReadPolicySql).
    privateContext: policy.sensitivity === 'sensitive' || policy.sensitivity === 'restricted'
      || policy.modelProcessing === 'prohibited' || policy.exportPolicy === 'prohibited',
  };
}
/** Whether what was read still stands: the same words, every source that was read still there as it was, and nothing more
 * private. A record moves on by itself while an answer is written (a new report joins it, a topic is tagged); that used
 * to throw the answer away (1 Dec 2026: the first answer about a story of that day was never saved). */
function readStillStands(read: ObservedMemoryRecord, now: ObservedMemoryRecord) {
  const present = new Set(now.sources);
  return read.content === now.content && sensitivityRank(now.sensitivity) <= sensitivityRank(read.sensitivity)
    && (!now.privateContext || read.privateContext) && read.sources.every(source => present.has(source));
}
const applications = ['intel-search', 'neural-map', 'world-map', 'global-feed', 'stock-desk', 'article-reader', 'external-apps'];
/** A plugin or mailbox-action turn kept by explicit choice: sensitive, never exported,
 * local model use only, readable only on its own surface, and it expires. */
const privateTurnPolicy = (surface: string): SourcePolicy => ({ sensitivity: 'sensitive', retention: '30_days', allowedApplications: [surface], exportPolicy: 'prohibited', modelProcessing: 'local_only', piiClassification: 'possible' });
const RESEARCH_POLICY: SourcePolicy = { sensitivity: 'internal', retention: 'indefinite', allowedApplications: applications, exportPolicy: 'restricted', modelProcessing: 'allowed', piiClassification: 'possible' };

/** One canonical owner; no provider/model calls and no per-surface evidence copies. */
export class ResearchMemoryRetention {
  constructor(private readonly memory: IntelRuntimeStore, private readonly options: {
    savedPrivateEvidence?: SavedPrivateEvidenceResolver;
    savedOriginal?: SavedOriginalResolver;
    isCurrentPluginGeneration?: (serverId: string, generation: string) => boolean;
  } = {}) {}

  private retainAttachmentOriginal(
    file: NonNullable<ResearchMemoryInput['attachedFiles']>[number],
    original: { bytes: Uint8Array; mime: string },
    application: string,
  ): string | null {
    const identity = hash(['private-research-attachment/v1', application, file.sha256]);
    const objectId = 'wmobj_research_' + identity.slice(0, 32);
    const sourceId = 'wm_research_attachment_' + identity.slice(0, 40);
    const existing = this.memory.getWorldMemorySourceById(sourceId);
    if (existing) {
      const object = this.memory.getWorldMemoryObject(objectId);
      return !existing.deletedAt && existing.quarantineStatus === 'clear' && object ? sourceId : null;
    }
    const policy = privateTurnPolicy(application);
    const title = file.name.slice(0, 180);
    const summary = 'Exact original attached to a research turn and kept privately.';
    const metadata = { originSourceId: sourceId, originSurface: application, privateTurn: true, privateOriginal: true,
      originalMime: original.mime, originalBytes: original.bytes.byteLength, originalSha256: file.sha256 };
    this.memory.commitResearchMemoryRecord({
      identity, contentHash: identity, kind: 'source', relations: [],
      packet: { id: sourceId, title, sourceApp: 'research', sourceKind: 'intel_run', scopeKey: application,
        text: summary, sensitivity: 'sensitive', policy, metadata },
      object: { id: objectId, canonicalKey: 'retained-research:' + identity, kind: 'evidence',
        subtype: 'research_attachment', displayLabel: title, description: summary, sensitivity: 'sensitive',
        epistemicClass: 'observed_evidence', metadata },
      privateOriginal: { namespace: PRIVATE_RESEARCH_ATTACHMENT_NAMESPACE, body: {
        schema: 'gods-eye.private-research-original/v1', title, mime: original.mime, sha256: file.sha256,
        bytes: original.bytes.byteLength, base64: Buffer.from(original.bytes).toString('base64'),
      } },
    });
    return sourceId;
  }

  /** Private connector reads are retained only under their saved evidence: the analysis
   * inherits each source's policy (access, model use, export, expiry) and is withdrawn
   * with any of them. Unsaved or untracked private input keeps the turn in its history. */
  private privateParents(input: ResearchMemoryInput): {
    parents: Array<{ sourceId: string; version: string; sensitivity: string; policy: Record<string, unknown> }>;
    pluginGrantIds: string[];
  } | { reason: string } {
    const reads = input.privateReads || [], files = input.attachedFiles || [];
    const plugins = input.privatePluginReads || [];
    if (input.continuedConversation && (reads.length || input.privateScope || input.requiresPluginEvidence)) return { reason: 'This private conversation continues earlier turns whose private reads are not listed here, so it stays in its scoped history.' };
    if ((input.requiresPluginEvidence || plugins.length) && (!plugins.length || plugins.length > 200 ||
        plugins.some(read => !this.options.isCurrentPluginGeneration?.(read.serverId,read.generation)))) {
      return { reason: 'No current approved plugin result can be linked to this answer. The analysis stays in its scoped history.' };
    }
    if (!reads.length && !files.length && !plugins.length) return { parents: [], pluginGrantIds: [] };
    const ids = reads.map(read => this.options.savedPrivateEvidence?.(read) || null);
    const unsaved = ids.filter(id => !id).length;
    if (unsaved) return { reason: `${unsaved} of ${reads.length} private items read in this turn are not saved to Unified Memory under the current connection, so the analysis stays in its scoped history. Save them in External Apps to retain it.` };
    // An attached file counts only as the complete saved original with the same bytes, never its
    // temporary excerpt. The analysis then inherits that original's policy and is withdrawn with it.
    const application = surfaceApplications[input.surface] || input.surface;
    const fileInputs = files.map(file => {
      if (!file.sha256 || !/^[a-f0-9]{64}$/.test(file.sha256)) return { file, original: null, savedId: null };
      const savedId = this.options.savedOriginal?.(file.sha256) || null;
      const original = savedId ? null : file.original?.();
      const verified = original && original.bytes.byteLength > 0 && original.bytes.byteLength <= 8 * 1024 * 1024
        && createHash('sha256').update(original.bytes).digest('hex') === file.sha256;
      return { file, original: verified ? original : null, savedId };
    });
    const unsavedFiles = fileInputs.filter(input => !input.original && !input.savedId).length;
    if (unsavedFiles) return { reason: `${unsavedFiles} of ${files.length} attached files are not saved in Unified Files and their temporary originals are unavailable, so the analysis stays in its scoped history. Attach the files again before retrying the private save.` };
    const fileIds = fileInputs.map(({ file, original, savedId }) => savedId || (original && this.retainAttachmentOriginal(file, original, application)));
    if (fileIds.some(id => !id)) return { reason: 'A saved private item was withdrawn during this turn; no analysis was retained.' };
    const pluginIds = plugins.map(read => retainResearchPluginResult(this.memory,read,privateTurnPolicy(application)));
    if (pluginIds.some(id => !id)) return { reason: 'A plugin result was withdrawn before the analysis was saved.' };
    const pluginGrantIds = [...new Set(plugins.map(read => researchPluginGrantSource(read.serverId,read.generation)))];
    ids.push(...fileIds, ...pluginIds, ...pluginGrantIds);
    const uniqueIds = [...new Set(ids as string[])];
    if (uniqueIds.length > 200) return { reason: 'This private turn exceeded the retained dependency limit. The analysis stays in its scoped history.' };
    const parents = this.memory.parentSourcePolicies(uniqueIds);
    const live = parents.flatMap(parent => parent.live ? [parent] : []);
    return live.length === parents.length ? { parents: live, pluginGrantIds } : { reason: 'A saved private item was withdrawn during this turn; no analysis was retained.' };
  }

  /** The handed-off records are current and cloud research may read them, by the same rule as Memory reads
   * (worldMemoryReadPolicySql). Before 3 Dec 2026 this asked for 'allowed', so a note or file kept "for local models" (the
   * app adapter's default) stopped every Intel Search or report handoff with "unavailable for this model". */
  matchesSelection(selection: CanonicalSelection, destination: 'intel-search' | 'report-studio') {
    const resolve=(records: CanonicalSelection)=>resolveUniversalHandoff(this.memory,{version:1,origin:'files',intent:'send',destination,records});
    for (let offset=0;offset<selection.length;offset+=60) {
      const batch=selection.slice(offset,offset+60), handoff=resolve(batch);
      if(!handoff.ok)return false;
      if(cloudModelMayRead(handoff.value.policyFloor))continue;
      const floor=handoff.value.policyFloor;
      if(batch.length===1||floor.modelProcessing==='prohibited'||floor.sensitivity==='restricted')return false;
      // The floor joins every record's policy: a sensitive record models may read and an internal one kept for local models
      // make a floor neither has. Decide record by record then.
      for(const record of batch){const one=resolve([record]);if(!one.ok||!cloudModelMayRead(one.value.policyFloor))return false;}
    }
    return true;
  }

  private observe(parent: LiveParent) {
    const object = this.memory.getWorldMemoryObjectIdentity(parent.objectId);
    return memoryReadReceipt(parent, hash([parent.inputReceipt,object?.displayLabel, object?.description, object?.kind, object?.subtype, object?.reviewStatus]));
  }

  observeMemoryRead(reads: Map<string, ObservedMemoryRecord | null>, objectId: string, revision: number) {
    const [parent] = this.memory.parentRecordPolicies([objectId],{observeInputs:true});
    const observed = parent?.live && parent.revision === revision && parent.sources.length ? this.observe(parent) : null;
    const prior = reads.get(objectId);
    // Read twice: the later reading counts when the earlier one still stands in it.
    reads.set(objectId, prior === undefined ? observed : prior && observed && readStillStands(prior, observed) ? observed : null);
    return parent?.live && (parent.deskInput || parent.sources.some(source=>source.deskScope)) ? reads.get(objectId)?.receipt : undefined;
  }

  currentDeskReceipt(objectId:string,revision:number){
    const [parent]=this.memory.parentRecordPolicies([objectId],{completeSourceBudget:2000,observeInputs:true});
    if(!parent?.live||parent.objectId!==objectId||parent.revision!==revision||(!parent.deskInput&&!parent.sources.some(source=>source.deskScope)))return;
    return memoryReadReceipt(parent,'').receipt;
  }

  private matchingMemoryParents(reads: ResearchMemoryInput['observedMemory'], audience: ResearchMemoryInput['modelAudience']): LiveParent[] | null {
    if (!reads?.size) return [];
    if (reads.size > 200 || [...reads.values()].some(observed => !observed)) return null;
    const parents = this.memory.parentRecordPolicies([...reads.keys()],{observeInputs:true});
    const matched: LiveParent[] = [];
    for (const parent of parents) {
      if (!parent.live || !parent.sources.length || !readStillStands(reads.get(parent.objectId)!, this.observe(parent))) return null;
      if(parent.deskInput || parent.sources.some(source=>source.deskScope)) {
        if(!audience || !this.memory.parentRecordPolicies([parent.objectId],{cloudAudience:audience})[0]?.live)return null;
      }
      matched.push(parent);
    }
    return matched;
  }

  private eligible(id: string) {
    return this.memory.listWorldMemoryObjects({ objectIds: [id], limit: 1, includeTotal: false, policyProfile: 'investigative' }).objects[0];
  }

  private retain(kind: 'source' | 'analysis', identity: string, content: unknown, object: Pick<WorldMemoryObject, 'kind' | 'subtype' | 'displayLabel' | 'description' | 'epistemicClass'>, metadata: Record<string, unknown>, relations: WorldMemoryPromotionBatchRequest['relations'] = [], policy: SourcePolicy = RESEARCH_POLICY, verifyParents?: () => boolean, analysisBody?: RetainedResearchAnswer) {
    const id = 'wmobj_research_' + identity.slice(0, 32), contentHash = hash(content);
    const sports=kind==='source'&&typeof metadata.observationKey==='string'&&typeof metadata.coverage==='string'&&
      sportsCitationIdentity(metadata.observationKey,metadata.coverage)===identity;
    const previous = this.memory.getWorldMemoryObject(id, true);
    if(sports&&previous&&(previous.id!==id||previous.metadata.observationKey!==metadata.observationKey||
      previous.metadata.retainedContentHash!==contentHash))return null;
    // A retry or another surface cannot resurrect a removed/rejected record.
    if (previous && !this.eligible(id)) return null;
    if(sports&&previous){
      const app=metadata.originSurface==='intel'||metadata.originSurface==='intel-search'?'intel-search':
        metadata.originSurface==='feed'||metadata.originSurface==='sports-desk'?'global-feed':null;
      if(!app)return null;
      try{
        const current=inspectSportsCitation(this.memory,String(metadata.observationKey),app);
        if(current.objectId!==id||current.revision!==previous.revision)return null;
      }catch{return null;}
    }
    if (previous?.metadata.retainedContentHash === contentHash) return !verifyParents || verifyParents() ? { object: previous, reused: true } : null;
    // The record's description is a bounded presentation; the complete text is
    // the retained source itself, never only the feature's chat history.
    const fullText = object.description || '';
    // Object descriptions are stored up to 20,000 characters; stay below that so
    // the disclosure is never cut off with the text.
    const descriptionTruncated = Buffer.byteLength(fullText) > 19000;
    const description = descriptionTruncated ? byteBound(fullText, 18800) + '\n[Shortened for display; the complete text is retained in this record\'s source.]' : fullText;
    const result = this.memory.commitResearchMemoryRecord({ identity, contentHash, kind,
      packet: { id: 'wm_research_' + identity.slice(0, 24) + '_' + contentHash.slice(0, 24), title: object.displayLabel,
        sourceApp: String(metadata.sourceApp), sourceKind: 'intel_run', scopeKey: 'shared-research', sensitivity: policy.sensitivity || 'internal',
        text: fullText, tags: ['research', kind, String(metadata.originSurface)], labels: [kind === 'analysis' ? 'Unreviewed model analysis' : 'Retained source receipt'],
        metadata: { ...metadata, retainedContentHash: contentHash, descriptionTruncated },
        policy },
      object: { ...object, id, canonicalKey: 'retained-research:' + identity, description, sensitivity: policy.sensitivity || 'internal',
        metadata: { ...metadata, retainedContentHash: contentHash, descriptionTruncated, confidenceOrigin: 'unassessed' } }, relations, verifyParents,
      ...(sports?{sportsObservation:content}:{}),
      ...(analysisBody ? { analysisBody: { namespace: RESEARCH_ANSWER_NAMESPACE, body: analysisBody } } : {}) });
    return result ? { object: result.objects[0].object, reused: result.replayed } : null;
  }

  /** Investigation notes share this owner's store and private-chat rule. */
  syncInvestigationNotes(chat: SavedResearchConversation, previous: IntelAnnotation[] = []) { return syncInvestigationNotes(this.memory, chat, previous); }
  withdrawInvestigationNotes(chat: Pick<SavedResearchConversation, 'id' | 'investigation'>, forever = false) { return withdrawInvestigationNotes(this.memory, chat, undefined, forever); }

  /** The answer as written, with its visuals, pictures and view, when it has any; null for a prose-only answer (its
   * description already holds all of it). Bounded: a view over 400 KB and pictures past four, 3 MiB each, 8 MiB in
   * all, or past 60% of the payload bound are left out, and the body says so. */
  private answerBody(input: ResearchMemoryInput, evidence: Array<{ id: string; version: string; citation: string; coverage: string }>, capturedAt: string): RetainedResearchAnswer | null {
    const visuals = splitAnswerVisuals(input.answer).visuals.map(({ id, kind, language, caption }) => ({ id, kind, ...(language ? { language } : {}), caption }));
    const viewText = input.view === undefined ? '' : JSON.stringify(input.view);
    const offered = input.generatedImages || [];
    if (!visuals.length && !offered.length && !viewText) return null;
    const images: RetainedResearchAnswer['images'] = [];
    let imagesOmitted: string | undefined, total = 0;
    const room = PAYLOAD_BOUND * ANSWER_IMAGE_ROOM - (this.memory.memoryPayloadBytes?.() ?? PAYLOAD_BOUND);
    for (const image of offered) {
      const size = Math.ceil(image.base64.length * 3 / 4);
      if (images.length >= ANSWER_IMAGES || size > ANSWER_IMAGE_BYTES || total + size > ANSWER_IMAGE_TOTAL) { imagesOmitted = 'Pictures past four, or over 3 MiB each or 8 MiB in all, were not kept.'; continue; }
      if (total + size > room) { imagesOmitted = 'Unified Memory is near its payload bound; pictures were not kept, so their originals stay only in this chat.'; continue; }
      images.push(image); total += size;
    }
    const viewKept = viewText && Buffer.byteLength(viewText) <= ANSWER_VIEW_BYTES;
    return { schema: 'gods-eye.research-answer/v1', answer: input.answer, capturedAt, engine: input.engine, model: input.model,
      citations: evidence.map(item => ({ citation: item.citation, id: item.id, version: item.version, coverage: item.coverage })), visuals,
      ...(viewKept ? { view: input.view } : viewText ? { viewOmitted: 'The research view was over 400 KB and was not kept.' } : {}),
      images, ...(imagesOmitted ? { imagesOmitted } : {}) };
  }

  /** The retained answer body of an analysis record, or null when it has none. Withdrawn sources throw (410). */
  readAnswerBody(objectId: string): RetainedResearchAnswer | null {
    const object = this.memory.getWorldMemoryObject(objectId);
    if (!object || object.subtype !== 'research_analysis' || object.metadata?.answerBody !== RESEARCH_ANSWER_NAMESPACE || !objectId.startsWith('wmobj_research_')) return null;
    // The analysis's own source, found by the same ingress key that admitted it (commitResearchMemoryRecord).
    const receipt = this.memory.getWorldMemoryIngressReceipt('research:' + objectId.slice('wmobj_research_'.length) + ':' + String(object.metadata.retainedContentHash || ''));
    const sourceId = receipt?.sourceId || receipt?.sourceIds?.[0];
    if (!sourceId) return null;
    const body = this.memory.readLargeMemoryPayload(sourceId, RESEARCH_ANSWER_NAMESPACE) as RetainedResearchAnswer | null;
    return body?.schema === 'gods-eye.research-answer/v1' ? body : null;
  }

  retainCompleted(input: ResearchMemoryInput): ResearchMemoryReceipt {
    if (input.privateContext && !input.privateRetentionChosen) return { status: 'skipped', sourceCount: 0, reusedCount: 0, reason: 'Plugin and mailbox-action research remains in its scoped history; no broader admission was made. Choose to keep the private turn to retain it under a private policy.' };
    if (input.priorPrivateContext) return { status: 'skipped', sourceCount: 0, reusedCount: 0, reason: 'An earlier turn in this chat used private files, plugins or connectors that this turn cannot list, so it stays in its scoped history.' };
    if (input.unverifiedHistory) return { status: 'skipped', sourceCount: 0, reusedCount: 0, reason: 'This follow-up continues an unsaved conversation whose earlier turns cannot be checked for private files, so it stays in its history.' };
    const hasFiles = Boolean(input.attachedFiles?.length);
    if (hasFiles && !input.attachmentRetentionChosen) return { status: 'skipped', sourceCount: 0, reusedCount: 0, reason: 'Attached-file analysis stays in its history unless you choose to keep this turn privately.' };
    if (Buffer.byteLength(input.answer) > 90000 || input.evidence.length > 200) throw Error('Research retention input exceeds its bounds.');
    const skippedMemory = { status: 'skipped' as const, sourceCount: 0, reusedCount: 0, reason: memoryChanged };
    const readParents = this.matchingMemoryParents(input.observedMemory,input.modelAudience);
    if (!readParents || input.evidence.some(({ citation }) => citation.provider === 'memory' && !input.observedMemory?.get(citation.remoteId))) return skippedMemory;
    const privateScope = this.privateParents(input);
    if ('reason' in privateScope) return { status: 'skipped', sourceCount: 0, reusedCount: 0, reason: privateScope.reason };
    const privateSources = privateScope.parents;
    const records = new Map<string, { id: string; version: string; citation: string; coverage: string; readExcerpt?: string; readExcerptTruncated?: boolean }>();
    let reusedCount = 0, bytes = 0, omittedCount = 0;
    const capturedAt = new Date().toISOString();
    for (const source of input.evidence) {
      const citation = source.citation;
      if (citation.provider === 'memory') {
        const observed = input.observedMemory!.get(citation.remoteId)!;
        records.set(observed.objectId, { id: observed.objectId, version: 'record:' + observed.revision, citation: citation.id, coverage: source.coverage, ...(source.excerpt ? { readExcerpt: byteBound(source.excerpt, 4000), readExcerptTruncated: Buffer.byteLength(source.excerpt) > 4000 } : {}) });
        continue;
      }
      // A feed search result is a candidate, not a publisher read: no receipt is made for it. The answer is linked to the
      // article's own canonical record when the feed admitted it (17 Dec 2026; before, such answers were not kept).
      if (citation.provider === 'news' && source.coverage === 'indexed_article_excerpt') {
        const articleRecord = this.memory.findCanonicalNewsArticleRecordId({ articleId: citation.remoteId, url: citation.url });
        const eligible = articleRecord ? this.eligible(articleRecord) : undefined;
        if (eligible && !records.has(eligible.id)) { records.set(eligible.id, { id: eligible.id, version: 'record:' + eligible.revision, citation: citation.id, coverage: source.coverage }); reusedCount++; }
        continue;
      }
      if (!['news', 'map'].includes(citation.provider)) continue;
      const url = researchOutputUrl(citation.url), key = url && investigationUrlKey(url);
      const observation = source.coverage === 'live_map_layer' && citation.provider === 'map' && citation.remoteId.startsWith('live:map:')
        || source.coverage.startsWith('qualified_') && /^(?:market|stock|sports)[-:]/.test(citation.remoteId);
      const capturedMap = citation.provider === 'map' && source.coverage === 'captured_map_point';
      if ((!url || !key) && !capturedMap && !observation) continue;
      const excerpt = source.excerpt || '', size = Buffer.byteLength(excerpt);
      // Whole receipts only; never cut structured data. A computation bound, far
      // above real turns, disclosed through omittedCount if ever reached.
      if (bytes + size > RESEARCH_TURN_RECEIPT_BYTES) { omittedCount++; continue; }
      bytes += size;
      // One provider URL can represent many places, radii, time windows and vintages.
      const sportsId=observation?sportsCitationIdentity(citation.remoteId,source.coverage):null;
      const identity = sportsId??hash(observation ? { observation: citation.remoteId, coverage: source.coverage, provider: citation.author,
        at: citation.date, url: key, content: hash(excerpt) } : capturedMap ? { capturedMapPoint: citation.remoteId } : { publicSourceUrl: key });
      const previous = this.memory.getWorldMemoryObject('wmobj_research_' + identity.slice(0, 32));
      // A later link-only discovery is not a refreshed publisher read and must
      // not replace the longer retained excerpt from an earlier observation.
      if (!excerpt && previous && previous.metadata.coverage !== 'native_public_link_only' && this.eligible(previous.id)) {
        records.set(previous.id, { id: previous.id, version: String(previous.metadata.retainedContentHash), citation: citation.id, coverage: source.coverage }); reusedCount++; continue;
      }
      const content = { url: key || null, title: citation.title, publisher: citation.author || '', publishedAt: citation.date || '', coverage: source.coverage, excerpt };
      const description = `${citation.title}\nSource: ${url || (capturedMap ? 'Captured World Map point ' : 'Observation ') + citation.remoteId}\nPublisher: ${citation.author || 'Not recorded'}\nPublished: ${citation.date || 'Unknown'}\nCoverage: ${source.coverage}. Retained source receipt; not independent verification.\n${excerpt || 'Public link receipt only. Publisher body was not retained.'}`;
      let location: { lat: number; lng: number } | undefined;
      if (capturedMap) {
        const point = JSON.parse(excerpt);
        if (Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 && Number.isFinite(point.lng) && Math.abs(point.lng) <= 180) location = { lat: point.lat, lng: point.lng };
      }
      const retained = this.retain('source', identity, content, { kind: 'evidence', subtype: 'research_source_receipt', displayLabel: citation.title.slice(0, 500), description, epistemicClass: 'observed_evidence' },
        { sourceApp: 'research', originSurface: input.surface, ...(observation ? { observationKey: citation.remoteId } : {}), publicSourceUrl: url || null, sourceUrl:url || null, publisher: citation.author || '', publishedAt: citation.date || null, capturedAt, coverage: source.coverage, basis: 'source_receipt', ...(location ? { location } : {}) }, [],
          sportsId?{...RESEARCH_POLICY,allowedApplications:[...applications,'files']}:RESEARCH_POLICY);
      if (retained) {
        if (retained.reused) reusedCount++;
        records.set(retained.object.id, { id: retained.object.id, version: String(retained.object.metadata.retainedContentHash), citation: citation.id, coverage: source.coverage });
      }
    }
    const prose = splitAnswerVisuals(input.answer).text.trim();
    const keptPrivateTurn = Boolean(input.privateContext && input.privateRetentionChosen);
    if ((!records.size && !privateSources.length && !keptPrivateTurn) || !prose) return { status: 'skipped', sourceCount: records.size, reusedCount, reason: 'No eligible reusable evidence or completed analysis.' };
    const evidence = [...records.values()].sort((a, b) => a.id.localeCompare(b.id));
    const savedPrivate = privateSources.map(source => ({ sourceId: source.sourceId, version: source.version })).sort((a, b) => a.sourceId.localeCompare(b.sourceId));
    const observedReceipts = [...(input.observedMemory?.values() || [])].flatMap(read => (read ? [{ objectId: read.objectId, revision: read.revision, receipt: read.receipt, privateContext: read.privateContext }] : [])).sort((a, b) => a.objectId.localeCompare(b.objectId));
    const description = `Question: ${input.question}\nUnreviewed ${input.engine} analysis; model output is not independent source evidence.\nOrigin: ${input.surface}; model: ${input.model}${input.effort ? ' · ' + input.effort : ''}; captured: ${capturedAt}.\n${prose}\n\nSupporting Unified Memory records: ${evidence.map(item => `${item.id} (version ${item.version}; ${item.coverage})`).join(', ')}${omittedCount ? `\n${omittedCount} source receipts omitted under retention bounds; full turn receipts remain in the originating history.` : ''}${savedPrivate.length ? `\nDerived from ${savedPrivate.length} saved private source${savedPrivate.length === 1 ? '' : 's'}; access, model use, export and lifetime follow them.` : ''}`;
    // Include every read. The model can use a record even when the answer omits its citation.
    const publicRecordIds = evidence.filter(item => !input.observedMemory?.has(item.id)).map(item => item.id);
    const publicParents = this.memory.parentRecordPolicies(publicRecordIds).filter((parent): parent is LiveParent => parent.live);
    const parents = [...readParents, ...publicParents];
    let parentChanged = false;
    const verifyParents = () => {
      parentChanged = this.matchingMemoryParents(input.observedMemory,input.modelAudience) === null;
      return !parentChanged;
    };
    const privateApplication = surfaceApplications[input.surface] || input.surface;
    const privatePolicy = hasFiles || input.privateContext ? privateTurnPolicy(privateApplication) : undefined;
    const pin = input.surface === 'map' ? input.mapSituation : undefined;
    // Alias the producing adapter only on the exact live situation read on this
    // turn. Keep all other grants (including an empty intersection) unchanged.
    const inherited = parents.flatMap(parent => [{ sensitivity: parent.sensitivity }, ...parent.sources.flatMap(source => {
      const grant = source.policy as SourcePolicy;
      const owner = pin && input.observedMemory?.has(pin.objectId) && parent.objectId === pin.objectId
        && source.sourceId === pin.sourceId && source.version === pin.version
        && mapProducerGrant(grant.allowedApplications, source.sensitivity, parent.sensitivity);
      return [{ sensitivity: source.sensitivity as SourcePolicy['sensitivity'] },
        owner ? { ...grant, allowedApplications: ['world-map'] } : grant];
    })]);
    const policy = intersectSourcePolicies(RESEARCH_POLICY, privatePolicy, ...inherited,
      ...privateSources.flatMap(source => [{ sensitivity: source.sensitivity as SourcePolicy['sensitivity'] }, source.policy as SourcePolicy]));
    // Explicit private saves are independent even when a public turn produced the
    // same text and citations. Replays must also keep their originating app grant.
    const body = this.answerBody(input, evidence, capturedAt);
    const content = { question: input.question, answer: prose, evidence, omittedCount, ...(savedPrivate.length ? { savedPrivate } : {}),
      // The body's identity leaves out when it was captured, so the same turn again reuses its record.
      ...(body ? { answerBody: hash({ ...body, capturedAt: '' }) } : {}),
      ...(observedReceipts.length ? { observedReceipts } : {}),
      ...(privatePolicy ? { privateRetentionScope: { application: privateApplication, policy } } : {}) };
    const parentRecords = [...parents.map(parent => ({ objectId: parent.objectId, revision: parent.revision, sources: parent.sources.map(source => ({ sourceId: source.sourceId, version: source.version })) })),
      ...savedPrivate.map(source => ({ sources: [source] }))];
    const retained = this.retain('analysis', hash(content), content,
      { kind: 'claim', subtype: 'research_analysis', displayLabel: input.question.slice(0, 500), description, epistemicClass: 'model_inference' },
      { sourceApp: 'research', originSurface: input.surface,
        // An answer that read the person's own records can name their projects: later turns treat it as their own (F-465).
        ...(this.memory.ownRecordIds?.([...(input.observedMemory?.keys() || [])]).size ? { ownContext: true } : {}), ...(body ? { answerVisuals: body.visuals.length + body.images.length, answerBody: RESEARCH_ANSWER_NAMESPACE } : {}), engine: input.engine, model: input.model, effort: input.effort || null, capturedAt, evidence, omittedCount, basis: 'model_analysis', independentEvidence: false, parentRecords, ...(privatePolicy ? { privateTurn: true, privateRetention: 'explicit_choice' } : {}),
        ...(privateScope.pluginGrantIds.length ? { researchPluginGrantSourceIds: privateScope.pluginGrantIds } : {}) },
      evidence.map(item => ({ clientRef: item.id, sourceRef: 'record', targetRef: item.id, relation: { relationType: 'derived_from', description: 'This analysis cites this retained record; the link does not corroborate the claim.', evidence: [{ text: `Returned source ${item.citation}; retained version ${item.version}.` }], metadata: { basis: 'explicit_citation', confidenceOrigin: 'unassessed' } } })), policy, verifyParents, body || undefined);
    if (parentChanged) return skippedMemory;
    return retained ? { status: 'retained', objectId: retained.object.id, sourceCount: records.size + savedPrivate.length, reusedCount: reusedCount + Number(retained.reused), omittedCount }
      : { status: 'skipped', sourceCount: records.size, reusedCount, reason: 'The matching retained analysis was removed or rejected.' };
  }
}
