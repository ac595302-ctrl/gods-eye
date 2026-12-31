import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, RotateCcw, X, Zap } from 'lucide-react';
import ModelCatalog from '../../../../components/ai/ModelCatalog';
import { shownEffort } from '../../runtime/researchSelection';
import type { ResearchEngineId, ResearchEngineStatus, ResearchModel } from '../../../../shared/externalResearch';

export default function ModelReasoningPicker({ engines, engine, engineIds = engines.map(item => item.id), engineId = engine?.id || 'codex', model, effort, disabled, loading = false, error = '', onRetry, onEngine, onModel, onEffort, onManage, onClose, startOnModels = false }: {
  engines: ResearchEngineStatus[]; engine: ResearchEngineStatus | null; model: ResearchModel | null; effort?: string; disabled: boolean;
  engineIds?: ResearchEngineId[]; engineId?: ResearchEngineId; loading?: boolean; error?: string; onRetry?(): void;
  onEngine(id: ResearchEngineId): void; onModel(id: string): void; onEffort(effort: string): void; onManage(): void; onClose(): void; startOnModels?: boolean;
}) {
  const [showModels, setShowModels] = useState(startOnModels || !model);
  const modelButton = useRef<HTMLButtonElement>(null);
  const awaitingInitialModel = useRef(!model);
  useEffect(() => { if (awaitingInitialModel.current && model) { awaitingInitialModel.current = false; setShowModels(false); } }, [model]);
  useEffect(() => { if (!showModels) modelButton.current?.focus(); }, [showModels]);
  const ready = engine?.authenticated && !engine.disabled;
  const levels = model?.efforts || [];
  const { level, at: index } = shownEffort(model, effort), unknown = index < 0 && Boolean(level);

  return <div className="research-model-control" data-stage={showModels ? 'models' : 'reasoning'}>
    {showModels ? <>
      <header className="research-quick-header"><button type="button" onClick={() => setShowModels(false)} aria-label="Back to reasoning"><ArrowLeft size={16} /></button><strong>Choose a model</strong><button type="button" onClick={onClose} aria-label="Close picker"><X size={15} /></button></header>
      <div className="research-quick-content">
        {engineIds.length>1&&<div className="research-quick-engine-tabs" role="group" aria-label="Research engine">{engineIds.map(id => <button type="button" key={id} className={id === engineId ? 'is-selected' : ''} disabled={disabled} onClick={() => { onEngine(id); }}>{id === 'codex' ? 'Codex' : 'OpenCode'}{id === engineId && <Check size={13} />}</button>)}</div>}
        <ModelCatalog key={engineId} models={engine?.models||[]} value={model?.id} disabled={disabled} loading={loading} available={Boolean(ready)} onSelect={id=>{onModel(id);setShowModels(false);}}/>
        {!ready && !error && <p className="research-quick-empty" role="status">{loading ? `Loading ${engineId === 'codex' ? 'Codex' : 'OpenCode'} models…` : `Connect ${engineId === 'opencode' ? 'OpenCode' : 'Codex'} to see its available models.`}</p>}
        {error && <p className="research-error-inline" role="alert">{error}</p>}
        {error && onRetry && <button type="button" className="research-quick-link" disabled={loading || disabled} onClick={onRetry}>{loading ? 'Retrying discovery…' : 'Retry discovery'}<RotateCcw size={14} /></button>}

        {(!loading || ready) && (!error || ready) && <button type="button" className="research-quick-link" onClick={onManage}>{ready ? 'Signed in · Manage connection' : 'Connect engine'}<ChevronRight size={14} /></button>}
      </div>
    </> : <>
      <div className="research-reasoning-heading"><Zap size={17} aria-hidden="true"/><output className="research-reasoning-value" aria-live="polite">{level || 'Default'}</output><div className="research-reasoning-tools"><button type="button" aria-label="Use model default reasoning" title="Use model default" disabled={disabled} onClick={() => onEffort(model?.defaultEffort || levels[0] || '')}><RotateCcw size={16} /></button><button type="button" onClick={onClose} aria-label="Close picker"><X size={14} /></button></div></div>
      <button type="button" ref={modelButton} className="research-reasoning-model" aria-label="Choose model" disabled={disabled} onClick={() => setShowModels(true)}><span>{model?.name || 'Choose model'}</span><ChevronRight size={14} /></button>
      <fieldset className="research-reasoning-choices" aria-label="Reasoning level">
        <legend className="sr-only">Reasoning effort</legend>
        {levels.length > 1 ? <>
          <div className="research-effort-rail" data-unset={unknown || undefined} style={{'--effort-progress': Math.max(0, index) / (levels.length - 1)} as React.CSSProperties}>
            <div className="research-effort-stops" aria-hidden="true">{levels.map(level=><i key={level}/>)}</div>
            <input className="research-effort-slider" type="range" aria-label="Reasoning effort" aria-valuetext={unknown ? `${level}, not offered by this model` : level} min={0} max={levels.length - 1} step={1} value={Math.max(0, index)} disabled={disabled} onChange={event => onEffort(levels[Number(event.target.value)])} onClick={unknown ? event => onEffort(levels[Number(event.currentTarget.value)]) : undefined}/>
          </div>
          {unknown && <p className="research-effort-note">This model has no level “{level}”. Choose one.</p>}
        </> : <span>{levels[0] || 'Default reasoning'}</span>}
      </fieldset>
      {error && <><p className="research-error-inline" role="alert">{error}</p>{onRetry && <button type="button" className="research-quick-link" disabled={loading || disabled} onClick={onRetry}>{loading ? 'Retrying discovery…' : 'Retry discovery'}<RotateCcw size={14} /></button>}</>}
      {!ready && !loading && !error && <button type="button" className="research-quick-link" onClick={onManage}>Connect engine<ChevronRight size={14} /></button>}
    </>}
  </div>;
}
