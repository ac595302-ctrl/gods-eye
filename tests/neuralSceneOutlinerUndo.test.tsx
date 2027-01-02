import assert from 'node:assert/strict';
import React, { act, useState } from 'react';
import { JSDOM } from 'jsdom';
import { addConstructToScene, createEmptySceneHistory, redoSceneEdit, removeConstructFromScene, undoSceneEdit } from '../src/shared/neuralSceneComposition';
import { rubberDuckSpec } from '../src/components/nodeEngine/translators/goldenObjects';
import SceneComposerOutliner from '../src/features/neural-map/ui/SceneComposerOutliner';

const dom = new JSDOM('<div id="root"></div>', {url: 'http://localhost/', pretendToBeVisual: true});
for (const [key, value] of Object.entries({window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true})) {
  Object.defineProperty(globalThis, key, {value, configurable: true, writable: true});
}
const {createRoot} = await import('react-dom/client');
const root = createRoot(document.getElementById('root')!);
const initial = addConstructToScene(createEmptySceneHistory(), {constructId: 'duck', label: 'Duck', spec: rubberDuckSpec()});
const noop = () => undefined;
function Outliner() {
  const [history, setHistory] = useState(() => removeConstructFromScene(initial, 'duck'));
  return <SceneComposerOutliner history={history} selectedMapNode={null} loadedRecordIds={[]} running={false}
    onUndo={() => setHistory(undoSceneEdit)} onRedo={() => setHistory(redoSceneEdit)} onRemoveConstruct={noop}
    onSelectConstruct={noop} onTransformConstruct={noop} onAddConstructPreset={noop} onGroupLoadedRecords={noop}
    onUngroupConstruct={noop} onRefineConstruct={noop} onMoveSelectedNode={noop} onResetSelectedNode={noop}/>;
}
const button = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
try {
  await act(async () => root.render(<Outliner/>));
  assert.equal(button('Undo scene edit').disabled, false, 'last removal has a visible, enabled Undo button');
  assert.equal(button('Redo scene edit').disabled, true);
  await act(async () => button('Undo scene edit').click());
  assert.match(document.body.textContent || '', /1 construct/);
  assert.equal(button('Redo scene edit').disabled, false);
  await act(async () => button('Redo scene edit').click());
  assert.doesNotMatch(document.body.textContent || '', /1 construct/);
  assert.equal(button('Undo scene edit').disabled, false);
} finally {
  await act(async () => root.unmount());
  dom.window.close();
}
console.log('Scene outliner exposes Undo and Redo after removing the last construct.');
