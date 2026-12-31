import { noJson } from '../../../shared/noJson';
import { useSyncExternalStore } from 'react';
import { investigationItemKey, type InvestigationDetail, type InvestigationItem, type InvestigationSummary } from '../../../shared/investigationRecord';
import type { ThesisSeriesImport, ThesisViewInput } from '../../../shared/investigationThesis';

/** Investigations as every surface sees them: one list and the details read so far, refreshed behind what is shown. The
 * last list is kept on this device so menus open with it at once; the records themselves live in Unified Memory. */
const CACHE = 'gods-eye:investigations:v1';
interface Snapshot { list: InvestigationSummary[]; details: Record<string, InvestigationDetail>; state: 'cached' | 'loading' | 'ready' | 'failed'; error?: string }
const cached = (): InvestigationSummary[] => { try { const value = JSON.parse(localStorage.getItem(CACHE) || '[]'); return Array.isArray(value) ? value.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string' && item.kinds).slice(0, 300) : []; } catch { return []; } };
let snapshot: Snapshot = { list: typeof localStorage === 'undefined' ? [] : cached(), details: {}, state: 'cached' };
const listeners = new Set<() => void>();
const publish = (next: Partial<Snapshot>) => { snapshot = { ...snapshot, ...next }; for (const listener of listeners) listener(); };
const keep = (list: InvestigationSummary[]) => { try { localStorage.setItem(CACHE, JSON.stringify(list.map(({ brief: _brief, ...rest }) => ({ ...rest, brief: '' })))); } catch { /* private or full storage: the list is read again */ } return list; };
async function call<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/investigations' + path, { method, credentials: 'same-origin', cache: 'no-store', signal, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const value = await response.json().catch(noJson);
  if (!response.ok) throw Error(value.error || `Investigations could not be reached (${response.status}).`);
  return value as T;
}
/** Puts one investigation's newest state into the list and the details. */
function took(detail: InvestigationDetail) {
  const { items: _items, ...summary } = detail;
  publish({ details: { ...snapshot.details, [detail.id]: detail }, list: keep([summary, ...snapshot.list.filter(item => item.id !== detail.id)]), state: 'ready', error: undefined });
  return detail;
}
let loading: Promise<void> | undefined;
export const investigations = {
  load(): Promise<void> {
    loading ??= (async () => {
      if (snapshot.state !== 'ready') publish({ state: 'loading' });
      try { const { investigations: list } = await call<{ investigations: InvestigationSummary[] }>(''); if (!Array.isArray(list)) throw Error('Investigations could not be read.'); publish({ list: keep(list), state: 'ready', error: undefined }); }
      catch (error) { publish({ state: 'failed', error: error instanceof Error ? error.message : 'Investigations could not be read.' }); }
      finally { loading = undefined; }
    })();
    return loading;
  },
  async open(id: string, signal?: AbortSignal) { return took(await call<InvestigationDetail>('/' + encodeURIComponent(id), 'GET', undefined, signal)); },
  async create(name: string, items: InvestigationItem[] = []) { return took(await call<InvestigationDetail>('', 'POST', { name, ...(items.length ? { items } : {}) })); },
  async update(id: string, patch: { name?: string; brief?: string; status?: string }) { return took(await call<InvestigationDetail>('/' + encodeURIComponent(id), 'PATCH', patch)); },
  async add(id: string, items: InvestigationItem[]) { const detail = took(await call<InvestigationDetail>(`/${encodeURIComponent(id)}/items`, 'POST', { items })); if (items.some(item => 'objectId' in item && item.objectId)) window.dispatchEvent(new CustomEvent('world-memory:invalidated')); return detail; },
  async remove(id: string, keys: string[]) { return took(await call<InvestigationDetail>(`/${encodeURIComponent(id)}/items/remove`, 'POST', { keys })); },
  async note(id: string, key: string, note: string) { return took(await call<InvestigationDetail>(`/${encodeURIComponent(id)}/items/note`, 'POST', { key, note })); },
  /** Opens a fixed public-data sample; made once, then the same investigation. */
  async openSample(sampleId: string) { return took(await call<InvestigationDetail>(`/samples/${encodeURIComponent(sampleId)}`, 'POST', {})); },
  async addView(id: string, view: ThesisViewInput) { return took(await call<InvestigationDetail>(`/${encodeURIComponent(id)}/views`, 'POST', view)); },
  /** Imports a data series (Stock Desk price history or an Analytics table) into the thesis. No model run. */
  async addSeries(id: string, input: ThesisSeriesImport) { return took(await call<InvestigationDetail>(`/${encodeURIComponent(id)}/series`, 'POST', input)); },
  /** Adds a price series' values after its last kept date. */
  async refreshSeries(id: string, seriesId: string) { return took(await call<InvestigationDetail>(`/${encodeURIComponent(id)}/series/${encodeURIComponent(seriesId)}/refresh`, 'POST', {})); },
  async withdrawView(id: string, viewId: string) { return took(await call<InvestigationDetail>(`/${encodeURIComponent(id)}/views/${encodeURIComponent(viewId)}/withdraw`, 'POST', {})); },
  async archive(id: string) { await call('/' + encodeURIComponent(id), 'DELETE'); const { [id]: _gone, ...details } = snapshot.details; publish({ details, list: keep(snapshot.list.filter(item => item.id !== id)) }); },
  /** Which of these are already in an investigation that has been read. */
  holds(id: string, items: readonly InvestigationItem[]) { const keys = new Set(snapshot.details[id]?.items.map(item => item.key)); return items.length > 0 && items.every(item => keys.has(investigationItemKey(item))); },
};
export const useInvestigations = () => useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, () => snapshot);

/** What each open screen is about now (the article in Reader, the chat in Intel Search, the chosen record or asset), so the
 * panel can offer "Add this" without the operator finding a button. Nothing is sent anywhere. */
export interface CurrentSubject { source: string; label: string; items: InvestigationItem[] }
let subjects: CurrentSubject[] = [];
const subjectListeners = new Set<() => void>();
export function publishSubject(subject: CurrentSubject | null, source: string) {
  const next = [...subjects.filter(item => item.source !== source), ...(subject?.items.length ? [subject] : [])].slice(-6);
  if (JSON.stringify(next) === JSON.stringify(subjects)) return;
  subjects = next; for (const listener of subjectListeners) listener();
}
export const useCurrentSubjects = () => useSyncExternalStore(listener => { subjectListeners.add(listener); return () => subjectListeners.delete(listener); }, () => subjects);
