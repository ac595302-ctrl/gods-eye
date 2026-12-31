import { noJson } from '../../../../shared/noJson';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ResearchEngineId, ResearchEngineStatus } from '../../../../shared/externalResearch';
import { useAppStore } from '../../../../store/useAppStore';
import { isResearchEngineValidated } from '../../../../shared/researchDiscovery';

/** The model that one small writing action uses, with the props of the shared CatalogModelControl. The list is read from
 * this app's own server when the control is first shown; nothing runs. The choice is kept on this computer. */
/** The models are the same for every place, so the places share one list and one read of it. A list that is there shows at
 * once, and it is read again behind it, so an account that was just connected is there too (23 Dec 2026: each place waited 1.7 to 2.5 s). */
const FRESH_MS = 3_000;
let known: { engines: ResearchEngineStatus[]; at: number } | null = null, reading: Promise<ResearchEngineStatus[]> | null = null;
const places = new Set<(engines: ResearchEngineStatus[]) => void>();
const readModels = () => reading ??= (async () => {
  const response = await fetch('/api/connectors/research/engines', { credentials: 'same-origin' }), body = await response.json().catch(noJson);
  if (!response.ok || !Array.isArray(body.engines)) throw Error(body.error || 'The models did not load.');
  known = { engines: body.engines, at: Date.now() }; for (const show of places) show(body.engines);
  return body.engines as ResearchEngineStatus[];
})().finally(() => { reading = null; });
type Kept = { engine?: ResearchEngineId; model?: string; effort?: string };
export function useModelChoice(key: string, active: boolean) {
  const [engines, setEngines] = useState<ResearchEngineStatus[]>(() => known?.engines || []), [loading, setLoading] = useState(false), [error, setError] = useState(''), loaded = useRef(false);
  const [kept, setKept] = useState<Kept>(() => { try { const value = JSON.parse(localStorage.getItem(key) || '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; } });
  const refresh = useCallback(async () => {
    setLoading(!known); setError('');
    try { setEngines(await readModels()); loaded.current = true; }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'The models did not load.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    if (!active) return;
    places.add(setEngines); if (known) { setEngines(known.engines); loaded.current = true; }
    if (!known || !loaded.current || Date.now() - known.at > FRESH_MS) void refresh();
    return () => { places.delete(setEngines); };
  }, [active, refresh]);
  const save = (next: Kept) => { setKept(next); try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* this session only */ } };
  const ready = useMemo(() => engines.filter((item) => isResearchEngineValidated(item) && item.models.length), [engines]);
  const engine = engines.find((item) => item.id === kept.engine) || ready[0] || engines[0] || null;
  const model = engine?.models.find((item) => item.id === kept.model) || engine?.models[0] || null;
  const effort = model ? (kept.effort && model.efforts.includes(kept.effort) ? kept.effort : model.defaultEffort || model.efforts[0] || '') : '';
  const usable = Boolean(engine && model && (effort || !model.efforts.length) && isResearchEngineValidated(engine));
  return {
    ready: usable, choice: usable ? { engine: engine!.id, model: model!.id, effort } : null,
    control: { place: key, chosen: { model: kept.model, effort: kept.effort }, engines, engineIds: engines.length ? engines.map((item) => item.id) : ['codex'] as ResearchEngineId[], engineId: engine?.id || 'codex' as ResearchEngineId, engine, model, effort, loading, error,
      onEngine: (id: ResearchEngineId) => save({ engine: id }), onModel: (id: string) => save({ engine: engine?.id, model: id, ...(engine?.models.find((item) => item.id === id)?.efforts.includes(effort) ? { effort } : {}) }), onEffort: (value: string) => save({ engine: engine?.id, model: model?.id, effort: value }), onRefresh: () => void refresh(),
      onManage: () => { useAppStore.getState().openWindow('flash-wire', 'EXTERNAL APPS', { tab: engine?.id || 'codex' }); } },
  };
}
