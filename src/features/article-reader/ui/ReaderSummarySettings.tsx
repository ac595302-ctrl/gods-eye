import React from 'react';
import ReaderResearchControl from './ReaderResearchControl';
import ApiModelPicker from '../../settings/ui/ApiModelPicker';
import { readerAnalysisPreferences, type ReaderAnalysisPreferences } from '../../../shared/readerAnalysis';
import { useAppStore } from '../../../store/useAppStore';
import BackgroundReaderSettings from './BackgroundReaderSettings';

export default function ReaderSummarySettings({value,onChange}:{value?:ReaderAnalysisPreferences;onChange(value:ReaderAnalysisPreferences):void}) {
  const selection=readerAnalysisPreferences(value);
  const settings=useAppStore(state=>state.settings);
  return <section className="reader-summary-settings" aria-label="Article summary settings">
    <header><h2>Article summaries</h2></header>
    <label>Provider<select className="ge-control" aria-label="Article summary provider" value={selection.provider} onChange={event=>onChange({...selection,provider:event.target.value as ReaderAnalysisPreferences['provider']})}><option value="codex">Codex · signed-in account</option><option value="gemini">Gemini · API key</option><option value="openrouter">OpenRouter · API key</option></select></label>
    {selection.provider==='codex'?<div className="reader-summary-model-setting"><span>Model & reasoning</span><ReaderResearchControl initialSelection={{version:1,engine:'codex',model:selection.model,effort:selection.effort}} onSelection={choice=>{if(choice)onChange({...selection,model:choice.model,effort:choice.effort});}}/></div>:selection.provider==='openrouter'?<div className="reader-summary-model-setting"><span>OpenRouter model</span><ApiModelPicker provider="openrouter" value={selection.apiModel||settings.openrouterModel||''} onChange={apiModel=>onChange({...selection,apiModel})}/></div>:<p>Uses your Gemini model in API providers. Your API key is required.</p>}
    <p>Analyze article uses this choice. An article that was analyzed before keeps its analysis.</p>
    <BackgroundReaderSettings/>
  </section>;
}
