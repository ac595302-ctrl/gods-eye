import { useEffect, useRef, useState } from 'react';
import { announceResearchSelection, onResearchSelection, readResearchSelection, resolveResearchSelection, saveResearchSelection, SURFACE_MODEL_DEFAULTS, type ResearchSelection } from '../../../ask-ai/runtime/researchSelection';
import CatalogModelControl from '../../../ask-ai/ui/research/CatalogModelControl';
import { researchClient, type ResearchEnginesResponse } from '../../../ask-ai/ui/research/researchClient';
import { isResearchEngineValidated } from '../../../../shared/researchDiscovery';
import { useAppStore } from '../../../../store/useAppStore';
import '../../../ask-ai/ui/research/research.css';

/** The desk's research choice. The Ask panel of the desk reads the same one, so a question runs with what is shown here. */
export const DESK_RESEARCH = 'Stock Desk Research:stock';
const ENGINES = ['codex', 'opencode'] as const;
const read = () => { try { return readResearchSelection(localStorage, DESK_RESEARCH); } catch { return null; } };

/** The shared model and reasoning picker, beside the desk's own question field. It reads the catalog; it runs nothing. */
export default function DeskModelControl({ disabled = false }: { disabled?: boolean }) {
  const [selection, setSelection] = useState<ResearchSelection | null>(read), [snapshot, setSnapshot] = useState<ResearchEnginesResponse | null>(() => researchClient.peekEngines?.() || null);
  const [loading, setLoading] = useState(false), [error, setError] = useState(''), [retry, setRetry] = useState(0), changed = useRef(false);
  const openWindow = useAppStore((state) => state.openWindow), engineId = selection?.engine || 'codex';
  const engine = snapshot?.engines.find((item) => item.id === engineId) || null, ready = isResearchEngineValidated(engine);
  const resolved = resolveResearchSelection(engine, selection?.model || '', selection?.effort || '', SURFACE_MODEL_DEFAULTS[DESK_RESEARCH]);
  useEffect(() => onResearchSelection(DESK_RESEARCH, () => { if (!changed.current) setSelection(read()); }), []);
  useEffect(() => {
    const owner = new AbortController();
    setLoading(true); setError('');
    researchClient.getEngines(AbortSignal.any([owner.signal, AbortSignal.timeout(12_000)]), false, engineId).then((next) => { if (!owner.signal.aborted) setSnapshot(next); })
      .catch(() => { if (!owner.signal.aborted) setError('The models are not available now. Try again, or choose one in the Ask panel.'); })
      .finally(() => { if (!owner.signal.aborted) setLoading(false); });
    return () => owner.abort();
  }, [engineId, retry]);
  // A choice is kept when its model is known, so another engine is never saved with no model.
  useEffect(() => {
    if (!changed.current || !ready || !resolved.model) return;
    changed.current = false;
    try { saveResearchSelection(localStorage, DESK_RESEARCH, { version: 1, engine: engineId, model: resolved.model.id, effort: resolved.effort || '' }); announceResearchSelection(DESK_RESEARCH); }
    catch { setError('This choice could not be saved.'); }
  }, [engineId, ready, resolved.model?.id, resolved.effort]);
  const choose = (next: Partial<ResearchSelection>) => { changed.current = true; setSelection({ version: 1, engine: engineId, model: '', effort: '', ...next }); };
  return <CatalogModelControl engines={snapshot?.engines || []} engineIds={[...ENGINES]} engineId={engineId} engine={ready ? engine : null} model={resolved.model} effort={resolved.effort} disabled={disabled} loading={loading}
    error={error || (resolved.unavailable ? 'This saved choice is not available. Choose a current model.' : '')} onRetry={() => setRetry((value) => value + 1)}
    onEngine={(id) => { if (id !== engineId) choose({ engine: id as ResearchSelection['engine'] }); }} onModel={(model) => choose({ model })} onEffort={(effort) => { if (resolved.model) choose({ model: resolved.model.id, effort }); }}
    onManage={() => openWindow('external-apps', 'EXTERNAL APPS')} label="Model and reasoning for the desk" dialogLabel="Model for questions from the desk" place={DESK_RESEARCH} chosen={{ model: selection?.model, effort: selection?.effort }} unavailable={resolved.unavailable} />;
}
