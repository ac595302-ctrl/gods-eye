import type { NodeScene } from '../../../components/nodeEngine/nodeScene';
import type { SceneEditorHistory } from '../../../shared/neuralSceneComposition';

type BuiltConstruct = { specKey: string; scene: NodeScene };

/** One workspace owns the generated geometry for its current constructs and
 * reachable Undo/Redo steps. The scene specs remain in the editor history, and
 * keeping their existing geometry also preserves the original fit and evidence
 * information. A replacement history releases everything it can no longer name. */
export class BuiltConstructScenes {
  private readonly scenes = new Map<string, BuiltConstruct>();
  private pending?: AbortController;

  get size() { return this.scenes.size; }
  get(id: string) { return this.scenes.get(id); }
  set(id: string, entry: BuiltConstruct) { this.scenes.set(id, entry); }

  updateHistory(previous: SceneEditorHistory, next: SceneEditorHistory) {
    const constructsChanged = previous.present.constructs !== next.present.constructs;
    if (constructsChanged || previous.present.nodeOverrides !== next.present.nodeOverrides || previous.present.title !== next.present.title) this.cancel();
    if (constructsChanged || previous.past !== next.past || previous.future !== next.future) this.retain(next);
  }

  retain(history: SceneEditorHistory) {
    const reachable = new Set<string>();
    for (const scene of [history.present, ...history.past, ...history.future]) {
      for (const construct of scene.constructs) if (construct.spec) reachable.add(construct.constructId);
    }
    for (const id of this.scenes.keys()) if (!reachable.has(id)) this.scenes.delete(id);
  }

  begin(external?: AbortSignal) {
    this.cancel();
    const controller = new AbortController();
    this.pending = controller;
    return {
      signal: external ? AbortSignal.any([controller.signal, external]) : controller.signal,
      finish: () => { if (this.pending === controller) this.pending = undefined; },
    };
  }

  cancel() {
    this.pending?.abort(new DOMException('The composed scene changed.', 'AbortError'));
    this.pending = undefined;
  }

  async getOrBuild(id: string, specKey: string, signal: AbortSignal, build: (signal: AbortSignal) => Promise<NodeScene>) {
    signal.throwIfAborted();
    const previous = this.scenes.get(id);
    if (previous?.specKey === specKey) return previous.scene;
    const scene = await build(signal);
    signal.throwIfAborted();
    this.set(id, { specKey, scene });
    return scene;
  }

  clear() {
    this.cancel();
    this.scenes.clear();
  }
}
