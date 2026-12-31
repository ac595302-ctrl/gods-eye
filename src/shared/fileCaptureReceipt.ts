import type {WorldMemoryIngressEnvelopeV2, WorldMemoryIngressResponseV2} from '../types/worldMemory';

const saved = (value:unknown) => value === 'created' || value === 'updated' || value === 'reused';

/** A completed source receipt alone says nothing about the Files record or its
 * structured payload. The server also binds the canonical write to the request
 * received before it tightened grants. Original bytes have their own receipt. */
export function requireSavedFile(request: WorldMemoryIngressEnvelopeV2, value: unknown) {
  const expected=request.delivery;
  const body=value as (WorldMemoryIngressResponseV2 & {objectId?:unknown; fileProof?:{
    version:number;requestKey:string;sourceId:string;sourceRevisionNumber?:number|null;
    objectId:string;objectRevision:number;contentHash:string;namespace:string;
  }}) | undefined;
  const proof=body?.fileProof, receipt=body?.receipt, source=body?.result?.source;
  if (!expected || !proof || proof.version !== 1 ||
      proof.requestKey !== expected.deliveryKey || proof.sourceId !== expected.sourceId ||
      (proof.sourceRevisionNumber ?? null) !== (expected.sourceRevisionNumber ?? null) ||
      !proof.objectId || typeof proof.objectId !== 'string' || proof.objectId !== body?.objectId ||
      !Number.isSafeInteger(proof.objectRevision) || proof.objectRevision < 1 ||
      !source || source.id !== expected.sourceId || source.deletedAt || source.quarantineStatus !== 'clear' ||
      source.sourceApp !== 'files' || source.sourceKind !== 'app_data' ||
      typeof source.contentHash !== 'string' || !source.contentHash || source.contentHash !== proof.contentHash ||
      proof.namespace !== 'saved-file-' + source.contentHash ||
      !receipt || receipt.sourceId !== expected.sourceId || receipt.status !== 'completed' ||
      (receipt.sourceRevisionNumber ?? null) !== (expected.sourceRevisionNumber ?? null) ||
      !saved(body.outcome) || !saved(receipt.outcome)) {
    // This is a transport failure. Preserve the outbox entry for an idempotent retry.
    throw Object.assign(Error('Unified Files could not confirm the saved version. The local copy was kept.'),{status:503});
  }
}
