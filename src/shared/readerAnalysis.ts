export type ReaderAnalysisPreferences = { provider: 'codex' | 'gemini' | 'openrouter'; model: string; effort: string; apiModel?: string };
export const DEFAULT_READER_ANALYSIS: ReaderAnalysisPreferences = { provider: 'codex', model: 'gpt-6-luna', effort: 'medium' };
export function readerAnalysisPreferences(value?: Partial<ReaderAnalysisPreferences> | null): ReaderAnalysisPreferences {
  return { provider: value?.provider === 'gemini' || value?.provider === 'openrouter' ? value.provider : 'codex', model: typeof value?.model === 'string' ? value.model.slice(0,200) : DEFAULT_READER_ANALYSIS.model, effort: typeof value?.effort === 'string' ? value.effort.slice(0,30) : DEFAULT_READER_ANALYSIS.effort, ...(typeof value?.apiModel === 'string' ? {apiModel:value.apiModel.slice(0,200)} : {}) };
}

export function readerAnalysisRoute(selection: ReaderAnalysisPreferences, settings: {geminiModel?:string;openrouterModel?:string}) {
  if (selection.provider === 'codex') return `codex:${selection.model}`;
  if (selection.provider === 'gemini') return `gemini:${settings.geminiModel || 'gemini-3.5-flash'}`;
  return `openrouter:${selection.apiModel || settings.openrouterModel || 'deepseek/deepseek-v4-flash'}`;
}
