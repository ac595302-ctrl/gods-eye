import React from 'react';
import {createRoot} from 'react-dom/client';
import { loadRuntimeEnv } from './features/settings/runtime/environment/runtimeEnv';
import { watchPresence } from './utils/visibilityScheduler';
import { startVisualEffects } from './platform/effects/visualEffects';
import { startAppLook } from './platform/theme/appLook';
import { bringWindowStateBack, keepWindowState } from './platform/workspace/client/windowState';
import './index.css';

// Mitigate benign ResizeObserver error thrown by ReactFlow and Recharts in modern browsers
const originalError = console.error;
console.error = (...args) => {
  if (typeof args[0] === 'string' && (args[0].includes('ResizeObserver loop') || args[0].includes('ResizeObserver loop limit exceeded'))) {
    return;
  }
  originalError(...args);
};

window.addEventListener('error', (e) => {
  if (e.message.includes('ResizeObserver loop') || e.message.includes('ResizeObserver loop limit exceeded')) {
    e.stopImmediatePropagation();
  }
});

// The desktop shell says when the person is away: polling and looping animations pause (utils/visibilityScheduler.ts).
watchPresence();
startVisualEffects();
startAppLook();
// Defer the spinner controller until something actually animates in this window.
// The first scan picks up the ring that triggered the import, too.
document.addEventListener('animationstart', () => {
  void import('./platform/restingRings').then(({ startRestingRings }) => startRestingRings()).catch(() => undefined);
}, { capture: true, once: true });

const root = createRoot(document.getElementById('root')!);

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, { message: string }> {
  state = { message: '' };

  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.stack || error.message : String(error) };
  }

  componentDidCatch(error: unknown) {
    originalError('Runtime app error:', error);
  }

  render() {
    if (!this.state.message) return this.props.children;

    return (
      <div className="min-h-screen overflow-y-auto [background:var(--ge-window)] p-8 text-(--ge-ink-2)">
        <div className="ge-card mx-auto max-w-3xl p-7">
          <h1 className="text-xl font-semibold text-(--ge-ink)">This screen stopped working</h1>
          <p className="mt-2 text-sm leading-relaxed">Reload God&apos;s Eye, then open the screen again. Your files and everything in Unified Memory are unchanged.</p>
          <button type="button" onClick={() => window.location.reload()} className="ge-btn ge-btn-primary mt-5">Reload</button>
          <details className="mt-6 text-xs">
            <summary className="cursor-pointer text-(--ge-ink-3)">Error details</summary>
            <pre className="mt-3 max-h-[50vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-(--ge-hair) [background:var(--ge-inset)] p-4 leading-relaxed">{this.state.message}</pre>
          </details>
        </div>
      </div>
    );
  }
}

const renderStartupError = (error: unknown) => {
  const message = error instanceof Error ? error.stack || error.message : String(error);
  root.render(
    <div className="min-h-screen bg-zinc-950 p-8 font-mono text-sm text-red-200">
      <div className="max-w-5xl rounded-lg border border-red-900/60 bg-red-950/20 p-5">
        <h1 className="mb-3 text-lg font-bold text-red-300">Startup error</h1>
        <pre className="whitespace-pre-wrap break-words">{message}</pre>
      </div>
    </div>,
  );
};

void loadRuntimeEnv().catch((error) => {
  console.warn('Runtime environment failed to load:', error);
});

// Opening on the launch screen: its code is there before the first paint. (Only App loads it: a second loader here
// would make the build move the app's shared code out of App into a common chunk.)
const onLaunchScreen = window.location.pathname === '/';

// The desktop app keeps a copy of this window's own storage in its data folder, for backups; a restored app reads it once,
// before any screen reads the storage.
const inDesktop = 'desktopWindows' in window;
const storageReady = inDesktop ? bringWindowStateBack().catch(error => { console.warn('The saved notes and views of this window could not be read:', error); }) : null;
if (inDesktop) keepWindowState();

Promise.all([import('./App.tsx'), storageReady]).then(([app]) => app)
  .then(async ({ default: App, preloadLaunchScreen, preloadInitialDashboard }) => {
    if (onLaunchScreen) await preloadLaunchScreen();
    else await preloadInitialDashboard(window.location.pathname);
    root.render(
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>,
    );
  })
  .catch(renderStartupError);
