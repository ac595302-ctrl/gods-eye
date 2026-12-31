import React, { useMemo } from 'react';
import { useDossierStore } from '../../../store/useDossierStore';
import { useReportStudioStore } from '../runtime/reportStore';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { useReportEmpty } from '../../../platform/widgets/widgetRead';
import { publishedLabel } from '../../../shared/publishedLabel';

/** The reports worked on last, of Report Studio and of the older report window, newest first. A press opens that one. */
export default React.memo(function ReportsWidget({ variant, onOpen, onEmpty }: FeatureWidgetProps) {
  const sessions = useDossierStore(state => state.sessions), reports = useReportStudioStore(state => state.reports);
  const rows = useMemo(() => [
    ...reports.map(item => ({ key: item.id, title: item.title, at: new Date(item.updatedAt).getTime(), open: () => { useReportStudioStore.getState().select(item.id); onOpen({ reportId: item.id }); } })),
    ...sessions.filter(item => item.targetName || item.dossierData || item.prompt).map(item => ({ key: item.id, title: item.title || item.targetName || 'Untitled report', at: item.updatedAt, open: () => { useDossierStore.getState().setActiveSession(item.id); onOpen({ legacyReportId: item.id }); } })),
  ].sort((a, b) => b.at - a.at).slice(0, variant === 'detail' ? 8 : 4), [reports, sessions, variant, onOpen]);
  useReportEmpty(!rows.length, onEmpty);
  return rows.length ? <div className="cw-rows">{rows.map(row => <button type="button" key={row.key} onClick={row.open}><strong>{row.title}</strong><span>Changed {publishedLabel(new Date(row.at).toISOString())}</span></button>)}</div>
    : <p className="cw-quiet">No saved report. <button type="button" className="cw-inline" onClick={() => onOpen()}>Create a report</button></p>;
});
