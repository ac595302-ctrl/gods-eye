import { createHash } from 'node:crypto';
import type { IntelRuntimeStore } from '../../../../platform/memory/server/intelRuntimeStore';
import { resolveUniversalHandoff } from '../../../../platform/memory/server/universalHandoff';
import { PRIVATE_RESEARCH_ATTACHMENT_NAMESPACE } from '../../../../shared/researchMemory';
import { canonicalSourceVersionsSchema } from '../../../../shared/canonicalParentPins';
import { z } from 'zod';

const bodySchema = z.object({
  schema: z.literal('gods-eye.private-research-original/v1'),
  title: z.string().max(180), mime: z.string().max(160), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().min(1).max(8 * 1024 * 1024), base64: z.string().max(12 * 1024 * 1024),
}).strict();

function requirePrivateAccess(store: IntelRuntimeStore, recordId: string) {
  const selection = resolveUniversalHandoff(store, {
    version: 1, origin: 'files', destination: 'files', intent: 'open', records: [{ objectId: recordId }],
  });
  if (selection.ok === false) throw Object.assign(Error(selection.error), { statusCode: selection.status });
  return selection.value.items[0];
}

export function listPrivateResearchOriginals(store: IntelRuntimeStore, recordId: string) {
  requirePrivateAccess(store, recordId);
  const record = store.getWorldMemoryObject(recordId);
  if (record?.subtype !== 'research_analysis' || record.metadata.privateTurn !== true) return [];
  const parents = Array.isArray(record.metadata.parentRecords) ? record.metadata.parentRecords : [];
  const pins = new Map<string, string>();
  for (const parent of parents) {
    if (parent?.objectId) continue;
    const parsed = canonicalSourceVersionsSchema.safeParse(parent?.sources);
    if (!parsed.success) continue;
    for (const { sourceId, version } of parsed.data) {
      if (/^wm_research_(?:attachment|plugin_result)_[a-f0-9]{40}$/.test(sourceId)) pins.set(sourceId, version);
    }
  }
  if (pins.size > 200) throw Object.assign(Error('This private analysis exceeds the original lookup limit.'), { statusCode: 422 });
  return store.parentSourcePolicies([...pins.keys()]).flatMap(source => {
    if (!source.live || source.version !== pins.get(source.sourceId)) return [];
    const { objects } = store.listWorldMemoryObjects({
      provenance: { sourceId: source.sourceId }, subtypes: ['research_attachment', 'research_plugin_result'],
      limit: 2, includeTotal: false, includeRelations: false, policyProfile: 'operator-catalog',
    });
    const object = objects.find(row => row.metadata.originSourceId === source.sourceId && row.metadata.privateOriginal === true);
    if (!object) return [];
    return [{ objectId: object.id, title: object.displayLabel }];
  });
}

export function readPrivateResearchOriginal(store: IntelRuntimeStore, recordId: string) {
  const selection = requirePrivateAccess(store, recordId);
  const object = store.getWorldMemoryObject(recordId);
  const id = object?.metadata?.originSourceId;
  if (!object || !['research_attachment','research_plugin_result'].includes(object.subtype || '') ||
      object.metadata.privateOriginal !== true || typeof id !== 'string' ||
      !selection.sourceIds.some(source => source.sourceId === id)) {
    throw Object.assign(Error('This record has no private attachment original.'), { statusCode: 404 });
  }
  const saved = bodySchema.parse(store.readLargeMemoryPayload(id, PRIVATE_RESEARCH_ATTACHMENT_NAMESPACE));
  const bytes = Buffer.from(saved.base64, 'base64');
  if (bytes.length !== saved.bytes || createHash('sha256').update(bytes).digest('hex') !== saved.sha256 ||
      saved.sha256 !== object.metadata.originalSha256) throw Error('Private original failed its saved integrity check.');
  return { bytes, mime: saved.mime };
}
