// The app's global styles, in App.tsx's order. A test page without them shows buttons, tabs and composers that the app
// never shows, so every page that mounts real features loads this file instead of index.css alone.
import '../../../src/index.css';
import '../../../src/styles/neuralMapModalHardening.css';
import '../../../src/styles/glass.css';
import '../../../src/styles/hubParts.css';
import '../../../src/shared/ui/loadingSkeleton.css';
import '../../../src/shared/ui/liquidGlass.css';
import '../../../src/styles/visualEffects.css';
import '../../../src/shared/ui/windowGlyph.css';
import '../../../src/features/ask-ai/ui/research/composer.css';
import '../../../src/styles/themeDark.css';

try { if (localStorage.getItem('ge-app-look') === 'dark') document.documentElement.classList.add('theme-dark'); } catch { /* A page without storage shows the standard look. */ }
