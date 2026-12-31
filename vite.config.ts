import tailwindcss from '@tailwindcss/vite';
import {manifoldCspPlugin} from './scripts/manifoldCsp.mjs';
import {themePlugin} from './scripts/themeCss';
import {codeAheadList, sharedIcons} from './scripts/codeAhead';
import react from '@vitejs/plugin-react';
import path from 'path';
import {realpathSync} from 'node:fs';
import { fileURLToPath } from 'node:url';
import {defineConfig, loadEnv, searchForWorkspaceRoot} from 'vite';

const configDirectory = path.dirname(fileURLToPath(import.meta.url));
// A linked worktree may share another checkout's node_modules through a symlink. Static files such as
// manifold.wasm are then served from that real path, so the dev server must be allowed to read it.
const realNodeModules = (()=>{try{return realpathSync(path.resolve(configDirectory, 'node_modules'));}catch{return path.resolve(configDirectory, 'node_modules');}})();

export default defineConfig(({mode, command}) => {
  const env = loadEnv(mode, '.', '');
  const disableHmr = env.DISABLE_HMR === 'true' || process.env.DISABLE_HMR === 'true';
  const commonIcons = command === 'build' ? sharedIcons(configDirectory) : new Set<string>();
  return {
    cacheDir: process.env.PLAYWRIGHT_VITE_CACHE_DIR || undefined,
    // themePlugin runs after Tailwind and Vite have written plain CSS: Blue refined in place, Dark rules added.
    plugins: [manifoldCspPlugin(), react(), tailwindcss(), themePlugin(), codeAheadList()],
    worker: {plugins:()=>[manifoldCspPlugin()]},
    envPrefix: ['VITE_GOOGLE_', 'VITE_PUBLIC_'],
    define: {
      'process.env': JSON.stringify({
        APP_URL: env.APP_URL,
      }),
    },
    resolve: {
      alias: {
        '@': path.resolve(configDirectory, '.'),
        // react-router's package exports name only its development files (7.18: they differ from the production files only
        // by ENABLE_DEV_WARNINGS). A production build takes the production files, so the minifier drops the warning code.
        ...(mode === 'production' ? {
          'react-router/dom': path.resolve(realNodeModules, 'react-router/dist/production/dom-export.mjs'),
          'react-router': path.resolve(realNodeModules, 'react-router/dist/production/index.mjs'),
        } : {}),
      },
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      // React and the router are bundled before the first page load. Found mid-session instead, Vite re-optimised them,
      // reloaded, and the next render met a second React copy (useRef on null inside BrowserRouter).
      include: ['react', 'react-dom', 'react-dom/client', 'react-router-dom', '@vis.gl/react-google-maps'],
      // Manifold's loader resolves manifold.wasm relative to itself; pre-bundling would move it away from the file.
      // MediaPipe's face measurer runs only in a worker and loads its WebAssembly by URL; prebundling it on first use
      // re-optimised the dev dependencies mid-session and loaded a second React copy (invalid hook call). The photo
      // depth model's runtime (onnxruntime-web) runs in the same worker and is excluded for the same reason.
      exclude: ['manifold-3d', '@mediapipe/tasks-vision', 'onnxruntime-web'],
      // Scan the app entry only, in every mode. Left unset, Vite also scans HTML under tests/, and a fixture's virtual
      // module (registered only by its own fixture server) failed the whole scan, so every dependency was found late.
      entries: ['index.html'],
    },
    build: {
      manifest: true,
      target: 'esnext',
      // Heavy vendor libs (three.js core, the charts) are isolated via manualChunks below and
      // are only loaded on the routes that use them (neural map, analytics, etc.),
      // so they never hit the initial payload. This threshold suppresses the warning for those
      // known-large lazy chunks while still flagging anything that grows unexpectedly larger.
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks(id) {
            // Vite's preload helper (a virtual module) stays with React. Left to Rollup it joined the first small chunk with
            // a dynamic import (loading-skeleton, 6 Dec 2026) and every view loaded that chunk for it.
            if (id.includes('vite/preload-helper')) return 'vendor-react';
            if (!id.includes('node_modules') && !id.includes('/src/')) return undefined;
            // Maps and Files use shared state without needing the application window tree.
            if (id.endsWith('/src/store/useAppStore.ts')) return 'workspace-state';
            if (id.endsWith('/src/shared/recordText.ts') || id.endsWith('/src/features/global-feed/runtime/for-you/completeLineClamp.ts')) return 'record-text';
            if (id.endsWith('/src/platform/windows/popOut.ts')) return 'workspace-windows';
            if (id.endsWith('/src/features/global-feed/ui/radio/radioPlayback.ts')) return 'radio-playback';
            if (id.endsWith('/src/platform/pointerGeometrySession.ts') || id.endsWith('/src/utils/ownedIdleTask.ts') ||
                id.endsWith('/src/platform/navigation/mapUsage.ts')) return 'shared-view-primitives';
            // These pure view helpers are shared with the shell. Keep them out
            // of App's chunk so the lazy 3D renderer never imports the shell.
            if (id.endsWith('/src/utils/memoryPerfMarks.ts') || id.endsWith('/src/hooks/useDebounce.ts') || id.endsWith('/src/platform/lazyView.ts') || id.endsWith('/src/shared/smallPictureUrl.ts') ||
              // Two short text helpers: folded into the map's node-preview chunk, they made every research view load it and the publishers' marks.
              id.endsWith('/src/shared/publisherLabel.ts') || id.endsWith('/src/shared/researchOutputUrl.ts')) return 'shared-view-primitives';
            // The camera recorder is shared by the workspace and its lazy
            // renderers. Keep this small, UI-free state owner out of the route
            // chunk so restoring a pose cannot pull in the application shell.
            if (id.endsWith('/src/features/neural-map/ui/neuralViewState.ts')) return 'neural-view-state';
            // Loading shapes serve many features and the shell (on demand, shared/ui/shellDecor.ts). In its own chunk, a
            // feature that draws them never loads the shell or another feature's code with them (6 Dec 2026).
            if (id.endsWith('/src/shared/ui/LoadingSkeleton.tsx') || id.endsWith('/src/shared/ui/loadingBones.tsx')) return 'loading-skeleton';
            if (id.endsWith('/src/shared/ui/loadingShapes.tsx')) return 'loading-shapes';
            // Canonical type/name helpers are also used by the deferred map
            // captions. They must never acquire App/Library ownership.
            if (id.endsWith('/src/shared/memoryRecordPresentation.ts')) return 'memory-record-presentation';
            // The legend (map route) and the lazy renderers share the signs; only the renderers draw tokens.
            // Every screen reads the look's colours. Without a chunk of their own they were folded into the map's tokens
            // below, and each screen then loaded the whole 3D library (found by the route budget, 19 Dec 2026).
            if (id.includes('/src/platform/theme/')) return 'app-theme';
            // The shell and every map use it; without a file of its own a map's opening would name the whole shell.
            if (id.includes('/src/platform/windows/ownerWindow') || id.endsWith('/src/platform/windows/useBoxWidth.ts') ||
              id.endsWith('/src/platform/sessions/screenShown.ts') || id.endsWith('/src/platform/sessions/restingDrawing.ts')) return 'owner-window';
            if (id.endsWith('/src/features/neural-map/ui/tokenSigns.ts') || id.endsWith('/src/features/neural-map/ui/TokenSign.tsx')) return 'neural-token-signs';
            if (id.endsWith('/src/features/neural-map/ui/neuralNodeTokens.ts')) return 'neural-tokens';
            // Publisher names and marks serve the feed, Reader and Library rows. Without their own chunk they joined the map's
            // node-preview chunk below, so Reader loaded map preview code it never draws (5 Dec 2026).
            if (id.endsWith('/src/features/global-feed/runtime/sources-review/newsPublisher.ts') || id.endsWith('/src/features/global-feed/runtime/sources-review/publisherIconAssets.ts')) return 'news-publisher';
            if (id.endsWith('/src/features/neural-map/runtime/nodePreview.ts') || id.endsWith('/src/features/neural-map/ui/neuralOverlayBounds.ts') || id.endsWith('/src/features/neural-map/ui/neuralNodeCaption.ts') ||
              // The names of the groups: without this the overview named the map's whole route, and the shell with it (22 Dec 2026).
              id.endsWith('/src/features/neural-map/ui/neuralCommunityNames.ts')) return 'neural-node-presentation';
            if (id.includes('node_modules')) {
              const icon = /\/lucide-react\/dist\/esm\/icons\/([\w-]+)\.js$/.exec(id)?.[1];
              if (icon && commonIcons.has(icon)) return 'icons';
              if (/\/lucide-react\/dist\/esm\/icons\/(?:zoom-in|zoom-out|unlock|lock-open|network|printer|cpu|user)\.js$/.test(id)) return 'icons-view-controls';
              // Report Studio's web page export renders markdown with react-dom/server on demand. Without its own chunk the
              // server renderer matched the next rule and every view loaded it inside vendor-react (+187 KiB, 5 Dec 2026).
              if (/node_modules\/react-dom\/(?:server|cjs\/react-dom-server)/.test(id)) return 'vendor-react-server';
              if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/') || id.includes('vite/preload-helper')) return 'vendor-react';
              if (id.includes('react-force-graph-3d')) return 'vendor-force-graph';
              if (id.includes('three/examples/jsm/')) return 'vendor-three-examples';
              if (id.includes('/three/build/') || id.includes('/three/src/renderers/')) return 'vendor-three-core';
              if (
                id.includes('/three/src/math/') ||
                id.includes('/three/src/core/') ||
                id.includes('/three/src/geometries/') ||
                id.includes('/three/src/materials/') ||
                id.includes('/three/src/textures/')
              ) return 'vendor-three-primitives';
              if (id.includes('/three/')) return 'vendor-three-misc';
              // Shared with the chart library's own dependencies: without their own chunks they were folded into it, so every
              // view that joins class names, and the graph views, loaded 400 KB of charts they never draw.
              if (id.includes('node_modules/clsx/')) return 'vendor-class-names';
              if (/node_modules\/(?:d3-[a-z-]+|internmap|delaunator|robust-predicates)\//.test(id)) return 'vendor-d3';
              if (id.includes('html2canvas')) return 'vendor-capture';
              if (id.includes('@google/genai') || id.includes('openai') || id.includes('groq-sdk')) return 'vendor-ai';
              return undefined;
            }

            return undefined;
          },
        },
      },
    },
    server: {
      // HMR can be disabled in hosted preview environments via DISABLE_HMR.
      // When the Express server runs Vite in middleware mode, HMR is bound to
      // that HTTP server in server.ts so it does not occupy a second WebSocket port.
      hmr: disableHmr ? false : true,
      allowedHosts: ['.trycloudflare.com'],
      fs: {allow: [searchForWorkspaceRoot(configDirectory), realNodeModules]},
      watch: {
        ignored: [
          '**/.git/**',
          '**/.codex*/**',
          '**/dist/**',
          '**/test-results/**',
          '**/tests/**',
          '**/docs/**',
          '**/scratch/**',
          '**/*.test.{ts,tsx,js,jsx}',
          '**/src/server/**',
          '**/server.ts',
          '**/.env*',
          '**/public/.keep',
        ],
      },
    },
  };
});
