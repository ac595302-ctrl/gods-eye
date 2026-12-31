import { isStorageFull, STUDIO_DRAFTS, subscribeStorageHealth } from '../../store/storageHealth';
import { notify } from './notify';
import type { AppNotificationFeature } from '../../store/useNotificationStore';

/** What a person made, by the name it is stored under, and what helps. Everything else on the list is a cache. `here`:
 * the page that is open says it already, at the work itself, so a card would only cover it. */
const MADE: Record<string, { feature: AppNotificationFeature; title: string; help: string; here?: string }> = {
  'gods-eye-notepad-store': { feature: 'files', title: 'Notepad could not keep your last changes', help: 'Save the note to Unified Memory, or remove notes that you do not need.', here: '.notepad-notice' },
  [STUDIO_DRAFTS]: { feature: 'files', title: 'Report Studio could not keep your draft on this device', help: 'Save the document to Memory now.' },
  'dossier-builder-store': { feature: 'files', title: 'Your report could not be kept on this device', help: 'Save it to Memory, or remove reports that you do not need.' },
  'gods-eye-blackboard': { feature: 'system', title: 'The board could not keep your last changes', help: 'Remove entries that you do not need.' },
  'news-map-layers-storage': { feature: 'system', title: 'Your map layers could not be kept', help: 'Remove layers that you do not need.' },
  'entity-storage': { feature: 'system', title: 'Your last changes to people and places could not be kept', help: 'Remove saved files or notes that you do not need.' },
};

/** Says it once when a part becomes full, and again only after it was written and became full once more. */
export function watchFullStorage() {
  const told = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // One moment later: the open page has drawn its own line by then.
  const soon = () => { clearTimeout(timer); timer = setTimeout(look, 250); };
  const look = () => {
    for (const [name, words] of Object.entries(MADE)) {
      if (!isStorageFull(name)) told.delete(name);
      else if (!told.has(name)) {
        // Asked again while that page stands: once the person leaves it and the part is still full, the card says it.
        if (words.here && document.querySelector(words.here)) { clearTimeout(timer); timer = setTimeout(look, 4_000); continue; }
        told.add(name);
        notify({ featureId: words.feature, level: 'warning', title: words.title, message: `The app’s storage on this device is full. The changes are still in this window. ${words.help}` });
      }
    }
  };
  soon();
  const stop = subscribeStorageHealth(soon);
  return () => { clearTimeout(timer); stop(); };
}
