import React, { Suspense, useState } from 'react';
import { lazy } from '../../../platform/lazyView';
import {
  Eye,
  EyeOff,
  FolderPlus,
  Layers,
  Lock,
  Plus,
  Redo2,
  RotateCcw,
  Trash2,
  Undo2,
  Ungroup,
  Unlock,
  WandSparkles,
} from 'lucide-react';
import {
  canRedoScene,
  canUndoScene,
  constructDeclaredNodeCount,
  type ComposedConstruct,
  type SceneEditorHistory,
} from '../../../shared/neuralSceneComposition';
import type { NodeSceneSpec } from '../../../shared/nodeSceneSpec';
import {SPLAT_ORIENTS,type SplatOrient} from '../../../components/nodeEngine/splat/splatCapture';
import {originalContentUrl} from '../../../platform/workspace/client/originalClient';
import { rubberDuckSpec } from '../../../components/nodeEngine/translators/goldenObjects';
import { suspensionBridgeSpec, turbofanSpec } from '../../../components/nodeEngine/translators/turbofanSpec';

export interface SelectedMapNodeEditTarget {
  objectId: string;
  label: string;
  position: [number, number, number];
  isDataPositioned: boolean;
}

const ConstructGroupsPanel = lazy(() => import('./ConstructGroupsPanel'));
const ConstructParamsPanel = lazy(() => import('./ConstructParamsPanel'));

export default function SceneComposerOutliner({
  history,
  selectedMapNode,
  loadedRecordIds,
  running,
  onSelectConstruct,
  onCaptureOrientation,
  onUndo,
  onRedo,
  onTransformConstruct,
  onAddConstructPreset,
  onNewConstruct,
  onGroupLoadedRecords,
  onUngroupConstruct,
  onRemoveConstruct,
  onRefineConstruct,
  onMoveSelectedNode,
  onResetSelectedNode,
  onEditConstructSpec,
}: {
  history: SceneEditorHistory;
  selectedMapNode: SelectedMapNodeEditTarget | null;
  loadedRecordIds: readonly string[];
  running: boolean;
  onSelectConstruct: (constructId: string | null) => void;
  onCaptureOrientation?: (constructId:string,orient:SplatOrient) => void;
  onUndo: () => void;
  onRedo: () => void;
  onTransformConstruct: (
    constructId: string,
    patch: { offset?: [number, number, number]; scale?: number; visible?: boolean; locked?: boolean; label?: string },
  ) => void;
  onAddConstructPreset: (label: string, spec: NodeSceneSpec) => void;
  /** Start a model build that is added to this scene beside the existing constructs. */
  onNewConstruct?: () => void;
  onGroupLoadedRecords: (label: string, ids: string[]) => void;
  onUngroupConstruct: (constructId: string) => void;
  onRemoveConstruct: (constructId: string) => void;
  onRefineConstruct: (construct: ComposedConstruct) => void;
  onMoveSelectedNode: (position: [number, number, number]) => void;
  onResetSelectedNode: (objectId: string) => void;
  /** Replaces the active construct's scene (grouping and moving groups), through the undo history. */
  onEditConstructSpec?: (constructId: string, spec: NodeSceneSpec) => void;
}) {
  const [open, setOpen] = useState(false);
  const [groupLabel, setGroupLabel] = useState('');
  const scene = history.present;
  const active = scene.constructs.find((c) => c.constructId === scene.activeConstructId) || null;
  const nodeOverride = selectedMapNode ? scene.nodeOverrides[selectedMapNode.objectId] : undefined;
  const currentPos: [number, number, number] = nodeOverride?.position || selectedMapNode?.position || [0, 0, 0];

  const nudgeConstruct = (axis: 0 | 1 | 2, delta: number) => {
    if (!active || active.locked) return;
    const next: [number, number, number] = [...active.offset];
    next[axis] = Number((next[axis] + delta).toFixed(3));
    onTransformConstruct(active.constructId, { offset: next });
  };

  const nudgeNode = (axis: 0 | 1 | 2, delta: number) => {
    if (!selectedMapNode) return;
    const next: [number, number, number] = [...currentPos];
    next[axis] = Number((next[axis] + delta).toFixed(2));
    onMoveSelectedNode(next);
  };

  return (
    <div className="node-scene-outliner" data-testid="scene-composer-outliner">
      <div className="node-scene-bar">
        <div className="node-scene-bar-actions">
          <button
            type="button"
            className="ge-btn ge-btn-small"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <Layers size={13} />
            <span>
              Scene parts
              {scene.constructs.length > 0 ? ` · ${scene.constructs.length} construct${scene.constructs.length === 1 ? '' : 's'}` : ''}
              {Object.keys(scene.nodeOverrides).length > 0 ? ` · ${Object.keys(scene.nodeOverrides).length} moved` : ''}
            </span>
          </button>
          <button
            type="button"
            className="ge-btn ge-btn-small node-scene-icon"
            aria-label="Undo scene edit"
            title="Undo"
            disabled={running || !canUndoScene(history)}
            onClick={onUndo}
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="ge-btn ge-btn-small node-scene-icon"
            aria-label="Redo scene edit"
            title="Redo"
            disabled={running || !canRedoScene(history)}
            onClick={onRedo}
          >
            <Redo2 size={14} />
          </button>
        </div>
        {/* With one construct the target is the scene's own title, already in the Build header. */}
        {active && scene.constructs.length > 1 && (
          <small className="node-scene-target">
            Target <strong>{active.label}</strong>
          </small>
        )}
      </div>

      {open && (
        <section
          aria-label="Scene constructs and node editing"
          style={{
            padding: '10px 12px',
            borderTop: '1px solid var(--ge-hair)',
            background: 'var(--ge-inset)',
            display: 'grid',
            gap: 10,
            maxHeight: 250,
            overflowY: 'auto',
            fontSize: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 12.5, color: 'var(--ge-ink)' }}>Scene constructs (reversible grouping; identities stay distinct)</strong>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {onNewConstruct && <button type="button" className="ge-btn ge-btn-small" disabled={running} onClick={onNewConstruct}>
                <Plus size={12} /> New construct
              </button>}
              <button
                type="button"
                className="ge-btn ge-btn-small"
                disabled={running}
                onClick={() => onAddConstructPreset('Rubber duck', rubberDuckSpec())}
              >
                <Plus size={12} /> Add Duck construct
              </button>
              <button
                type="button"
                className="ge-btn ge-btn-small"
                disabled={running}
                onClick={() => onAddConstructPreset('Turbofan engine', turbofanSpec())}
              >
                <Plus size={12} /> Add Engine construct
              </button>
              <button
                type="button"
                className="ge-btn ge-btn-small"
                disabled={running}
                onClick={() => onAddConstructPreset('Suspension bridge', suspensionBridgeSpec())}
              >
                <Plus size={12} /> Add Bridge construct
              </button>
            </div>
          </div>

          {loadedRecordIds.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <input
                type="text"
                aria-label="Record construct name"
                placeholder={`Group ${Math.min(loadedRecordIds.length, 200)} map records as construct…`}
                value={groupLabel}
                onChange={(e) => setGroupLabel(e.target.value)}
                className="ge-field"
                style={{ flex: '1 1 200px', color: 'var(--ge-ink)', outline: 'none' }}
              />
              <button
                type="button"
                className="ge-btn ge-btn-small"
                disabled={running}
                onClick={() => {
                  onGroupLoadedRecords(
                    groupLabel.trim() || `Record construct (${Math.min(loadedRecordIds.length, 200)})`,
                    loadedRecordIds.slice(0, 200),
                  );
                  setGroupLabel('');
                }}
              >
                <FolderPlus size={12} /> Group map records
              </button>
            </div>
          )}

          {scene.constructs.length > 0 && (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }}>
              {scene.constructs.map((construct) => {
                const isSelected = construct.constructId === scene.activeConstructId;
                return (
                  <li
                    key={construct.constructId}
                    data-testid={`scene-construct-${construct.constructId}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                      padding: '6px 9px',
                      borderRadius: 9,
                      border: isSelected ? '1px solid var(--ge-sel-border)' : '1px solid var(--ge-hair)',
                      background: isSelected ? 'var(--ge-sidebar-selection)' : 'var(--ge-sidebar-control)',
                    }}
                  >
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => onSelectConstruct(construct.constructId)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: isSelected ? 'var(--ge-sel-ink)' : 'var(--ge-ink)',
                        cursor: 'pointer',
                        textAlign: 'left',
                        padding: 0,
                      }}
                    >
                      <strong>{construct.label}</strong>
                      <small style={{ display: 'block', color: 'var(--ge-ink-3)', fontSize: 11 }}>
                        {construct.capture?`${construct.capture.splatCount.toLocaleString()} splats · retained capture${construct.capture.format==='spz'?' · not drawn yet (.spz)':''}`:`${constructDeclaredNodeCount(construct).toLocaleString()} nodes`} · offset [
                        {construct.offset.map((v) => Number(v.toFixed(1))).join(', ')}] · scale {construct.scale.toFixed(2)}
                        {construct.memberRecordIds ? ' · canonical record group' : ''}
                      </small>
                    </button>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="ge-btn ge-btn-small"
                        aria-label={construct.visible ? `Hide ${construct.label}` : `Show ${construct.label}`}
                        onClick={() => onTransformConstruct(construct.constructId, { visible: !construct.visible })}
                      >
                        {construct.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>
                      <button
                        type="button"
                        className="ge-btn ge-btn-small"
                        aria-label={construct.locked ? `Unlock ${construct.label}` : `Lock ${construct.label}`}
                        onClick={() => onTransformConstruct(construct.constructId, { locked: !construct.locked })}
                      >
                        {construct.locked ? <Lock size={12} /> : <Unlock size={12} />}
                      </button>
                      {construct.spec && (
                        <button
                          type="button"
                          className="ge-btn ge-btn-small"
                          disabled={running || construct.locked}
                          aria-label={`Refine only ${construct.label}`}
                          onClick={() => onRefineConstruct(construct)}
                        >
                          <WandSparkles size={12} /> Refine only this
                        </button>
                      )}
                      {construct.capture && <a className="ge-btn ge-btn-small" href={originalContentUrl(construct.capture.originalId,true)} aria-label={`Download original ${construct.label}`}>Original file</a>}
                      {construct.memberRecordIds && (
                        <button
                          type="button"
                          className="ge-btn ge-btn-small"
                          disabled={running || construct.locked}
                          aria-label={`Ungroup ${construct.label}`}
                          onClick={() => onUngroupConstruct(construct.constructId)}
                        >
                          <Ungroup size={12} /> Ungroup
                        </button>
                      )}
                      <button
                        type="button"
                        className="ge-btn ge-btn-small"
                        disabled={running || construct.locked}
                        aria-label={`Remove ${construct.label}`}
                        onClick={() => onRemoveConstruct(construct.constructId)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {active?.capture && <div className="node-capture-details">
            <span>{active.capture.format.toUpperCase()} · {(active.capture.bytes/1024/1024).toLocaleString(undefined,{maximumFractionDigits:2})} MiB · complete original retained</span>
            <label>Capture orientation<select aria-label="Capture orientation" disabled={running||active.locked} value={active.capture.orient} onChange={event=>onCaptureOrientation?.(active.constructId,event.target.value as SplatOrient)}>
              {SPLAT_ORIENTS.map(value=><option key={value} value={value}>{value==='y-up'?'Y up':value==='z-up'?'Z up':'Y down (camera capture)'}</option>)}
            </select></label>
            <small>Orientation turns the drawn capture upright and is saved with it. Sampled bounds are a placement hint, not a measurement. This capture is not sent to a model or converted to CAD.</small>
          </div>}
          {active && !active.locked && !active.capture && (
            <div
              role="group"
              aria-label="Active construct transform"
              style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', color: 'var(--ge-ink-2)' }}
            >
              <small>Move {active.label}:</small>
              <button type="button" className="ge-btn ge-btn-small" onClick={() => nudgeConstruct(0, -1)}>
                X −1
              </button>
              <button type="button" className="ge-btn ge-btn-small" onClick={() => nudgeConstruct(0, 1)}>
                X +1
              </button>
              <button type="button" className="ge-btn ge-btn-small" onClick={() => nudgeConstruct(1, -1)}>
                Y −1
              </button>
              <button type="button" className="ge-btn ge-btn-small" onClick={() => nudgeConstruct(1, 1)}>
                Y +1
              </button>
              <button type="button" className="ge-btn ge-btn-small" onClick={() => nudgeConstruct(2, -1)}>
                Z −1
              </button>
              <button type="button" className="ge-btn ge-btn-small" onClick={() => nudgeConstruct(2, 1)}>
                Z +1
              </button>
              <button
                type="button"
                className="ge-btn ge-btn-small"
                onClick={() => onTransformConstruct(active.constructId, { scale: Number((active.scale * 1.15).toFixed(2)) })}
              >
                Scale +
              </button>
              <button
                type="button"
                className="ge-btn ge-btn-small"
                onClick={() => onTransformConstruct(active.constructId, { scale: Number((active.scale * 0.85).toFixed(2)) })}
              >
                Scale −
              </button>
            </div>
          )}
          {active?.spec?.program?.params.length && !active.capture && onEditConstructSpec ? (
            <Suspense fallback={null}>
              <ConstructParamsPanel spec={active.spec} locked={active.locked || running} onChange={(spec) => onEditConstructSpec(active.constructId, spec)} />
            </Suspense>
          ) : null}
          {active?.spec && !active.capture && onEditConstructSpec && (
            <Suspense fallback={null}>
              <ConstructGroupsPanel spec={active.spec} locked={active.locked || running} onChange={(spec) => onEditConstructSpec(active.constructId, spec)} />
            </Suspense>
          )}

          {selectedMapNode && (
            <div
              role="group"
              aria-label="Selected canonical node presentation"
              style={{
                padding: '7px 9px',
                borderRadius: 9,
                border: '1px solid var(--ge-hair)',
                background: 'var(--ge-sidebar-control)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <strong>Node: {selectedMapNode.label}</strong>
                <small style={{ display: 'block', color: 'var(--ge-ink-3)', fontSize: 11 }}>
                  Position [{currentPos.map((v) => Math.round(v)).join(', ')}]
                  {selectedMapNode.isDataPositioned
                    ? ' · Data-positioned record: presentation offset only (canonical coordinates unchanged)'
                    : ' · Presentation position'}
                </small>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                <button type="button" className="ge-btn ge-btn-small" onClick={() => nudgeNode(0, -25)}>
                  Node X −
                </button>
                <button type="button" className="ge-btn ge-btn-small" onClick={() => nudgeNode(0, 25)}>
                  Node X +
                </button>
                <button type="button" className="ge-btn ge-btn-small" onClick={() => nudgeNode(1, -25)}>
                  Node Y −
                </button>
                <button type="button" className="ge-btn ge-btn-small" onClick={() => nudgeNode(1, 25)}>
                  Node Y +
                </button>
                {nodeOverride && (
                  <button
                    type="button"
                    className="ge-btn ge-btn-small"
                    aria-label="Reset node position"
                    onClick={() => onResetSelectedNode(selectedMapNode.objectId)}
                  >
                    <RotateCcw size={12} /> Reset
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
