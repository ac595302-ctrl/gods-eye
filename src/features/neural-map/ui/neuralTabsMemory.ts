import { appDataSourceId, planAppMemoryWrite, writeAppMemory, type AdapterItem, type AdapterPlan } from '../../../platform/memory/adapter/appDataAdapter';
import { listRetainedAppRecords, receiveAppRecord, type ReceivedAppRecord, type RetainedAppRecordRef } from '../../../platform/memory/adapter/appDataReceiver';
import { normalizeMemoryGraphSelections } from '../../../shared/memoryGraphSelection';
import { normalizeMemoryProvenance, type MemoryProvenanceFilter } from '../../../shared/memoryProvenance';
import { parseNodeConstructLaunch, type NodeConstructLaunch } from '../../../shared/nodeConstructLocator';
import type { NeuralTabLaunch } from '../../../shared/neuralTabLaunch';

/** Neural Map tabs in Unified Memory (owner, 18 Dec 2026: the tabs stayed on this Mac only).
 *
 * A tab holds what a map shows, not the records: its name, its roots and selections, its source and record filters, the
 * records hidden from it, and a pointer to its saved construct. Each tab is one canonical record written and read back
 * through the shared app adapter, with a stable ID per tab, so the tabs travel with Memory (backup, restore, another
 * device). This device's list stays the working copy and a cache:
 *  - a settled change to a tab (8 s quiet, see the caller) revises its record; an unchanged tab is not written again;
 *  - opening Neural Map adds the tabs Memory keeps that this device lacks, and sends the tabs Memory lacks;
 *  - deleting a tab withdraws its record. Only that explicit action withdraws: a device list that is lost or cannot be
 *    read never removes anything from Memory.
 * Not kept: camera poses, label switches and loaded graph pages (device presentation), and the records themselves, which
 * Memory already holds. The first tab with no settings is the app-wide map every device has; it is not sent.
 * Bounds: 60 records read per opening, 60 sends per pass (10 at a time), 5,000 hidden-record IDs per tab (the count left out is kept
 * and said), 800 sources, 64 roots, 8 selections: the same limits as the device list. */
export const NEURAL_TABS_FEATURE = 'neural-map-tabs';
export const NEURAL_TAB_SCHEMA = 'gods-eye.neural-map-tab.v1';
const TAB_TYPE = 'neural-map-tab';
const READ_LIMIT = 60, SEND_LIMIT = 60, SEND_GROUP = 10, HIDDEN_LIMIT = 5_000;
/** What this device sent, by tab: a short value of the tab's settings. A tab is written again only when it differs. */
export const SENT_KEY = 'neural-map-tabs-memory-v1';
/** Tabs deleted on this device. A withdrawal is journaled and retried, so until Memory confirms it the record can still
 * be listed; such a tab is never added back. */
export const REMOVED_KEY = 'neural-map-tabs-removed-v1';
export const neuralTabSourceId = (id: string) => appDataSourceId(NEURAL_TABS_FEATURE, id);

const SCOPES = ['entity', 'logistics', 'causality'] as const;
const SUB_TABS = ['entity', 'logistics', 'causality', 'appdata'] as const;
export interface NeuralMapTab {
  id: string; name: string; scope: typeof SCOPES[number]; tabs: Record<typeof SUB_TABS[number], string>;
  searchQuery: string; loadedGraphQuery?: string; isIsolated: boolean; sourceIds: string[];
  rootObjectIds?: string[]; includeNeighbours?: boolean; autoEntityName?: boolean; cleared?: boolean;
  selections?: { objectId?: string; query?: string; key: string; label: string }[];
  provenance?: MemoryProvenanceFilter; excludedRecordIds?: string[]; excludedRecordsNotKept?: number;
  nodeConstruct?: NodeConstructLaunch; createdAt: number; updatedAt: number;
}

const asRecord = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, max: number) => typeof value === 'string' && value.length <= max ? value : null;
const ids = (value: unknown, max: number) => Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.trim().length > 0 && id.length <= 256))].slice(0, max) : [];
const time = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

/** The part of a tab that is kept, checked field by field; null when it is not a tab this module can keep. The same
 * checks apply to a tab of this device's list and to one read back from Memory. A text over its limit refuses the tab:
 * a cut search or name would be a different map. */
export function portableNeuralTab(raw: unknown): NeuralMapTab | null {
  const value = asRecord(raw);
  const id = text(value.id, 180), name = text(value.name, 240), searchQuery = text(value.searchQuery ?? '', 2_000);
  const loaded = value.loadedGraphQuery == null ? undefined : text(value.loadedGraphQuery, 2_000);
  if (!id || !/^[A-Za-z0-9._:-]+$/.test(id) || !name?.trim() || searchQuery === null || loaded === null) return null;
  const subTabs = asRecord(value.tabs), tabs = {} as NeuralMapTab['tabs'];
  for (const key of SUB_TABS) { const tab = text(subTabs[key], 40); if (!tab || !/^[a-z0-9-]+$/.test(tab)) return null; tabs[key] = tab; }
  let provenance: MemoryProvenanceFilter | undefined, selections: NeuralMapTab['selections'];
  try {
    provenance = normalizeMemoryProvenance(value.provenance);
    if (Array.isArray(value.selections) && value.selections.length) {
      if (value.selections.length > 8) return null;
      selections = value.selections.map(item => {
        const entry = asRecord(item), key = text(entry.key, 300), label = text(entry.label, 240);
        if (!key || !label) throw Error('selection');
        return { ...normalizeMemoryGraphSelections([entry.objectId ? { objectId: entry.objectId } : { query: entry.query }])![0], key, label };
      });
    }
  } catch { return null; }
  const hidden = ids(value.excludedRecordIds, 100_000), roots = ids(value.rootObjectIds, 64);
  const notKept = Math.max(0, hidden.length - HIDDEN_LIMIT) + (Number.isSafeInteger(value.excludedRecordsNotKept) && (value.excludedRecordsNotKept as number) > 0 ? value.excludedRecordsNotKept as number : 0);
  const nodeConstruct = parseNodeConstructLaunch(value.nodeConstruct) || undefined;
  return {
    id, name, scope: SCOPES.find(scope => scope === value.scope) || 'entity', tabs, searchQuery, ...(loaded !== undefined ? { loadedGraphQuery: loaded } : {}),
    isIsolated: value.isIsolated === true, sourceIds: ids(value.sourceIds, 800),
    ...(roots.length ? { rootObjectIds: roots } : {}), ...(value.includeNeighbours === false ? { includeNeighbours: false } : {}),
    ...(value.autoEntityName === true ? { autoEntityName: true } : {}), ...(value.cleared === true ? { cleared: true } : {}),
    ...(selections ? { selections } : {}), ...(provenance ? { provenance } : {}),
    ...(hidden.length ? { excludedRecordIds: hidden.slice(0, HIDDEN_LIMIT) } : {}), ...(notKept ? { excludedRecordsNotKept: notKept } : {}),
    ...(nodeConstruct ? { nodeConstruct } : {}), createdAt: time(value.createdAt), updatedAt: time(value.updatedAt),
  };
}

/** True when a tab holds something of its own. The first tab with no settings is the app-wide map of every device. */
export function neuralTabHasSettings(tab: NeuralMapTab, index: number) {
  return index > 0 || Boolean(tab.searchQuery || tab.loadedGraphQuery || tab.sourceIds.length || tab.rootObjectIds?.length || tab.selections?.length
    || tab.provenance || tab.excludedRecordIds?.length || tab.nodeConstruct || tab.cleared || tab.scope !== 'entity');
}

/** A short value of a tab's kept settings. The times are left out: a tab that was only looked at is not written again. */
export function neuralTabSignature(tab: NeuralMapTab) {
  const { updatedAt: _updated, createdAt: _created, ...settings } = tab;
  // The 2 makes each tab go once more after 24 Dec 2026: a version that Memory had refused (F-819) counted as sent.
  const source = `2${JSON.stringify(settings)}`;
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let at = 0; at < source.length; at += 1) { const code = source.charCodeAt(at); a = Math.imul(a ^ code, 0x01000193); b = Math.imul(b + code, 0x5bd1e995) ^ (b >>> 13); }
  return `${source.length.toString(36)}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
/** The readable sentence research and the record view show for a tab. */
export function neuralTabSummary(tab: NeuralMapTab) {
  const scope = { entity: 'entity graph', logistics: 'logistics map', causality: 'cause and effect map' }[tab.scope];
  const filter = tab.provenance ? Object.keys(tab.provenance).length : 0;
  const parts = [
    tab.rootObjectIds?.length ? `${plural(tab.rootObjectIds.length, 'root record')}${tab.includeNeighbours === false ? ' without their neighbours' : ' with their neighbours'}` : '',
    tab.selections?.length ? `selections: ${tab.selections.map(item => item.label).join(', ')}` : '',
    tab.searchQuery ? `search "${tab.searchQuery}"` : '',
    tab.isIsolated ? (tab.sourceIds.length ? `only ${plural(tab.sourceIds.length, 'chosen source')}` : 'its own sources only') : tab.sourceIds.length ? plural(tab.sourceIds.length, 'chosen source') : '',
    filter ? plural(filter, 'source filter') : '',
    tab.excludedRecordIds?.length ? `${plural(tab.excludedRecordIds.length + (tab.excludedRecordsNotKept || 0), 'hidden record')}${tab.excludedRecordsNotKept ? ` (the first ${HIDDEN_LIMIT.toLocaleString('en-US')} are kept)` : ''}` : '',
    tab.nodeConstruct ? 'a saved construct' : '', tab.cleared ? 'cleared view' : '',
  ].filter(Boolean);
  return `Neural Map tab "${tab.name}"${tab.updatedAt ? ` (changed ${new Date(tab.updatedAt).toUTCString()})` : ''}: ${scope}; ${parts.join('; ') || 'all of Unified Memory, no filters'}.`;
}

/** `savedAt` is the number of this version. It is the time of the send, not of the tab's last change: a new name or a
 * stricter field check changes what is kept without a new change time, and Memory refuses other content under a number it
 * has (F-819). */
export function neuralTabItem(tab: NeuralMapTab, savedAt = tab.updatedAt || tab.createdAt || 0): AdapterItem {
  return { id: tab.id, type: TAB_TYPE, scope: TAB_TYPE, timestamp: Math.max(savedAt, tab.updatedAt),
    content: { title: `Neural map · ${tab.name}`, data: { schema: NEURAL_TAB_SCHEMA, tab, summary: neuralTabSummary(tab) } },
    memoryContract: { record: 'app_snapshot', labels: ['Neural Map', 'Map tab'] } };
}

/** The exact tab a record keeps, or null for any other shape. */
export function decodeNeuralTab(payload: unknown): NeuralMapTab | null {
  const root = asRecord(payload);
  const data = [asRecord(asRecord(root.content).data), asRecord(asRecord(asRecord(root.data).content).data), asRecord(root.data)].find(item => item.schema === NEURAL_TAB_SCHEMA);
  return data ? portableNeuralTab(data.tab) : null;
}

export interface NeuralTabDeps {
  write(plan: AdapterPlan): Promise<unknown>;
  list(input: { limit: number; topic: string; signal?: AbortSignal }): Promise<RetainedAppRecordRef[]>;
  receive<T>(ref: RetainedAppRecordRef, decode: (payload: unknown) => T | null, signal?: AbortSignal): Promise<ReceivedAppRecord<T>>;
  withdraw(sourceId: string, reason: string): Promise<unknown>;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
}
async function bridge() { return import('../../unified-memory/runtime/worldMemoryIngestBridge'); }
export const neuralTabDeps = (): NeuralTabDeps => ({
  write: writeAppMemory,
  list: input => listRetainedAppRecords(NEURAL_TABS_FEATURE, input),
  receive: receiveAppRecord,
  withdraw: async (sourceId, reason) => (await bridge()).deleteWorldMemorySourceFromBridge(sourceId, reason),
  storage: window.localStorage,
});

const readSent = (storage: NeuralTabDeps['storage']) => { try { const parsed = asRecord(JSON.parse(storage.getItem(SENT_KEY) || '{}')); return new Map(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string')); } catch { return new Map<string, string>(); } };
const writeSent = (storage: NeuralTabDeps['storage'], sent: Map<string, string>) => { try { storage.setItem(SENT_KEY, JSON.stringify(Object.fromEntries([...sent].slice(-400)))); } catch { /* sent again at the next pass; an unchanged record is not stored twice */ } };
const readRemoved = (storage: NeuralTabDeps['storage']) => { try { const parsed = JSON.parse(storage.getItem(REMOVED_KEY) || '[]'); return new Set<string>(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []); } catch { return new Set<string>(); } };
const writeRemoved = (storage: NeuralTabDeps['storage'], removed: Set<string>) => { try { storage.setItem(REMOVED_KEY, JSON.stringify([...removed].slice(-400))); } catch { /* the withdrawal itself is journaled */ } };

/** Sends the tabs whose kept settings differ from what this device sent last. Returns counts; `more` means the pass
 * reached its limit and the caller may run another. */
export async function syncNeuralTabs(workspaces: readonly unknown[], deps: NeuralTabDeps = neuralTabDeps(), inMemory?: ReadonlySet<string>) {
  const sent = readSent(deps.storage);
  const changed: { tab: NeuralMapTab; signature: string }[] = [];
  let notKept = 0;
  workspaces.forEach((workspace, index) => {
    const tab = portableNeuralTab(workspace);
    if (!tab) { notKept += 1; return; }
    // Once sent, clearing the last setting must revise the record too, or Memory keeps the old search or 'cleared view'.
    if (!neuralTabHasSettings(tab, index) && !sent.has(tab.id)) return;
    const signature = neuralTabSignature(tab);
    // A tab this device sent that Memory no longer lists (a restored older store) is sent again.
    if (sent.get(tab.id) !== signature || (inMemory && !inMemory.has(tab.id))) changed.push({ tab, signature });
  });
  const batch = changed.slice(0, SEND_LIMIT);
  const results: PromiseSettledResult<void>[] = [];
  for (let at = 0; at < batch.length; at += SEND_GROUP) results.push(...await Promise.allSettled(batch.slice(at, at + SEND_GROUP).map(async ({ tab }) => {
    const result = asRecord(await deps.write(planAppMemoryWrite(NEURAL_TABS_FEATURE, neuralTabItem(tab, Date.now()))));
    if (result.status === 'working-state' || result.status === 'canonical-owner') throw Error(typeof result.reason === 'string' ? result.reason : 'Unified Memory did not take this tab.');
  })));
  let done = 0;
  results.forEach((result, index) => { if (result.status === 'fulfilled') { done += 1; sent.delete(batch[index].tab.id); sent.set(batch[index].tab.id, batch[index].signature); } });
  if (done) writeSent(deps.storage, sent);
  const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  return { sent: done, failed: batch.length - done, notKept, more: changed.length > batch.length, reason: failure ? String((failure.reason as Error)?.message || failure.reason) : '' };
}

/** Deleting a tab withdraws its record. The tab is marked so an opening before Memory confirms does not add it back. */
export async function withdrawNeuralTab(id: string, deps: NeuralTabDeps = neuralTabDeps()) {
  const removed = readRemoved(deps.storage); removed.add(id); writeRemoved(deps.storage, removed);
  const sent = readSent(deps.storage);
  // A tab that was never sent has no record to withdraw.
  if (!sent.has(id)) return false;
  sent.delete(id); writeSent(deps.storage, sent);
  await deps.withdraw(neuralTabSourceId(id), 'operator_deleted_map_tab');
  return true;
}

/** The tabs Memory keeps, newest record first. Unreadable or withdrawn records are left out. */
export async function readRetainedNeuralTabs(deps: NeuralTabDeps = neuralTabDeps(), signal?: AbortSignal) {
  const refs = await deps.list({ limit: READ_LIMIT, topic: TAB_TYPE, signal });
  const tabs: NeuralMapTab[] = [];
  for (let at = 0; at < refs.length; at += 4) {
    const received = await Promise.all(refs.slice(at, at + 4).map(ref => deps.receive(ref, decodeNeuralTab, signal)));
    for (const item of received) if (item.status === 'received' && !tabs.some(tab => tab.id === item.value.id)) tabs.push(item.value);
  }
  return tabs;
}

/** A map tab's record opened from the Library (Open in Neural Map). Returns the tab Memory keeps, or null when the
 * record is unavailable or is not the tab its source names. `held` says whether this device has the tab: a tab it lacks
 * gets its sent mark (so it is not written straight back) and loses its removed mark (the operator asked for it again). */
export async function openRetainedNeuralTab(launch: NeuralTabLaunch, held: (id: string) => boolean, deps: NeuralTabDeps = neuralTabDeps(), signal?: AbortSignal): Promise<NeuralMapTab | null> {
  const received = await deps.receive({ ...launch, title: '' }, decodeNeuralTab, signal);
  if (received.status !== 'received' || neuralTabSourceId(received.value.id) !== launch.sourceId) return null;
  const tab = received.value;
  if (!held(tab.id)) {
    const sent = readSent(deps.storage); sent.set(tab.id, neuralTabSignature(tab)); writeSent(deps.storage, sent);
    const removed = readRemoved(deps.storage); if (removed.delete(tab.id)) writeRemoved(deps.storage, removed);
  }
  return tab;
}

/** Opening Neural Map: this device's tabs and Memory are brought into step. Returns the tabs Memory kept that this device
 * lacked (the caller adds them after its own tabs) and what was sent. The device copy of a tab both hold is the working
 * copy: it is not replaced, and it is sent when it differs from what this device sent last. */
export async function reconcileNeuralTabs(workspaces: readonly unknown[], deps: NeuralTabDeps = neuralTabDeps(), signal?: AbortSignal) {
  const retained = await readRetainedNeuralTabs(deps, signal);
  signal?.throwIfAborted();
  const local = new Set(workspaces.map(workspace => asRecord(workspace).id).filter((id): id is string => typeof id === 'string'));
  const removed = readRemoved(deps.storage);
  const added = retained.filter(tab => !local.has(tab.id) && !removed.has(tab.id));
  // The sent marks of tabs Memory delivered are set, so the tabs just added are not written straight back.
  if (added.length) { const sent = readSent(deps.storage); for (const tab of added) sent.set(tab.id, neuralTabSignature(tab)); writeSent(deps.storage, sent); }
  const sync = await syncNeuralTabs(workspaces, deps, new Set(retained.map(tab => tab.id)));
  return { added, hiddenNotKept: added.filter(tab => tab.excludedRecordsNotKept).length, ...sync };
}
