import {requireSavedFile} from '../../../shared/fileCaptureReceipt';
import { noJson } from '../../../shared/noJson';
import { forgetKeptRecords } from '../../../platform/keptState';
import type {
  WorldMemoryBundle,
  WorldMemoryIngestRequest,
  WorldMemoryIngestResult,
  WorldMemoryIngressResponseV2,
  WorldMemoryStatus,
} from '../../../types/worldMemory';
import { createWorldMemoryIngressEnvelope } from './worldMemoryIngressIdentity';
import { notifyWorldMemoryRevoked } from './worldMemoryInvalidation';

export class WorldMemoryDeliveryRetired extends Error{
  constructor(readonly outcome:'stale'|'superseded'|'revoked'){
    super(`The server retired this ${outcome} delivery; no source was restored or replaced.`);
    this.name='WorldMemoryDeliveryRetired';
  }
}

async function parseResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const payload = await response.json().catch(noJson);
    throw Object.assign(new Error(typeof payload?.error==='string'?payload.error.slice(0,1000):`World memory request failed (${response.status})`),{status:response.status});
  }
  return response.json() as Promise<T>;
}

export async function getWorldMemoryStatus() {
  return parseResponse<{ status: WorldMemoryStatus }>(await fetch('/api/world-memory/status')).then((payload) => payload.status);
}

export async function ingestWorldMemory(packet: WorldMemoryIngestRequest,caller?:AbortSignal) {
  const envelope = createWorldMemoryIngressEnvelope(packet);
  const deadline=AbortSignal.timeout(20_000);
  const signal=caller?AbortSignal.any([caller,deadline]):deadline;
  let response = await parseResponse<WorldMemoryIngressResponseV2>(await fetch('/api/world-memory/ingest-v2', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(envelope),
    signal,
  }));
  // The normal server path is synchronous. This bounded replay handles a
  // second process that is still finishing the same durable receipt without
  // making the browser own correctness or waiting indefinitely.
  for (let attempt = 0; !response.result && response.receipt.status === 'processing' && attempt < 5; attempt += 1) {
    await new Promise((resolve) => globalThis.setTimeout(resolve, 50));
    response = await parseResponse<WorldMemoryIngressResponseV2>(await fetch('/api/world-memory/ingest-v2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope),
      signal,
    }));
  }
  if (!response.result) {
    const outcome=response.outcome||response.receipt.outcome,receipt=response.receipt,delivery=envelope.delivery!;
    // A completed historical receipt intentionally has no old materialization
    // after a newer version or withdrawal. Only this exact server receipt can
    // retire the pending transport copy; an arbitrary empty 200 is not an ACK.
    if(receipt.status==='completed'&&['stale','superseded','revoked'].includes(outcome)
      &&receipt.idempotencyKey===envelope.idempotencyKey&&receipt.deliveryKey===delivery.deliveryKey
      &&receipt.sourceId===delivery.sourceId&&receipt.contentRevision===delivery.contentRevision
      &&receipt.policyRevision===delivery.policyRevision&&receipt.generation===delivery.generation
      &&(receipt.sourceRevision||null)===(delivery.sourceRevision||null)
      &&(receipt.sourceRevisionNumber??null)===(delivery.sourceRevisionNumber??null)){
      throw new WorldMemoryDeliveryRetired(outcome as 'stale'|'superseded'|'revoked');
    }
    throw Object.assign(new Error(`World Memory delivery ${response.receipt.outcome} did not return a materialized result.`),{status:response.receipt.status==='processing'?503:409});
  }
  if (packet.sourceApp === 'files' && packet.sourceKind === 'app_data') requireSavedFile(envelope,response);
  return response.result satisfies WorldMemoryIngestResult;
}

export async function deleteWorldMemorySource(sourceId: string, options: { reason?: string; hard?: boolean } = {}) {
  const params = new URLSearchParams();
  if (options.hard) params.set('hard', '1');
  const response = await fetch(`/api/world-memory/sources/${encodeURIComponent(sourceId)}${params.size ? `?${params.toString()}` : ''}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      reason: options.reason || 'client_source_removed',
      hard: options.hard === true,
    }),
  });
  const result = await parseResponse<{ ok: true; sourceId: string }>(response);
  forgetKeptRecords();
  notifyWorldMemoryRevoked();
  return result;
}

/** Restores saved app data the operator withdrew; the host checks policy and parents. */
export async function restoreWorldMemorySource(sourceId: string,expectedMemoPin?:string) {
  const response = await fetch(`/api/world-memory/sources/${encodeURIComponent(sourceId)}/restore`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(expectedMemoPin?{expectedMemoPin}:{}) });
  const result = await parseResponse<{ status: 'restored' | 'already_live'; sourceId: string }>(response);
  notifyWorldMemoryRevoked();
  return result;
}

export async function exportWorldMemoryBundle(options: { includeText?: boolean; projectId?: string; sourceApp?: string } = {}) {
  const params = new URLSearchParams();
  if (options.includeText) params.set('includeText', '1');
  if (options.projectId) params.set('projectId', options.projectId);
  if (options.sourceApp) params.set('sourceApp', options.sourceApp);
  const response = await fetch(`/api/world-memory/export?${params.toString()}`);
  return parseResponse<WorldMemoryBundle>(response);
}
