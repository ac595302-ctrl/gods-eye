import '../../../platform/studio/ui/studioChrome.css';
import StudioAiDrawer from '../../../platform/studio-ai/ui/StudioAiDrawer';
import { applySelectedReportChanges } from '../../../platform/studio-ai/shared/studioPlan';
import type { StudioReport } from '../contracts/report';
import { reportPublicSources } from '../runtime/reportPublish';
import { reportAssistIdeas, reportAssistText, reportForModel } from '../runtime/reportAssist';

/**
 * AI Assist on a report tab (F-407 C4): the same panel as in Sheets, Documents and Decks, beside the report. It reads the
 * report's sections, the values its live tables and charts show, and the other open items the person chooses; the
 * report changes only when the person applies the changes they keep.
 */
export default function ReportAiAssist({ getReport, workspaceKey, onApply, onClose }: {
  getReport(): StudioReport | undefined;
  workspaceKey: string;
  /** The report as it was read, its new text, and how many changes were kept. */
  onApply(report: StudioReport, next: string, count: number): void;
  onClose(): void;
}) {
  return (
    <div className="studio-evidence-inspector studio-report-ai ge-studio-editor">
      <StudioAiDrawer
        target="report"
        ideas={() => reportAssistIdeas(reportAssistText(getReport()?.answer ?? '').text)}
        drawingSources={() => { const report = getReport(); return { text: reportAssistText(report?.answer ?? '').text, citations: report ? reportPublicSources(report) : [] }; }}
        workspaceKey={workspaceKey}
        getDocument={() => { const report = getReport(); return report ? reportForModel(report) : null; }}
        onApplySelected={(proposal, acceptedIds, count) => {
          const report = getReport();
          if (!report) return;
          // Refused (with a plain reason in the panel) when the report changed after the preview was made.
          const { text, restore } = reportAssistText(report.answer);
          const next = applySelectedReportChanges(text, proposal, acceptedIds);
          if (next === null || next === text) { onClose(); return; }
          onApply(report, restore(next), count);
        }}
        onClose={onClose}
      />
    </div>
  );
}
