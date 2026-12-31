import { canonicalParentPinSchema, type CanonicalParentPin } from '../../../shared/canonicalParentPins';
import type { IntelRuntimeStore } from '../../../platform/memory/server/intelRuntimeStore';
import { checkPinnedWorkflowInputs } from '../../../platform/memory/server/libraryCaptureLineage';
import { analyticsWorkflowPage, resolveUniversalHandoff } from '../../../platform/memory/server/universalHandoff';
import { retainedPublisherPinSchema, type RetainedPublisherPin, type RetainedReaderSource } from '../../../shared/readerSource';

export function listAnalyticsWorkflowOutputs(memory: IntelRuntimeStore, offset: number) {
  return analyticsWorkflowPage(memory, offset);
}

export interface AnalyticsWorkflowSnapshot {
  title: string;
  summary: string;
  capturedOutput: unknown;
  inputs: Array<CanonicalParentPin & { title: string; changed: boolean; publisherOriginal?: RetainedPublisherPin }>;
}

export function readAnalyticsWorkflowOutput(memory: IntelRuntimeStore, pin: CanonicalParentPin): AnalyticsWorkflowSnapshot {
  const resolved = resolveUniversalHandoff(memory, {
    version: 1, origin: 'files', destination: 'analytics', intent: 'open',
    records: [{ objectId: pin.objectId, expectedRevision: pin.revision, expectedSources: pin.sources }],
  });
  if (resolved.ok === false) throw Object.assign(Error(resolved.error), { statusCode: resolved.status });
  const item = resolved.value.items[0];
  const object = memory.getWorldMemoryObject(item.objectId);
  const sourceId = object?.metadata?.originSourceId;
  const namespace = object?.metadata?.payloadNamespace;
  const parents = canonicalParentPinSchema.array().min(1).max(200).safeParse(object?.metadata?.parentRecords);
  if (!item.analyticsWorkflow || !parents.success || typeof sourceId !== 'string' || typeof namespace !== 'string' ||
      !item.sourceIds.some(source => source.sourceId === sourceId)) {
    throw Object.assign(Error('The workflow receipt has no verified canonical original and source versions.'), { statusCode: 409 });
  }
  const snapshot = memory.readStructuredMemoryPayload(sourceId, namespace) as { content?: unknown } | null;
  if (snapshot?.content === undefined) {
    throw Object.assign(Error('The saved workflow output is unavailable.'), { statusCode: 404 });
  }
  const receipt = memory.getWorldMemorySourceById(sourceId);
  const originals = retainedPublisherPinSchema.array().max(60).safeParse(receipt?.metadata.automationPublisherOriginals);
  const inputs = checkPinnedWorkflowInputs(memory, parents.data).map(input => {
    const original = originals.success && originals.data.find(value => value.objectId === input.objectId &&
      input.sources.some(source => source.sourceId === value.sourceId));
    return original ? { ...input, publisherOriginal: original } : input;
  });
  return { title: item.title, summary: item.description, inputs, capturedOutput: snapshot.content };
}

export function readAnalyticsWorkflowPublisherOriginal(memory: IntelRuntimeStore, pin: CanonicalParentPin, objectId: string) {
  const output = readAnalyticsWorkflowOutput(memory, pin);
  const original = output.inputs.find(input => input.objectId === objectId)?.publisherOriginal;
  if (!original) throw Object.assign(Error('No complete publisher original was captured for this input.'), { statusCode: 404 });
  const manifest = memory.readStructuredMemoryPayload(original.sourceId, original.namespace) as { schema?: string; sha256?: string } | null;
  const saved = manifest?.schema === 'gods-eye.memory-payload-parts/v1' && manifest.sha256 === original.sha256
    ? memory.readLargeMemoryPayload(original.sourceId, original.namespace) as RetainedReaderSource | null : null;
  if (saved?.schema !== 'gods-eye.reader-source/v1' || typeof saved.text !== 'string') {
    throw Object.assign(Error('The saved publisher body is unavailable or failed its integrity check.'), { statusCode: 409 });
  }
  return { title: saved.title, publisher: saved.publisher, text: saved.text };
}
