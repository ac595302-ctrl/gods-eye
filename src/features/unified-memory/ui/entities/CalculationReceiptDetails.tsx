import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Calculator, ChartNoAxesCombined, FileText } from 'lucide-react';
import {
  analyticsOutputReportContext,
  readCalculationArtifact,
  type CalculationArtifact,
} from '../../../analytics/contracts/derivedArtifact';
import { formatMeasure } from '../../../analytics/contracts/measureValue';
import { receiveAppRecord } from '../../../../platform/memory/adapter/appDataReceiver';
import { investigationLaunch } from '../../../../shared/investigationContext';
import { useAppStore } from '../../../../store/useAppStore';
import InvestigationPin from '../../../investigations/ui/InvestigationPin';

/** Exact selected-source Analytics receipt in Unified Files, with zero recalculation or model calls. */
export default function CalculationReceiptDetails({
  recordId,
  sourceId,
  namespace,
}: {
  recordId: string;
  sourceId: string;
  namespace: string;
}) {
  const [artifact, setArtifact] = useState<CalculationArtifact | null>(null);
  const [error, setError] = useState('');
  const openWindow = useAppStore((state) => state.openWindow);

  useEffect(() => {
    const owner = new AbortController();
    setArtifact(null);
    setError('');
    void receiveAppRecord({ recordId, sourceId, namespace, title: '' }, readCalculationArtifact, owner.signal)
      .then((received) => {
        if (received.status !== 'received') {
          throw Error(
            received.status === 'unavailable'
              ? 'This calculation receipt is unavailable. Its source may have been withdrawn.'
              : 'This saved calculation format cannot be opened by this build. Complete source data remains available below.',
          );
        }
        if (!owner.signal.aborted) setArtifact(received.value);
      })
      .catch((reason) => {
        if (!owner.signal.aborted) setError(reason instanceof Error ? reason.message : 'Receipt unavailable.');
      });
    return () => owner.abort();
  }, [recordId, sourceId, namespace]);

  if (!artifact) {
    return (
      <section aria-label="Saved calculation receipt">
        <p role={error ? 'alert' : 'status'}>{error || 'Reading calculation receipt…'}</p>
      </section>
    );
  }

  const { context, receipt, chart } = artifact;
  const Icon = chart || context.artifactType === 'chart' ? ChartNoAxesCombined : Calculator;
  const formattedResult =
    receipt.result.value === null ? 'No numeric values' : formatMeasure(receipt.result.value, receipt.result.measure);
  const groups = receipt.result.groups || [];

  const openAnalytics = () =>
    openWindow(
      'analytics',
      context.title,
      {
        analyticsOutput: {
          recordId,
          sourceId,
          namespace,
          artifactId: context.artifactId,
          artifactRevision: context.artifactRevision,
        },
      },
      { width: 1180, height: 780 },
    );

  const citeInReport = () =>
    openWindow('report-studio', 'Report Studio', analyticsOutputReportContext(artifact, { recordId, sourceId }), {
      width: 1240,
      height: 780,
    });

  return (
    <section className="canonical-construct canonical-calculation-receipt" aria-label="Saved calculation receipt">
      <div className="canonical-construct-actions">
        <button type="button" onClick={openAnalytics}>
          <ArrowUpRight size={14} />
          Open in Analytics
        </button>
        <button type="button" onClick={citeInReport}>
          <FileText size={14} />
          Cite in Report Studio
        </button>
        <InvestigationPin context={context} />
      </div>
      <dl>
        <dt>Kind</dt>
        <dd>
          <Icon size={13} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 5 }} />
          {context.artifactType === 'chart' ? 'Comparison chart' : 'Calculation receipt'} · {context.operation}
        </dd>
        <dt>Result</dt>
        <dd>{formattedResult}</dd>
        <dt>Coverage</dt>
        <dd>
          {receipt.result.rows} rows · {receipt.result.included} included · {receipt.result.blank} blank ·{' '}
          {receipt.result.invalid} excluded
        </dd>
        <dt>Version</dt>
        <dd title={context.artifactRevision}>
          {context.artifactRevision.slice(0, 12)} · captured {new Date(context.capturedAt).toLocaleString()}
        </dd>
      </dl>
      {groups.length > 0 && (
        <details open={Boolean(chart)}>
          <summary>
            Grouped breakdown · {groups.length} {groups.length === 1 ? 'group' : 'groups'}
          </summary>
          <ul>
            {groups.map((group, index) => (
              <li key={index}>
                <strong>{group.key}</strong> ·{' '}
                {group.value === null ? 'No values' : formatMeasure(group.value, receipt.result.measure)}
                <small>
                  {' '}
                  ({group.included} included · {group.blank} blank · {group.invalid} excluded)
                </small>
              </li>
            ))}
          </ul>
        </details>
      )}
      <details>
        <summary>Exact recipe and source locations</summary>
        <p>{receipt.result.numericBasis}</p>
        {receipt.result.cells && (
          <p>
            {receipt.result.cells.sheet}!{receipt.result.cells.measureColumn}
            {receipt.result.cells.firstRow}:{receipt.result.cells.measureColumn}
            {receipt.result.cells.lastRow} · header row {receipt.result.cells.headerRow}
          </p>
        )}
        <p>
          Blank values excluded. Nonnumeric exclusion:{' '}
          {receipt.recipe.excludeInvalid ? 'explicitly allowed' : 'refused'}. {receipt.result.cachedFormulaCells} cached
          formula cells; no formula execution.
        </p>
        <pre>
          {JSON.stringify(
            {
              artifactId: context.artifactId,
              artifactRevision: context.artifactRevision,
              receiptId: receipt.id,
              recipe: receipt.recipe,
              unitOrdinals: receipt.unitOrdinals,
              headers: receipt.headers,
            },
            null,
            2,
          )}
        </pre>
      </details>
      <details>
        <summary>Pinned input lineage</summary>
        <ul>
          {context.inputs.map((input, index) => (
            <li key={index}>
              <strong>{input.title}</strong>
              <small>
                {' '}
                ·{' '}
                {input.kind === 'analytics'
                  ? `Source ${input.sourceId} · version ${input.sourceRevision.slice(0, 12)}`
                  : input.kind}
              </small>{' '}
              <button
                type="button"
                onClick={() => {
                  const target = investigationLaunch(input);
                  openWindow(target.type, target.title, target.data);
                }}
              >
                Open exact input <ArrowUpRight size={12} />
              </button>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
