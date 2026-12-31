import { noJson } from '../../../../shared/noJson';
import { intelRuntimeClient } from '../../../../application/clients/intelRuntimeClient';
import type { MemoryRecord } from '../../../../platform/memory/server/recordDetail';
import type { Chain, Direction } from './chainModel';

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init }), value = await response.json().catch(noJson);
  if (!response.ok) throw Error((value as { error?: string }).error || `The chain is unavailable (${response.status}).`);
  return value as T;
}
const send = <T,>(url: string, method: string, body: unknown) => call<T>(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const readChain = (subjectId: string, direction: Direction, signal?: AbortSignal) => call<Chain>('/api/world-memory/analysis/chain?' + new URLSearchParams({ subjectId, direction, depth: '3' }), { signal });
export const saveChain = (subjectId: string, direction: Direction) => send<{ recordId: string | null; created: boolean }>('/api/world-memory/analysis/chains', 'POST', { subjectId, direction, depth: 3 });
/** What a person decided about a recorded step; the same call with the earlier values takes it back. */
export const setStep = (id: string, state: { status?: string; epistemicStatus?: string }, decision: string) => send(`/api/world-memory/relations/${encodeURIComponent(id)}`, 'PATCH', { ...state, metadata: { operatorDecision: decision, operatorDecidedAt: new Date().toISOString() } });
export const addStep = async (step: { sourceObjectId: string; targetObjectId: string; relationType: string }, how: string) =>
  (await send<{ relation: { id: string } }>('/api/world-memory/relations', 'POST', { ...step, status: 'verified', epistemicStatus: 'operator_stated', metadata: { statedBy: 'operator', operatorDecidedAt: new Date().toISOString(), ...(how ? { mechanism: how } : {}) } })).relation.id;
export const removeStep = (id: string) => send(`/api/world-memory/relations/${encodeURIComponent(id)}`, 'DELETE', { reason: 'operator_took_back' });

export interface LinkedRecord { id: string; label: string; kind?: string }
/** The event's own record: what it says, who and where it names, the larger event and the events inside it. */
export const readEvent = (id: string, signal: AbortSignal) => call<MemoryRecord>(`/api/world-memory/records/${encodeURIComponent(id)}`, { signal });
export async function readEventDates(ids: string[], signal: AbortSignal) {
  const { dates = [] } = await call<{ dates?: Array<{ id: string; eventTime?: string; publishedAt?: string }> }>('/api/world-memory/timeline-dates', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ objectIds: ids }) });
  return Object.fromEntries(dates.map(row => [row.id, row.eventTime || row.publishedAt || ''])) as Record<string, string>;
}
export const findEvents = async (query: string, signal: AbortSignal) => (await intelRuntimeClient.searchUnifiedMemory({ query, kinds: ['event'], limit: 8 }, signal)).hits.map(hit => ({ id: hit.object.id, label: hit.object.displayLabel }));
