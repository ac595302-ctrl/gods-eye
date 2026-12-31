import { lazy } from '../../../platform/lazyView';
import { parseDatasetBlock } from '../../../platform/datasets/shared/datasetBlock';
import type { SheetReportHost } from '../../../platform/sheets/ui/SheetReportDialog';
import { useReportStudioStore } from './reportStore';
import { createReadyReport } from './reportCreate';
import { insertDatasetBlock, reportSections } from './reportBlockInsert';

/**
 * Report Studio's side of a Sheet's Use in > Report (F-407 C1d-2d): the saved reports to choose from, the block's preview
 * (the renderer a report uses) and the add. The block goes into the report's text and the report is saved like any
 * other, which records the dataset's use; then the report opens. A new report says where its data came from. No model
 * runs and nothing else is written.
 */
const MAX_CHOICES = 50;
const Preview = lazy(() => import('../../ask-ai/ui/research/ResearchDatasetBlock'));

export function sheetReportHost(open: (reportId: string) => void): SheetReportHost {
  return {
    reports: () => useReportStudioStore.getState().reports.slice(0, MAX_CHOICES)
      .map(report => ({ id: report.id, title: report.title, updatedAt: report.updatedAt, sections: reportSections(report.answer) })),
    async add({ reportId, title, after, block, from }) {
      // The same check the report's renderer makes, so a block that would show as invalid is never saved.
      parseDatasetBlock(JSON.stringify(block));
      const store = useReportStudioStore.getState();
      let id: string;
      if (reportId) {
        const report = store.reports.find(item => item.id === reportId);
        if (!report) throw Error('That report is not in Reports any more. Choose another, or a new one.');
        store.save({ ...report, answer: insertDatasetBlock(report.answer, block, after), updatedAt: Math.max(Date.now(),report.updatedAt+1) },report.updatedAt);
        id = report.id;
      } else {
        const day = new Date().toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });
        const intro = `*Made from the table ${from.table} in the sheet “${from.sheet}” on ${day}. Its live data reads the table's live dataset.*`;
        id = createReadyReport({ title: title.trim() || from.table, markdown: insertDatasetBlock(intro, block), question: `Made from the table ${from.table} in the sheet “${from.sheet}”.` }).id;
      }
      open(id);
    },
    Preview,
  };
}
