import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, Database, Link2, RefreshCw, Settings2 } from 'lucide-react';
import { useAppStore } from '../../../../store/useAppStore';
import { memoryAdapterFeature, type MemoryAdapterConfig, type MemoryAdapterFeature } from '../../../../shared/memoryAdapterContracts';
import { memoryRecordLabel } from '../../../../shared/memoryRecordLabel';
import { memoryOriginLabel } from '../../../../shared/memoryOriginLabel';
import { sharedReason } from '../../../../shared/sharedSubjects';
import type { MemoryAdapterStatus, RelatedArticle, RelatedMemoryHit } from '../../../../platform/memory/adapter/memoryAdapterClient';
import { useMemoryAdapterStatus, useRelatedMemory } from './useMemoryAdapter';
import { useCloseOnOutside } from '../../../../shared/ui/closeOnOutside';
import './memoryAdapter.css';

const count = (value: number | undefined) => (value || 0).toLocaleString();

function sourceWithMost(status: MemoryAdapterStatus | null, feature: MemoryAdapterFeature) {
  const sources = status?.sources || {};
  const [top] = [...feature.sources].sort((left, right) => (sources[right] || 0) - (sources[left] || 0));
  // A source with no records would open an empty Library under a filter its From list cannot show.
  return sources[top] ? top : undefined;
}

/** A labelled on/off switch in the sidebar's material. */
function Switch({ checked, disabled, label, onChange }: { checked: boolean; disabled?: boolean; label: string; onChange: (value: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className="memory-switch" onClick={() => onChange(!checked)}>
      <span aria-hidden="true" />
    </button>
  );
}

function withSetting(config: MemoryAdapterConfig, featureId: string, key: 'contribute' | 'receive' | 'research', value: boolean): MemoryAdapterConfig {
  return { ...config, features: { ...config.features, [featureId]: { ...config.features[featureId], [key]: value } } };
}

function withPart(config: MemoryAdapterConfig, featureId: string, part: string, saving: boolean): MemoryAdapterConfig {
  const current = config.features[featureId];
  const paused = new Set(current?.pausedSources || []);
  if (saving) paused.delete(part); else paused.add(part);
  return { ...config, features: { ...config.features, [featureId]: { ...current, pausedSources: [...paused] } } };
}

/** What one feature saves to and reads from Memory, with both directions switchable. */
export function MemoryFeaturePanel({ featureId, onClose }: { featureId: string; onClose?: () => void }) {
  const feature = memoryAdapterFeature(featureId);
  const { status, error, save } = useMemoryAdapterStatus();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const [partsOpen, setPartsOpen] = useState(false);
  const openWindow = useAppStore((state) => state.openWindow);
  if (!feature) return null;
  const setting = status?.config.features[feature.id];
  const change = async (key: 'contribute' | 'receive' | 'research', value: boolean) => {
    if (!status) return;
    setSaving(true); setProblem('');
    try { await save(withSetting(status.config, feature.id, key, value)); }
    catch (failure) { setProblem(failure instanceof Error ? failure.message : 'The setting was not saved.'); }
    finally { setSaving(false); }
  };
  // Each declared part of the feature can stop saving on its own (F-175). The server applies the same rule on ingest.
  const changePart = async (part: string, value: boolean) => {
    if (!status) return;
    setSaving(true); setProblem('');
    try { await save(withPart(status.config, feature.id, part, value)); }
    catch (failure) { setProblem(failure instanceof Error ? failure.message : 'The setting was not saved.'); }
    finally { setSaving(false); }
  };
  const paused = setting?.pausedSources || [];
  const records = status?.counts[feature.id];
  return (
    <div className="memory-feature-panel">
      <header>
        <Database size={15} aria-hidden="true" />
        <div><strong>Memory</strong><small>{feature.label}</small></div>
      </header>
      {/* Each feature counts only the records it saved, so the numbers differ between features; say so here, where the
          number is shown (equity-thesis tester, 7 Dec 2026: "Nothing explains what each number counts"). */}
      <p className="memory-feature-count">{status ? <><b>{count(records)}</b> {records === 1 ? 'record' : 'records'} in Memory came from {feature.label}. Each feature counts only its own records; Unified Files shows them all.</> : error || 'Reading Memory…'}</p>
      <div className="memory-feature-row">
        <div><strong>Save to Memory</strong><small>{feature.contributes}</small></div>
        <Switch label={`Save ${feature.label} work to Memory`} checked={setting?.contribute !== false} disabled={!status || saving} onChange={(value) => void change('contribute', value)} />
      </div>
      <div className="memory-feature-row">
        <div><strong>Read from Memory</strong><small>{feature.receives}</small></div>
        {/* A locked switch looked live but did not respond, so say it in words. */}
        {feature.alwaysReads ? <span className="memory-always">Always on</span> : <Switch label={`Let ${feature.label} read from Memory`} checked={setting?.receive !== false} disabled={!status || saving} onChange={(value) => void change('receive', value)} />}
      </div>
      {feature.localByDefault && <div className="memory-feature-row">
        <div><strong>Research models may read it</strong><small>{setting?.research ? 'Intel Search, Predictions and reports can use what you save from now on' : 'Only models on this computer read what you save'}</small></div>
        <Switch label={`Let research models read what ${feature.label} saves`} checked={setting?.research === true} disabled={!status || saving} onChange={(value) => void change('research', value)} />
      </div>}
      {feature.sources.length > 1 && <div className="memory-feature-parts">
        <button type="button" aria-expanded={partsOpen} onClick={() => setPartsOpen((value) => !value)}>
          {partsOpen ? 'Hide parts' : 'Choose parts'}<small>{paused.length ? `${paused.length} of ${feature.sources.length} not saving` : `All ${feature.sources.length} parts save`}</small>
        </button>
        {partsOpen && <ul>{feature.sources.map((part) => <li key={part}>
          <div><strong>{memoryOriginLabel(part)}</strong><small>{count(status?.sources[part])} in Memory</small></div>
          <Switch label={`Save ${memoryOriginLabel(part)} to Memory`} checked={setting?.contribute !== false && !paused.includes(part)} disabled={!status || saving || setting?.contribute === false} onChange={(value) => void changePart(part, value)} />
        </li>)}</ul>}
      </div>}
      {setting?.contribute === false && <p className="memory-feature-note">New work stays only in {feature.label} until saving is on again. Nothing already in Memory is removed.</p>}
      {setting?.contribute !== false && paused.length > 0 && <p className="memory-feature-note">New work from {paused.map(memoryOriginLabel).join(', ')} stays only in {feature.label}. Nothing already in Memory is removed.</p>}
      {problem && <p className="memory-feature-problem" role="alert">{problem}</p>}
      <footer>
        {/* Unified Files is the Library, so it offers no way to itself. */}
        {feature.id !== 'files' && <button type="button" onClick={() => { const origin = sourceWithMost(status, feature); openWindow('files', 'Unified Files', origin ? { origin } : null); onClose?.(); }}>Open in Library <ArrowUpRight size={13} aria-hidden="true" /></button>}
        <button type="button" onClick={() => { openWindow('settings', 'Settings', { initialTab: 'memory' }, { width: 860, height: 640 }); onClose?.(); }}><Settings2 size={13} aria-hidden="true" /> All features</button>
      </footer>
    </div>
  );
}

/** The compact Memory control every feature shows in its header. */
export function MemoryControl({ featureId, align = 'end' }: { featureId: string; align?: 'start' | 'end' }) {
  const feature = memoryAdapterFeature(featureId);
  const { status } = useMemoryAdapterStatus();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); root.current?.querySelector<HTMLButtonElement>('.memory-control-button')?.focus(); } };
    const doc = root.current?.ownerDocument ?? document;
    doc.addEventListener('pointerdown', outside);
    doc.addEventListener('keydown', escape);
    return () => { doc.removeEventListener('pointerdown', outside); doc.removeEventListener('keydown', escape); };
  }, [open]);
  if (!feature) return null;
  const setting = status?.config.features[feature.id];
  const off = setting && setting.contribute === false && (feature.alwaysReads || setting.receive === false);
  const partsOff = Boolean(setting && setting.contribute !== false && setting.pausedSources?.length);
  const partial = setting && !off && (setting.contribute === false || (!feature.alwaysReads && setting.receive === false) || partsOff);
  const records = status?.counts[feature.id] || 0;
  // The header pill shows a state only. A bare per-feature count read as a total and disagreed from screen to screen
  // (equity-thesis tester, 7 Dec 2026); the panel states what the number counts.
  const label = off ? 'Off' : partial ? (setting!.contribute === false ? 'Saving off' : !feature.alwaysReads && setting!.receive === false ? 'Reading off' : 'Some parts off') : '';
  return (
    <div className="memory-control" ref={root} data-align={align}>
      <button type="button" className="memory-control-button" aria-expanded={open} aria-controls={panelId} data-state={off ? 'off' : partial ? 'partial' : 'on'}
        title={`${feature.label} and Unified Memory${records ? `: ${count(records)} ${records === 1 ? 'record' : 'records'} came from ${feature.label}` : ''}`} onClick={() => setOpen((value) => !value)}>
        <Database size={13} aria-hidden="true" />
        <span>Memory</span>
        {status && label && <b>{label}</b>}
      </button>
      {open && <div id={panelId} className="memory-control-popover" role="dialog" aria-label={`${feature.label} Memory settings`}><MemoryFeaturePanel featureId={feature.id} onClose={() => setOpen(false)} /></div>}
    </div>
  );
}

/** Canonical records related to what a feature shows. Exact-ID navigation opens the one record view. */
export function RelatedMemory({ featureId, query, recordId, article, kinds, title = 'Related in Memory', limit = 6, ownTitle, subject, keep, shown = limit, onOpen, explain = false }: {
  featureId: string; /** What is being written (a note's ID): its records stay in view while its words change. */ subject?: string; query?: string; recordId?: string; ownTitle?: string; kinds?: string[]; title?: string; limit?: number; onOpen?: (objectId: string) => void;
  /** A host's own test for what belongs beside its work; ask for a higher `limit` and show at most `shown`. */
  keep?: (record: RelatedMemoryHit['object']) => boolean; shown?: number;
  /** An article: only records about the same people, places, organizations, events or topics, each with that reason. */
  article?: RelatedArticle;
  /** The person opened this list, so it says that it looks and that nothing was found. Elsewhere nothing related is no block. */
  explain?: boolean;
}) {
  const { result, retry } = useRelatedMemory(featureId, { query, recordId, article, kinds, limit, ownTitle, subject });
  const openWindow = useAppStore((state) => state.openWindow);
  if (result.state === 'idle') return null;
  const hits = result.state === 'ready' ? result.hits.filter((hit) => !keep || keep(hit.object)).slice(0, shown) : [];
  if (!explain && (result.state === 'loading' || (result.state === 'ready' && !hits.length))) return null;
  const open = (objectId: string) => (onOpen ? onOpen(objectId) : openWindow('files', 'Unified Files', { objectId }));
  return (
    <section className="related-memory" aria-label={title} aria-busy={result.state === 'loading'}>
      <header><h3>{title}</h3>
        {result.state === 'ready' && explain && (result.meaning === 'off' || result.meaning === 'empty') && <small title={result.meaning === 'empty' ? 'No current meaning matches. Showing matches by word.' : 'Turn on meaning search in Unified Files to find records by meaning as well as words.'}>Words only</small>}
      </header>
      {result.state === 'loading' && <p className="related-memory-quiet">Looking in Memory…</p>}
      {result.state === 'off' && <p className="related-memory-quiet">{result.reason}</p>}
      {result.state === 'failed' && <p className="related-memory-quiet">{result.reason} <button type="button" onClick={retry}><RefreshCw size={12} aria-hidden="true" /> Retry</button></p>}
      {result.state === 'ready' && (hits.length ? (
        <ul>
          {hits.map((hit) => (
            <li key={hit.object.id}>
              <button type="button" onClick={() => open(hit.object.id)}>
                <span className="related-memory-label">{hit.object.displayLabel}</span>
                <small>{hit.shared?.length ? sharedReason(hit.shared) : `${memoryRecordLabel(hit.object)}${hit.lanes.includes('meaning') && !hit.lanes.includes('keyword') ? ' · similar meaning' : ''}`}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="related-memory-quiet">Nothing related in Memory yet.</p>)}
    </section>
  );
}

/** Related records behind a disclosure, for hosts whose main area must keep its space. Nothing is read until opened. */
export function RelatedMemoryDisclosure({ featureId, query, recordId, title = 'Related in Memory' }: { featureId: string; query?: string; recordId?: string; title?: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useCloseOnOutside(root, open, () => setOpen(false));
  return (
    <div ref={root} className="related-memory-disclosure">
      <button type="button" title={title} aria-label={title} aria-expanded={open} onClick={() => setOpen((value) => !value)}><Link2 size={13} aria-hidden="true" /><span className="memory-button-label">{title}</span></button>
      {open && <RelatedMemory featureId={featureId} query={query} recordId={recordId} title={title} explain />}
    </div>
  );
}

/** Settings › Memory: every feature, both directions, live record counts. */
export function MemoryAdapterSettings() {
  const { status, error, save, refresh } = useMemoryAdapterStatus();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');
  if (!status) return <p className="memory-settings-quiet">{error || 'Reading Memory…'} {error && <button type="button" onClick={() => void refresh()}>Retry</button>}</p>;
  const change = async (featureId: string, key: 'contribute' | 'receive' | 'research', value: boolean) => {
    setBusy(featureId + key); setProblem('');
    try { await save(withSetting(status.config, featureId, key, value)); }
    catch (failure) { setProblem(failure instanceof Error ? failure.message : 'The setting was not saved.'); }
    finally { setBusy(''); }
  };
  const total = Object.values(status.counts).reduce((sum, value) => sum + value, 0);
  const unmapped = Object.entries(status.unmappedSources);
  return (
    <div className="memory-settings">
      <p className="memory-settings-intro">Memory holds <b>{count(total)}</b> records. Switch off what a feature saves to it or reads from it; records that are already there stay.</p>
      <table>
        <thead><tr><th scope="col">Feature</th><th scope="col">Records</th><th scope="col">Saves</th><th scope="col">Reads</th><th scope="col" title="Research models may read what the feature saves from now on">Models</th></tr></thead>
        <tbody>
          {status.features.map((feature) => {
            const setting = status.config.features[feature.id];
            return (
              <tr key={feature.id}>
                <th scope="row"><strong>{feature.label}</strong><small>Saves: {feature.contributes}. Reads: {feature.receives}.</small></th>
                <td>{count(status.counts[feature.id])}</td>
                <td><Switch label={`Save ${feature.label} work to Memory`} checked={setting?.contribute !== false} disabled={busy === feature.id + 'contribute'} onChange={(value) => void change(feature.id, 'contribute', value)} /></td>
                <td>{feature.alwaysReads ? <span className="memory-always">Always on</span> : <Switch label={`Let ${feature.label} read from Memory`} checked={setting?.receive !== false} disabled={busy === feature.id + 'receive'} onChange={(value) => void change(feature.id, 'receive', value)} />}</td>
                <td>{feature.localByDefault ? <Switch label={`Let research models read what ${feature.label} saves`} checked={setting?.research === true} disabled={busy === feature.id + 'research'} onChange={(value) => void change(feature.id, 'research', value)} /> : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {unmapped.length > 0 && <p className="memory-settings-quiet">Also in Memory from earlier versions: {unmapped.map(([source, value]) => `${source} (${count(value)})`).join(', ')}. These stay readable in the Library.</p>}
      {problem && <p className="memory-feature-problem" role="alert">{problem}</p>}
    </div>
  );
}
