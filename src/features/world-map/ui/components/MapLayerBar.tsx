import { CircleAlert, Layers } from 'lucide-react';

/** The map's layer controls in its top bar (owner, 18 Dec 2026: one bar, minimal menus): Data layers with how many are on,
 * then what needs the operator's hand (layers on that need attention), shown only when there is any. Your data and the
 * evidence behind the map open from Data layers itself. */
export default function MapLayerBar({ open, onToggle, layersOn, attentionCount, attentionActive, onAttention }: {
  open: boolean; onToggle(): void; layersOn: number;
  attentionCount: number; attentionActive?: boolean; onAttention(): void;
}) {
  const plural = attentionCount === 1 ? '' : 's';
  return <div className="world-map-layer-bar" role="toolbar" aria-label="Layer tools">
    <button type="button" onClick={onToggle} className="world-bar-button" title={open ? 'Hide data layers' : 'Show data layers'} aria-label={open ? 'Hide data layers' : 'Show data layers'} aria-expanded={open}>
      <Layers aria-hidden="true"/><span>Layers</span><b>{layersOn}</b>
    </button>
    {attentionCount > 0 && <button type="button" onClick={onAttention} className="world-bar-button world-map-attention" data-on={attentionActive || undefined}
      title={`${attentionCount} layer${plural} on need${attentionCount === 1 ? 's' : ''} attention: show only ${attentionCount === 1 ? 'it' : 'them'}`} aria-label={`${attentionCount} layer${plural} need${attentionCount === 1 ? 's' : ''} attention`}>
      <CircleAlert aria-hidden="true"/><b>{attentionCount}</b>
    </button>}
  </div>;
}
