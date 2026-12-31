import React, { useEffect, useRef, useState } from 'react';
import CatalogModelControl from '../../ask-ai/ui/research/CatalogModelControl';
import { researchClient } from '../../ask-ai/ui/research/researchClient';
import { announceResearchSelection, onResearchSelection, readResearchSelection, resolveResearchSelection, saveResearchSelection, surfaceModelDefault, type ResearchSelection } from '../../ask-ai/runtime/researchSelection';
import { isResearchEngineValidated, type ResearchDiscoveryStatus } from '../../../shared/researchDiscovery';
import { useAppStore } from '../../../store/useAppStore';
import '../../ask-ai/ui/research/research.css';

/** Uses the shared discovery cache and picker. Selection travels with the explicit draft handoff. With `remember`, a model
 * that the person picks here stays the choice of this place (26 Dec 2026: the reader went back to another model with each
 * article); until then the place starts on the choice of `selectionWorkspace`. */
export default function ReaderResearchControl({ onSelection, initialSelection, budgetSelection, contextLabel='Article research model', disabled=false, selectionWorkspace='Intel Search', remember }: { selectionWorkspace?: string; remember?: string; onSelection(selection: ResearchSelection | null): void; initialSelection?: ResearchSelection; budgetSelection?:{model:string;efforts:string[]};contextLabel?:string;disabled?:boolean }) {
  const [selection, setSelection] = useState(() => {
    const saved = initialSelection || (remember && readResearchSelection(localStorage, remember)) || readResearchSelection(localStorage, selectionWorkspace);
    return saved?.engine === 'codex' ? saved : null;
  });
  const [engine, setEngine] = useState<ResearchDiscoveryStatus | null>(() => researchClient.peekEngines?.()?.engines.find(item => item.id === 'codex') || null);
  const [loading, setLoading] = useState(false), [error, setError] = useState(''), [retry, setRetry] = useState(0);
  const selectionListener = useRef(onSelection); selectionListener.current=onSelection;
  const openWindow = useAppStore(state => state.openWindow);
  const catalog=engine&&budgetSelection?{...engine,models:engine.models.filter(item=>item.id===budgetSelection.model).map(item=>({...item,efforts:item.efforts.filter(effort=>budgetSelection.efforts.includes(effort))}))}:engine;
  const resolved = resolveResearchSelection(catalog, selection?.model || '', selection?.effort || '', surfaceModelDefault(selectionWorkspace));
  const pick = (next: ResearchSelection) => {
    setSelection(next);
    if (!remember) return;
    try { saveResearchSelection(localStorage, remember, next); announceResearchSelection(remember); } catch { /* No room or private storage: the choice still holds while this is open. */ }
  };
  useEffect(() => remember ? onResearchSelection(remember, () => { const next = readResearchSelection(localStorage, remember); if (next?.engine === 'codex') setSelection(next); }) : undefined, [remember]);
  const ready = isResearchEngineValidated(engine);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    researchClient.getEngines(AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]), false, 'codex').then(snapshot => {
      if (!controller.signal.aborted) setEngine(snapshot.engines.find(item => item.id === 'codex') || null);
    }).catch(() => { if (!controller.signal.aborted) setError('Models are unavailable. Retry or choose in Intel Search.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [retry]);
  useEffect(() => {
    // Preserve an explicit unavailable choice so the destination refuses it rather than substituting.
    const effective = ready && !resolved.unavailable && resolved.model
      ? { version: 1 as const, engine: 'codex' as const, model: resolved.model.id, effort: resolved.effort || '' }
      : selection;
    selectionListener.current(effective);
  }, [selection, ready, resolved.model?.id, resolved.effort]);
  return <CatalogModelControl place={selectionWorkspace} chosen={{ model: selection?.model, effort: selection?.effort }} engines={catalog ? [catalog] : []} engineIds={['codex']} engineId="codex" engine={ready ? catalog : null} model={resolved.model} effort={resolved.effort} disabled={disabled} loading={loading} error={error || (resolved.unavailable ? 'This saved choice is unavailable. Choose a current model.' : '')} onRetry={() => setRetry(value => value + 1)} onEngine={() => {}} onModel={model => pick({ version: 1, engine: 'codex', model, effort: '' })} onEffort={effort => { if (resolved.model) pick({ version: 1, engine: 'codex', model: resolved.model.id, effort }); }} onManage={() => openWindow('external-apps', 'EXTERNAL APPS')} label="Model and reasoning picker" dialogLabel={contextLabel} unavailable={resolved.unavailable}/>;
}
