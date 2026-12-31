export interface BackgroundReaderSettings {
  enabled: boolean;
  model: string;
  effort: string;
  dailyCalls: number;
  batchSize?: number;
  dailyArticles?: number;
  windowCalls?: number;
  publishers?: string[];
  topics?: string[];
  keywords?: string;
  maxAgeHours?: number;
  priority?: 'balanced' | 'newest' | 'oldest';
}
export const DEFAULT_BACKGROUND_READER: BackgroundReaderSettings = {
  enabled: false, model: 'gpt-6-luna', effort: 'low', dailyCalls: 50, batchSize:8,dailyArticles:400,windowCalls:50,publishers:[],topics:[],keywords:'',maxAgeHours:168,priority:'balanced',
};
export interface BackgroundReaderStatus {
  settings: BackgroundReaderSettings;
  state: 'paused' | 'idle' | 'running' | 'waiting' | 'budget' | 'blocked';
  note: string;
  coverage?: {discovered:number;windowLimit:number;selectedPublishers:string[]};
  today: { measuredBatches?:number; articles?:number;inputTokens?:number;cachedInputTokens?:number;outputTokens?:number;reasoningOutputTokens?:number; calls: number; inputCharacters: number; outputCharacters: number; elapsedMs: number };
  counts: Record<string, number>;
  recent: Array<{ id: string; title: string; state: string; error?: string; updatedAt: string }>;
}
