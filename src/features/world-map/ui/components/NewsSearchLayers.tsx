import { useState, type FormEvent } from 'react';
import { Pencil, Pin, RefreshCw, Trash2 } from 'lucide-react';
import type { NewsMapLayer } from '../../../../store/useNewsMapLayerStore';

export type NewsSearchLayersProps = {
  layers: NewsMapLayer[]; points: number; shown: boolean; status?: string | null; refreshing?: boolean; canPinCard: boolean;
  onShown: () => void; onRefresh: () => void; onToggle: (id: string) => void; onDelete: (id: string) => void; onPinCard: () => void;
  onSearch?: (input: { query: string; locationName: string; name: string; layerId?: string }) => Promise<unknown>;
};

/** Saved news searches: each one keeps its stories on the map as a layer. Same rows and switches as the other layers. */
export function NewsSearchLayers({ layers, points, shown, status, refreshing = false, canPinCard, onShown, onRefresh, onToggle, onDelete, onPinCard, onSearch }: NewsSearchLayersProps) {
  const [query, setQuery] = useState(''), [place, setPlace] = useState(''), [name, setName] = useState('');
  const [editing, setEditing] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const clear = () => { setEditing(null); setQuery(''); setPlace(''); setName(''); };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim() || !onSearch || busy) return;
    setBusy(true);
    try { await onSearch({ query, locationName: place, name, layerId: editing || undefined }); clear(); } finally { setBusy(false); }
  };
  const edit = (layer: NewsMapLayer) => { setEditing(layer.id); setQuery(layer.query); setPlace(layer.locationName); setName(layer.name); };
  return <div className="map-news-searches">
    <div className="map-layer-entry" data-active={shown}>
      <button type="button" role="switch" aria-checked={shown} aria-label="Show saved searches on the map" className="map-layer-toggle" onClick={onShown}>
        <Pin className="map-layer-type-icon" size={15} aria-hidden="true"/><span className="map-layer-copy"><strong>Show saved searches on the map</strong></span>
        <span className="map-layer-count" title="Stories placed on the map">{points.toLocaleString()}</span><span className="map-layer-switch" aria-hidden="true"/>
      </button>
    </div>
    {layers.map(layer => <div key={layer.id} className="map-layer-entry" data-active={layer.enabled}>
      <button type="button" role="switch" aria-checked={layer.enabled} aria-label={layer.name} className="map-layer-toggle" onClick={() => onToggle(layer.id)}>
        <i className="map-your-layer-color" style={{ background: layer.color }} aria-hidden="true"/>
        <span className="map-layer-copy"><strong>{layer.name}</strong><span>{[layer.name === layer.query ? '' : layer.query, layer.locationName].filter(Boolean).join(' · ')}</span></span>
        <span className="map-layer-count" title="Stories in this search">{layer.articles.length.toLocaleString()}</span><span className="map-layer-switch" aria-hidden="true"/>
      </button>
      <div className="map-news-search-actions">
        <button type="button" className="ge-btn ge-btn-small" onClick={() => edit(layer)} aria-label={`Edit ${layer.name}`}><Pencil size={13} aria-hidden="true"/>Edit</button>
        <button type="button" className="ge-btn ge-btn-small" onClick={() => { if (editing === layer.id) clear(); onDelete(layer.id); }} aria-label={`Delete ${layer.name}`}><Trash2 size={13} aria-hidden="true"/>Delete</button>
      </div>
    </div>)}
    <form onSubmit={submit} aria-label={editing ? 'Edit saved search' : 'New saved search'}>
      <label>Search the news for<input className="ge-field" value={query} onChange={event => setQuery(event.target.value)} placeholder="Port closure"/></label>
      <div className="map-news-search-pair">
        <label>Place (optional)<input className="ge-field" value={place} onChange={event => setPlace(event.target.value)} placeholder="Rotterdam"/></label>
        <label>Name (optional)<input className="ge-field" value={name} onChange={event => setName(event.target.value)} placeholder="Ports"/></label>
      </div>
      <div className="map-news-search-actions">
        <button type="submit" className="ge-btn ge-btn-small ge-btn-primary" disabled={!query.trim() || busy}>{busy ? 'Searching…' : editing ? 'Save changes' : 'Add to the map'}</button>
        {editing && <button type="button" className="ge-btn ge-btn-small" onClick={clear}>Cancel</button>}
        {canPinCard && <button type="button" className="ge-btn ge-btn-small" onClick={onPinCard}>Pin the open card</button>}
        <button type="button" className="ge-btn ge-btn-small" onClick={onRefresh} disabled={refreshing}><RefreshCw size={13} aria-hidden="true" className={refreshing ? 'animate-spin' : undefined}/>Refresh news</button>
      </div>
      {status && <p role="status">{status}</p>}
    </form>
  </div>;
}
