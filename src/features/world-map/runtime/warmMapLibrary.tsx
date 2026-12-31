import { createRoot, type Root } from 'react-dom/client';
import { APIProvider } from '@vis.gl/react-google-maps';
import { getRuntimeEnv } from '../../settings/runtime/environment/runtimeEnv';

/** Loads Google's map library ahead of World Map's first opening (20 Dec 2026, owner: "world map is super slow to load").
 * The library (five small files, about 0.3 s and 3 MB) was asked for only once the view was there, and the view's own code
 * only at the click. It uses the same provider and the same settings as the view, so the view finds it loaded and never
 * loads it twice. No map is made here: no map load is counted, and nothing is drawn. */
let root: Root | undefined;

export function warmMapLibrary() {
  const apiKey = getRuntimeEnv('GOOGLE_MAPS_API_KEY');
  if (root || !apiKey || !navigator.onLine || document.hidden) return;
  // Start the first overlay dependency alongside Maps. GlobeView still loads it
  // directly on a deep link. A warm-up does not allocate a WebGL context.
  void import('../ui/components/layerGlyphRenderer').catch(() => undefined);
  root = createRoot(document.createElement('div'));
  root.render(<APIProvider apiKey={apiKey} version="weekly" libraries={['maps3d']} onError={() => undefined}>{null}</APIProvider>);
}
