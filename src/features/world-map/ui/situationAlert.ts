import type { AlertSeed } from '../../alerts/runtime/alertSignals';
import { validWorldScene, worldSceneChangedAt, type WorldScene } from './worldScenes';
import { activeSituation, revalidateActiveSituation } from './situationStore';
import type { CanonicalParentPin } from '../../../shared/canonicalParentPins';

/** A copied filter, never the operator's checks, question or underlying view. Keeping the terms
 * inside the scope makes an older word-only engine reject the rule instead of matching worldwide. */
export function situationAlertSeed(scene: WorldScene, parent?: CanonicalParentPin): AlertSeed {
  const safe = validWorldScene(scene);
  if (!safe?.watch) throw Error('Watch a saved situation before creating its alert.');
  return {
    name: safe.name, keywords: [],
    situation: { viewId: safe.id, revision: worldSceneChangedAt(safe), area: safe.watch.area, words: safe.watch.words,
      ...(safe.watch.place && { place: safe.watch.place }), ...(safe.watch.additionalPlaces && { additionalPlaces: safe.watch.additionalPlaces }), ...(parent && { parent }) },
  };
}

/** Opens the existing composer. The operator must review and save the rule in Alerts. */
export async function openSituationAlert(scene: WorldScene, signal?: AbortSignal) {
  const [current, { openAlerts }] = await Promise.all([
    revalidateActiveSituation(scene.id, signal), import('../../alerts/runtime/alertSignals'),
  ]);
  signal?.throwIfAborted();
  if (!current.watch) throw Error('This situation is no longer being watched.');
  const { confirmedSituationSource } = await import('./situationReport');
  const lifetime = AbortSignal.any([AbortSignal.timeout(12_000), ...(signal ? [signal] : [])]);
  const { pin } = await confirmedSituationSource(current as typeof current & { watch: NonNullable<typeof current.watch> }, lifetime, 'world-map');
  lifetime.throwIfAborted();
  const seed = situationAlertSeed(current, pin);
  if (activeSituation().scene?.id !== scene.id || JSON.stringify(situationAlertSeed(current)) !== JSON.stringify(situationAlertSeed(scene))) {
    throw Error('This situation changed. Review its current words and area before creating an alert.');
  }
  openAlerts({ view: 'rules', seed });
}
