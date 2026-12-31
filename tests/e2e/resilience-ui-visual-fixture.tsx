import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import AskFeedPane from '../../src/features/global-feed/ui/AskFeedPane';
import AskMapPane from '../../src/features/world-map/ui/AskMapPane';
// @ts-expect-error Asset-only sidecar build supplies this audited style block.
import launchStyle from 'virtual:resilience-ui-visual-launch-style';
import './resilience-ui-visual-fixture.css';

const original = '/resilience-ui-visual-original-logo.png';
function LogoCard({ variant }: { variant: boolean }) {
  const sidebar = variant ? '/logo-128.png' : original;
  const launch = variant ? '/logo-512.png' : original;
  return <section className="visual-card" data-logo-mode={variant ? 'responsive' : 'original'}>
    <h2 className="visual-label">{variant ? 'Current responsive variants' : 'Committed original 1024 × 1024'}</h2>
    <div className="visual-sidebar-row font-sans">
      <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full">
        <img data-logo="sidebar" src={sidebar} srcSet={variant ? '/logo-128.png 128w, /logo-256.png 256w, /logo-512.png 512w, /logo.png 1024w' : undefined} sizes="96px" alt="God's Eye Logo"
          className="absolute left-1/2 top-1/2 h-24 w-24 max-w-none -translate-x-1/2 -translate-y-1/2 object-cover opacity-90 drop-shadow-[0_0_8px_rgba(105,220,255,0.36)]" style={{ mixBlendMode: 'screen' }} />
      </div>
      <div className="visual-sidebar-header"><span className="pointer-events-none absolute inset-0 mx-auto flex w-full items-center justify-center px-4 text-center text-[1.18rem] font-bold tracking-[0.23em] text-slate-200/90">GOD'S EYE</span></div>
    </div>
    <div className="visual-launch font-sans"><div className="launch-logo-btn relative group cursor-pointer flex items-center justify-center" role="button" tabIndex={0} aria-label={variant ? 'Responsive launch logo' : 'Original launch logo'}>
      <img data-logo="launch" className="launch-logo-img" src={launch} srcSet={variant ? '/logo-256.png 256w, /logo-512.png 512w, /logo.png 1024w' : undefined} sizes="352px" alt="God's Eye Logo" />
    </div><h1>GOD'S EYE</h1><small>Preview</small></div>
    <div className="visual-asset-samples">{[64, 128, 256, 512].map(size => <div key={size}><img src={variant ? `/logo-${size}.png` : original} alt={`${size} px comparison`} /><small>{size}px</small></div>)}</div>
  </section>;
}
function Feed() {
  const [active, setActive] = useState(false), [expanded, setExpanded] = useState(false);
  return <section className="visual-research-surface" data-testid="feed-surface">
    <div className="ask-feed-layout"><div className="global-feed-scroll" style={{ flex:1 }}><button type="button" data-testid="toggle-feed" onClick={() => setActive(value => !value)}>Ask Feed fixture</button></div>
      <div className="ask-feed-pane-slot" data-open={active} data-expanded={expanded} style={{ '--ask-feed-width': '600px' } as React.CSSProperties}>
        <AskFeedPane active={active} expanded={expanded} onToggleExpanded={() => setExpanded(value => !value)} selected={[]} availableStories={[]} onRemove={() => {}} onClear={() => {}} onClose={() => setActive(false)} onOpenStory={() => {}} onAddStory={() => {}} />
      </div>
    </div>
  </section>;
}
function ResearchFixture() {
  const [mounted, setMounted] = useState(false);
  return <main className="visual-fixture liquid-shell liquid-app-scope font-sans">
    <nav className="visual-controls"><button data-testid="mount" type="button" onClick={() => setMounted(true)}>Mount panes</button><button data-testid="unmount" type="button" onClick={() => setMounted(false)}>Unmount panes</button><span>Disposable saved history · no live providers</span></nav>
    {mounted && <div className="visual-columns"><Feed /><section className="visual-research-surface" data-testid="map-surface" style={{ background:'radial-gradient(ellipse at 45% 30%,#245888,#112a44 36%,#02070d 70%)' }}>
      <AskMapPane getSnapshot={() => ({ camera: { lat:30, lng:-97, range:10000 }, layers:[{ id:'fixture', name:'Synthetic layer', enabled:true, loaded:1 }], points:[], notices:[] })} onAction={() => () => {}} onCitation={() => {}} />
    </section></div>}
  </main>;
}
function Fixture() {
  if (location.search.includes('research')) return <ResearchFixture />;
  return <main className="visual-fixture liquid-shell liquid-app-scope"><style>{launchStyle}</style><div className="visual-columns"><LogoCard variant={false} /><LogoCard variant /></div></main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
