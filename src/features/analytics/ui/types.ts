export type FormatTemplate = 'document' | 'presentation' | 'spreadsheet' | 'infographic';
export type ExplanationStyle = 'brief' | 'detailed' | 'executive' | 'technical';
export type VisualPreference = 'text_heavy' | 'balanced' | 'visual_heavy';
export type TextFormat = 'paragraphs' | 'bullets';
export type ToneStyle = 'professional' | 'casual' | 'academic' | 'persuasive';

export interface AnalyticsConfig {
  template: FormatTemplate;
  style: ExplanationStyle;
  visualPreference: VisualPreference;
  textFormat: TextFormat;
  tone: ToneStyle;
  customInstructions: string;
}

export interface UploadedFile {
  id: string;
  name: string;
  type: string;
  size: number;
  content?: string; // text content
  base64Data?: string; // base64 encoded data
  mimeType?: string;
}

export interface ReportData {
  title: string;
  summary: string;
  sections: ReportSection[];
  charts?: ChartData[];
}

export interface ReportSection {
  title: string;
  content: string; // Markdown or text
  type?: 'text' | 'table' | 'key_metric';
  tableData?: string[][];
  metricValue?: string;
  metricLabel?: string;
}

export interface ChartData {
  title: string;
  type: 'bar' | 'line' | 'pie';
  data: { name: string; value: number }[];
}
