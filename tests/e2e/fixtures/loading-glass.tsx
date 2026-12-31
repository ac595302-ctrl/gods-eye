import React from 'react';
import { createRoot } from 'react-dom/client';
import LoadingSkeleton, { type LoadingSkeletonShape } from '../../../src/shared/ui/LoadingSkeleton';
import LiquidGlassFilters from '../../../src/shared/ui/LiquidGlassFilters';
import './appStyles';
import '../../../src/components/ui/appNotifications.css';
import '../../../src/components/layout/sidebarWindowOpener.css';
import '../../../src/components/ai/modelPicker.css';
import '../../../src/features/unified-memory/ui/adapter/memoryAdapter.css';
import { Save } from 'lucide-react';
import AppNotifications from '../../../src/components/ui/AppNotifications';
import { useNotificationStore } from '../../../src/store/useNotificationStore';
import { useLiquidLens } from '../../../src/shared/ui/liquidLens';
import ActionStateIcon, { type ActionState } from '../../../src/shared/ui/ActionStateIcon';

// SYNTHETIC: every loading shape in the panel width its feature gives it, and the liquid glass surfaces over made-up
// reporting (text and colour blocks, no real pictures or people). ?part=loading or ?part=glass shows one half.
const SHAPES: Array<[shape: LoadingSkeletonShape, feature: string, width: number]> = [
  ['rows', 'Unified Files', 420], ['cards', 'Global Feed', 820], ['chart', 'Stock Desk', 560], ['table', 'Stock Desk screener', 560],
  ['graph', 'Neural Map', 560], ['chat', 'Intel Search', 420], ['article', 'Article Reader and Gmail', 520], ['inbox', 'Gmail', 420],
  ['media', 'YouTube, X and Bluesky', 420], ['lines', 'Command Center widget', 320],
];
const HEADLINES = ['Port authority reopens the northern terminal after the storm', 'Grid operator reports record evening demand', 'Council approves the river crossing budget', 'Researchers publish the coastal survey data', 'Rail strike talks resume on Thursday', 'Satellite operator moves launch to next week'];
const HUES = ['#2563eb', '#0891b2', '#7c3aed', '#059669', '#d97706', '#db2777'];

function Backdrop() {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14, padding: 18 }}>
    {HEADLINES.map((headline, index) => <article key={headline} style={{ border: '1px solid #a5f3fc1f', borderRadius: 16, background: '#071526', overflow: 'hidden' }}>
      <div style={{ height: 120, background: `linear-gradient(135deg, ${HUES[index]}, #020617 70%), repeating-linear-gradient(90deg, #ffffff22 0 2px, transparent 2px 18px)` }} />
      <div style={{ padding: 12 }}><h3 style={{ margin: 0, color: '#e2e8f0', fontSize: 15, lineHeight: 1.35 }}>{headline}</h3>
        <p style={{ margin: '8px 0 0', color: '#94a3b8', fontSize: 12.5, lineHeight: 1.5 }}>Synthetic reporting text for the glass check: words and lines behind the surface show how the rim bends them.</p></div>
    </article>)}
  </div>;
}

function Glass() {
  return <section data-part="glass" style={{ position: 'relative', height: 640, overflow: 'hidden', borderRadius: 18, background: '#030b17' }}>
    <Backdrop />
    <div className="app-notification-stack" style={{ position: 'absolute' }}>
      <div className="app-notification" data-level="success"><div className="app-notification-content"><small>Unified Files</small><strong>Saved to Unified Memory</strong><p>The article and its pictures are in your library.</p></div></div>
    </div>
    <div className="sidebar-rail-label" style={{ position: 'absolute', transform: 'translate(24px, 250px)' }}><div className="sidebar-rail-label-body"><button type="button" className="sidebar-rail-label-name">Global Feed</button><span className="sidebar-rail-label-rule" /><button type="button" className="sidebar-rail-label-window">Open in window</button></div></div>
    <div className="research-catalog-popover" role="dialog" aria-label="Model" style={{ position: 'absolute', left: 380, top: 170 }}><div className="research-quick-header"><strong>Model and reasoning</strong></div><div className="research-quick-content"><p style={{ margin: 0, color: '#cbd5e1', fontSize: 12.5 }}>Reasoning: medium</p><p style={{ margin: 0, color: '#94a3b8', fontSize: 12 }}>The answer uses the selected model.</p></div></div>
    <nav className="window-dock" aria-label="Minimized windows" style={{ position: 'absolute' }}>
      <div className="window-dock-scroll">
        {['Notepad', 'Intel Search', 'Stock Desk'].map(name => <button key={name} type="button" className="window-dock-tab"><span className="window-dock-label">{name}</span></button>)}
      </div>
    </nav>
  </section>;
}

// ?part=lens: the real lens hook on a dock, the real notification deck with three made-up notifications, a switch and an
// action button whose state moves on each click.
function LensDock() {
  const dock = React.useRef<HTMLElement>(null);
  useLiquidLens(dock);
  return <nav ref={dock} className="window-dock" aria-label="Minimized windows" style={{ position: 'absolute' }}>
    <div className="window-dock-scroll">
      {['Notepad', 'Intel Search', 'Stock Desk'].map(name => <button key={name} type="button" className="window-dock-tab"><span className="window-dock-label">{name}</span></button>)}
    </div>
  </nav>;
}

function Lens() {
  const [on, setOn] = React.useState(false);
  const [state, setState] = React.useState<ActionState>('idle');
  React.useEffect(() => {
    const now = Date.now();
    useNotificationStore.setState({ notifications: [
      { id: 'note-3', featureId: 'unified-files', level: 'success', title: 'Saved to Unified Memory', message: 'The article and its pictures are in your library.', createdAt: now, timeoutMs: 0, read: false },
      { id: 'note-2', featureId: 'global-feed', level: 'info', title: 'Twelve new reports on the port reopening', message: 'Synthetic reporting for the deck check.', createdAt: now - 1000, timeoutMs: 0, read: false },
      { id: 'note-1', featureId: 'intel-search', level: 'warning', title: 'One source could not be reached', createdAt: now - 2000, timeoutMs: 0, read: false },
    ] as never });
  }, []);
  return <section data-part="lens" style={{ position: 'relative', height: 640, overflow: 'hidden', borderRadius: 18, background: '#030b17' }}>
    <Backdrop />
    <div style={{ position: 'absolute', left: 40, top: 40, display: 'flex', gap: 16, alignItems: 'center' }}>
      <button type="button" role="switch" aria-checked={on} aria-label="Fixture switch" className="memory-switch" onClick={() => setOn(!on)}><span aria-hidden="true" /></button>
      <button type="button" className="ge-btn ge-btn-small" data-action-state={state === 'done' ? 'done' : undefined} onClick={() => setState(state === 'idle' ? 'busy' : state === 'busy' ? 'done' : 'idle')}>
        <ActionStateIcon state={state}><Save size={13} /></ActionStateIcon><span>Save to Unified Memory</span>
      </button>
    </div>
    <LensDock />
    <AppNotifications />
  </section>;
}

function Loading() {
  return <section data-part="loading" style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
    {SHAPES.map(([shape, feature, width]) => <figure key={shape} data-shape={shape} style={{ margin: 0, width, padding: 12, border: '1px solid #a5f3fc14', borderRadius: 16, background: '#040e1b' }}>
      <figcaption style={{ margin: '0 0 8px 6px', color: '#94a3b8', fontSize: 12 }}>{feature} · {shape}</figcaption>
      <LoadingSkeleton label={`Loading ${feature}`} shape={shape} />
    </figure>)}
  </section>;
}

function Host() {
  const part = new URLSearchParams(location.search).get('part');
  return <main className="liquid-app-scope" style={{ minHeight: '100dvh', padding: 20, background: '#020a14', color: '#e6f0f6', display: 'grid', gap: 22 }}>
    <LiquidGlassFilters />
    {part !== 'glass' && part !== 'lens' && <Loading />}
    {part !== 'loading' && part !== 'lens' && <Glass />}
    {part === 'lens' && <Lens />}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Host />);
