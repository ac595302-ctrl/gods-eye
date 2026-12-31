import { ArrowUpRight } from 'lucide-react';
import {LAYER_EDIT_TITLE} from '../../../../shared/mapLayerEditBasics';
import {editableLayerFor,layerEditMode,openLayerInNeuralMap,setLayerEditMode,useMapLayerEdits} from '../mapLayerEditsStore';

/** A world dataset layer that is on: open its points in view in Neural Map to edit them, and once edits exist, choose
 * whether the map shows the layer as published, as edited, or both (compare). */
export default function LayerEditControls({ switchId }: { switchId: string }) {
  const layer = editableLayerFor(switchId), edits = useMapLayerEdits();
  if (!layer) return null;
  const count = edits.sets[layer]?.edits.length || 0, mode = layerEditMode(edits, layer);
  return <div className="map-layer-edit">
    {count > 0 && <div className="map-layer-edit-modes" role="radiogroup" aria-label={`How ${LAYER_EDIT_TITLE[layer].toLowerCase()} show`}>
      {(['original', 'edited', 'compare'] as const).map(option => <button key={option} type="button" role="radio" aria-checked={mode === option} onClick={() => setLayerEditMode(layer, option)}>
        {option === 'original' ? 'Published' : option === 'edited' ? 'Edited' : 'Compare'}</button>)}
    </div>}
    <button type="button" className="map-layer-edit-open" onClick={() => openLayerInNeuralMap(layer)}>{count ? `${count} ${count === 1 ? 'edit' : 'edits'} · Edit in Neural Map` : 'Edit in Neural Map'}<ArrowUpRight size={11}/></button>
  </div>;
}
