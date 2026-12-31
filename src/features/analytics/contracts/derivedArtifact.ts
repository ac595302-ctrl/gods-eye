import { artifactContextSchema, type ArtifactContext } from '../../../shared/investigationContext';
import { formatMeasure } from './measureValue';
import type { CalculationReceipt } from './sourceCalculation';

export type CalculationArtifact = {
  schema: 'gods-eye.derived-artifact/v1';
  context: ArtifactContext;
  receipt: CalculationReceipt;
  chart?: { type: 'horizontal-bar' };
  inputState: string;
};
export type WorkflowArtifact = {
  schema: 'gods-eye.derived-artifact/v1';
  context: ArtifactContext;
  workflow: { workspaceArtifactId: string; producerKind: string; capturedPayload: unknown; unversionedInputs: number };
  inputState: string;
};
export type DerivedArtifact = CalculationArtifact | WorkflowArtifact;

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Validates a canonical or local calculation receipt payload without executing
 * formulas or coercing malformed records. Accepts both adapter envelopes and
 * direct CalculationArtifact snapshots. */
export function readCalculationArtifact(payload: unknown): CalculationArtifact | null {
  const outer = asObject(payload);
  if (!outer) return null;
  const content = asObject(outer.content);
  const data = asObject(content?.data);
  const raw = asObject(content?.artifact) || asObject(data?.artifact) || content || outer;
  if (!raw || raw.schema !== 'gods-eye.derived-artifact/v1' || !('receipt' in raw)) return null;
  const context = artifactContextSchema.safeParse(raw.context);
  if (!context.success || (context.data.artifactType !== 'calculation' && context.data.artifactType !== 'chart')) return null;
  const receipt = asObject(raw.receipt);
  if (
    !receipt ||
    typeof receipt.id !== 'string' ||
    !receipt.id ||
    typeof receipt.sourceId !== 'string' ||
    !receipt.sourceId ||
    typeof receipt.sourceTitle !== 'string' ||
    !asObject(receipt.recipe) ||
    !asObject(receipt.result) ||
    !Array.isArray(receipt.unitOrdinals) ||
    !Array.isArray(receipt.headers) ||
    typeof raw.inputState !== 'string' ||
    !/^[a-f0-9]{64}$/.test(raw.inputState)
  ) {
    return null;
  }
  if (raw.chart !== undefined) {
    const chart = asObject(raw.chart);
    if (!chart || chart.type !== 'horizontal-bar') return null;
  }
  return {
    schema: 'gods-eye.derived-artifact/v1',
    context: context.data,
    receipt: receipt as unknown as CalculationReceipt,
    ...(raw.chart ? { chart: { type: 'horizontal-bar' as const } } : {}),
    inputState: raw.inputState,
  };
}

function deterministicUuidFromHex(hex64: string, saltByte: string): string {
  const clean = /^[a-f0-9]{64}$/i.test(hex64) ? hex64.toLowerCase() : '0'.repeat(64);
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-4${clean.slice(13, 16)}-a${saltByte}${clean.slice(18, 20)}-${clean.slice(20, 32)}`;
}

/** Prepares a complete, version-pinned Report Studio handoff for a retained
 * Analytics calculation or chart. Opening Report Studio makes zero model calls. */
export function analyticsOutputReportContext(
  artifact: CalculationArtifact,
  options: { recordId?: string; sourceId?: string } = {},
) {
  const { context, receipt } = artifact;
  const resultDisplay =
    receipt.result.value === null ? 'No numeric values' : formatMeasure(receipt.result.value, receipt.result.measure);
  const groupLines = (receipt.result.groups || []).map(
    (group) =>
      `- ${group.key}: ${group.value === null ? 'No values' : formatMeasure(group.value, receipt.result.measure)} (${group.included} included, ${group.blank} blank, ${group.invalid} excluded)`,
  );
  const inputLines = context.inputs.map((input) =>
    input.kind === 'analytics'
      ? `- ${input.title} (Analytics source ${input.sourceId}, revision ${input.sourceRevision.slice(0, 12)}${input.unitId ? `, unit ${input.unitId}` : ''})`
      : `- ${input.title}`,
  );
  const lines = [
    `Retained Analytics ${context.artifactType}: ${context.title}`,
    `Artifact ID: ${context.artifactId} · Version: ${context.artifactRevision} · Captured: ${context.capturedAt}`,
    `Operation: ${context.operation}`,
    `Result: ${resultDisplay} (${receipt.result.rows} rows · ${receipt.result.included} included · ${receipt.result.blank} blank · ${receipt.result.invalid} excluded · ${receipt.result.cachedFormulaCells} cached formula cells)`,
    `Numeric basis: ${receipt.result.numericBasis}`,
    ...(groupLines.length ? [`Grouped breakdown:\n${groupLines.join('\n')}`] : []),
    `Pinned inputs:\n${inputLines.join('\n')}`,
    ...(options.recordId ? [`Canonical Unified Memory record: ${options.recordId}${options.sourceId ? ` (source ${options.sourceId})` : ''}`] : []),
  ];
  const serialized = JSON.stringify(artifact);
  const annotationId = deterministicUuidFromHex(context.artifactRevision, '1');
  const conversationId = deterministicUuidFromHex(context.artifactRevision, '2');
  const snapshot = {
    version: 1 as const,
    conversationId,
    title: context.title.slice(0, 200),
    capturedAt: new Date().toISOString(),
    investigation: {
      version: 'intel-investigation/v1' as const,
      revision: 1,
      annotations: [
        {
          id: annotationId,
          kind: 'note' as const,
          text: `${context.title} (${context.operation}): ${context.summary}`.slice(0, 2000),
          context,
          evidence: [],
        },
      ],
    },
    receipts: [],
    ...(serialized.length <= 340_000
      ? {
          outputs: [
            {
              state: 'captured' as const,
              context,
              content: serialized,
            },
          ],
        }
      : {}),
  };
  return {
    title: context.title.slice(0, 160),
    question: `Write a concise, source-backed brief incorporating this retained Analytics ${context.artifactType} (${context.title}), citing its exact input versions, measured values, and scope limitations.`,
    context: lines.join('\n\n'),
    citations: options.recordId
      ? [{ id: options.recordId, provider: 'memory', remoteId: options.recordId, title: context.title }]
      : [{ id: context.artifactId, title: context.title }],
    source: 'Analytics',
    investigationSnapshot: snapshot,
  };
}
