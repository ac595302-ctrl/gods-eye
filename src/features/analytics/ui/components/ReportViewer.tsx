import React from 'react';
import { ReportData, AnalyticsConfig } from '../types';
import { SafeMarkdown } from '../../../../components/common/SafeMarkdown';
import { SavedReportChart, type SavedChart } from './SavedReportChart';
import './savedReportChart.css';

interface ReportViewerProps {
  report: ReportData;
  config: AnalyticsConfig;
}

export function ReportViewer({ report, config }: ReportViewerProps) {
  const renderChart = (chart: SavedChart) => <SavedReportChart chart={chart} />;

  const renderDocument = () => (
    <div className="max-w-4xl mx-auto bg-white text-slate-900 p-12 rounded-xl shadow-xl min-h-[800px]">
      <h1 className="text-4xl font-bold mb-6 border-b pb-4 [letter-spacing:var(--ge-display-tracking)]">{report.title}</h1>
      <div className="mb-8 text-lg text-slate-700 italic">
        <SafeMarkdown>{report.summary}</SafeMarkdown>
      </div>
      
      {report.sections.map((section, idx) => (
        <div key={idx} className="mb-8">
          <h2 className="text-2xl font-semibold mb-4 text-slate-800 [letter-spacing:var(--ge-display-tracking)]">{section.title}</h2>
          <div className="prose prose-slate max-w-none">
            <SafeMarkdown>{section.content}</SafeMarkdown>
          </div>
          
          {section.type === 'table' && section.tableData && (
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 border border-slate-200">
                <thead className="bg-slate-50">
                  <tr>
                    {section.tableData[0]?.map((header, i) => (
                      <th key={i} className="px-6 py-3 text-left text-xs font-medium text-slate-500">{header}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-slate-200">
                  {section.tableData.slice(1).map((row, i) => (
                    <tr key={i}>
                      {row.map((cell, j) => (
                        <td key={j} className="px-6 py-4 whitespace-nowrap text-sm text-slate-500">{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ))}
      
      {report.charts && report.charts.length > 0 && (
        <div className="mt-12">
          <h2 className="text-2xl font-semibold mb-6 text-slate-800 [letter-spacing:var(--ge-display-tracking)]">Visualizations</h2>
          <div className="grid grid-cols-1 gap-8">
            {report.charts.map((chart, idx) => (
              <div key={idx} className="bg-slate-50 p-6 rounded-xl border border-slate-200 text-slate-800 [--saved-chart-mark:#2563c4]">
                <h3 className="text-lg font-medium mb-4 text-center">{chart.title}</h3>
                {renderChart(chart)}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  const renderPresentation = () => (
    <div className="max-w-5xl mx-auto space-y-8">
      {/* Title Slide */}
      <div className="aspect-video ge-card flex flex-col items-center justify-center p-12 text-center shadow-2xl">
        <h1 className="text-5xl font-semibold text-(--ge-ink) mb-6 [letter-spacing:var(--ge-display-tracking)]">{report.title}</h1>
        <div className="text-xl text-(--ge-ink-2) max-w-3xl">
          <SafeMarkdown>{report.summary}</SafeMarkdown>
        </div>
      </div>
      
      {/* Content Slides */}
      {report.sections.map((section, idx) => (
        <div key={idx} className="aspect-video [background:var(--ge-sidebar-card)] border border-(--ge-hair) rounded-xl p-12 shadow-xl flex flex-col">
          <h2 className="text-3xl font-semibold text-(--ge-ink) mb-8 border-b border-(--ge-hair) pb-4 [letter-spacing:var(--ge-display-tracking)]">{section.title}</h2>
          <div className="flex-1 overflow-y-auto text-xl text-(--ge-ink-2) prose prose-invert max-w-none">
            <SafeMarkdown>{section.content}</SafeMarkdown>
          </div>
        </div>
      ))}
      
      {/* Chart Slides */}
      {report.charts?.map((chart, idx) => (
        <div key={`chart-${idx}`} className="aspect-video [background:var(--ge-sidebar-card)] border border-(--ge-hair) rounded-xl p-12 shadow-xl flex flex-col">
          <h2 className="text-3xl font-semibold text-(--ge-ink) mb-8 border-b border-(--ge-hair) pb-4 [letter-spacing:var(--ge-display-tracking)]">{chart.title}</h2>
          <div className="flex-1 flex items-center justify-center">
            {renderChart(chart)}
          </div>
        </div>
      ))}
    </div>
  );

  const renderSpreadsheet = () => (
    <div className="max-w-full mx-auto bg-white text-slate-900 rounded-xl shadow-xl overflow-hidden min-h-[800px]">
      <h1 className="border-b border-slate-200 px-6 pt-6 pb-4 text-2xl font-semibold text-slate-900 [letter-spacing:var(--ge-display-tracking)]">{report.title}</h1>
      
      <div className="p-6">
        <div className="mb-8 rounded-lg bg-slate-50 p-4 text-slate-800">
          <h3 className="font-bold mb-2">Summary</h3>
          <div className="prose prose-sm max-w-none">
            <SafeMarkdown>{report.summary}</SafeMarkdown>
          </div>
        </div>
        
        {report.sections.map((section, idx) => (
          <div key={idx} className="mb-12">
            <h2 className="text-lg font-bold mb-4 text-slate-800 border-b pb-2">{section.title}</h2>
            {section.type === 'table' && section.tableData ? (
              <div className="overflow-x-auto border border-slate-300">
                <table className="min-w-full divide-y divide-slate-300">
                  <thead className="bg-slate-100">
                    <tr>
                      {section.tableData[0]?.map((header, i) => (
                        <th key={i} className="px-4 py-2 text-left text-xs font-bold text-slate-700 border-r border-slate-300">{header}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-slate-200">
                    {section.tableData.slice(1).map((row, i) => (
                      <tr key={i} className="hover:bg-slate-50">
                        {row.map((cell, j) => (
                          <td key={j} className="px-4 py-2 text-sm text-slate-600 border-r border-slate-200">{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="prose prose-sm max-w-none text-slate-600">
                <SafeMarkdown>{section.content}</SafeMarkdown>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );

  const renderInfographic = () => (
    <div className="max-w-4xl mx-auto ge-card p-12 min-h-[1000px]">
      <div className="text-center mb-16">
        <h1 className="text-5xl font-semibold mb-6 text-(--ge-ink) [letter-spacing:var(--ge-display-tracking)]">
          {report.title}
        </h1>
        <div className="text-xl text-(--ge-ink-2) max-w-2xl mx-auto font-light prose prose-invert">
          <SafeMarkdown>{report.summary}</SafeMarkdown>
        </div>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 mb-16">
        {report.sections.filter(s => s.type === 'key_metric').map((section, idx) => (
          <div key={idx} className="ge-card p-8 text-center">
            <div className="text-5xl font-semibold text-(--ge-ink) mb-2">{section.metricValue || 'N/A'}</div>
            <div className="text-lg font-medium text-(--ge-ink)">{section.metricLabel || section.title}</div>
            <div className="mt-4 text-sm text-(--ge-ink-2) prose prose-invert">
              <SafeMarkdown>{section.content}</SafeMarkdown>
            </div>
          </div>
        ))}
      </div>
      
      {report.charts && report.charts.length > 0 && (
        <div className="space-y-12 mb-16">
          {report.charts.map((chart, idx) => (
            <div key={idx} className="ge-card p-8">
              <h3 className="text-2xl font-semibold mb-6 text-center text-(--ge-ink) [letter-spacing:var(--ge-display-tracking)]">{chart.title}</h3>
              {renderChart(chart)}
            </div>
          ))}
        </div>
      )}
      
      <div className="space-y-8">
        {report.sections.filter(s => s.type !== 'key_metric').map((section, idx) => (
          <div key={idx} className="ge-card rounded-2xl p-8">
            <h2 className="text-2xl font-semibold mb-4 text-(--ge-ink) [letter-spacing:var(--ge-display-tracking)]">{section.title}</h2>
            <div className="prose prose-invert max-w-none text-(--ge-ink-2)">
              <SafeMarkdown>{section.content}</SafeMarkdown>
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="w-full" id="analytics-report-content">
      {config.template === 'document' && renderDocument()}
      {config.template === 'presentation' && renderPresentation()}
      {config.template === 'spreadsheet' && renderSpreadsheet()}
      {config.template === 'infographic' && renderInfographic()}
    </div>
  );
}
