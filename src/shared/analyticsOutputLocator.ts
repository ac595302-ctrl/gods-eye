/** An Analytics output navigation target carries identifiers and pinned version
 * hashes only. The destination re-reads current Memory source eligibility and
 * verifies the Analytics artifact revision before opening. Keep this module free
 * of heavy decoders or UI dependencies so initial route closures stay lean. */
export const ANALYTICS_OUTPUT_SOURCE_PREFIX = 'wm_analytics_artifact_';

export function analyticsOutputSourceId(artifactId: string): string {
  return ANALYTICS_OUTPUT_SOURCE_PREFIX + artifactId;
}

export type AnalyticsOutputLaunch = {
  recordId: string;
  sourceId: string;
  namespace: string;
  artifactId: string;
  artifactRevision: string;
};

function boundedPart(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= limit && !/[\u0000-\u001f]/.test(value);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_RE = /^[a-f0-9]{64}$/;
const NAMESPACE_RE = /^(?:saved-file-[A-Za-z0-9_:-]{6,84}|large-[a-f0-9]{32})$/;

export function parseAnalyticsOutputLaunch(value: unknown): AnalyticsOutputLaunch | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (
    keys.length !== 5 ||
    !['recordId', 'sourceId', 'namespace', 'artifactId', 'artifactRevision'].every((key) => Object.hasOwn(value, key))
  ) {
    return null;
  }
  const { recordId, sourceId, namespace, artifactId, artifactRevision } = value as Record<string, unknown>;
  if (
    !boundedPart(recordId, 180) ||
    !boundedPart(sourceId, 300) ||
    !boundedPart(namespace, 100) ||
    !NAMESPACE_RE.test(namespace) ||
    typeof artifactId !== 'string' ||
    !UUID_RE.test(artifactId) ||
    typeof artifactRevision !== 'string' ||
    !SHA256_RE.test(artifactRevision) ||
    sourceId !== analyticsOutputSourceId(artifactId)
  ) {
    return null;
  }
  return { recordId, sourceId, namespace, artifactId, artifactRevision };
}

export function isCalculationReceipt(record: { subtype?: string | null; metadata?: Record<string, unknown> }): boolean {
  return record.subtype === 'calculation_receipt' || record.metadata?.recordType === 'calculation_receipt';
}

export function isPinnedWorkflowOutput(record: { subtype?: string | null; metadata?: Record<string, unknown> }): boolean {
  return record.subtype === 'automation_artifact' &&
    Array.isArray(record.metadata?.parentRecords) && record.metadata.parentRecords.length > 0;
}
