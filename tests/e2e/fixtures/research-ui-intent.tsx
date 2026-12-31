import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
// Keep the map-only fixture independent of the restored eager Feed imports.
const AskFeedPane = React.lazy(() => import('../../../src/features/global-feed/ui/AskFeedPane'));
import AskMapPane from '../../../src/features/world-map/ui/AskMapPane';
import './appStyles';

function Feed() {
  const [active, setActive] = useState(false);
  const [expanded, setExpanded] = useState(false);
  return <div style={{ display: 'flex', height: '100vh', padding: 14 }}>
    <div className="ask-feed-layout"><div className="global-feed-scroll" style={{ flex: 1 }}>
      <button onClick={() => setActive(value => !value)}>Toggle fixture Feed</button>
    </div><div className="ask-feed-pane-slot" data-open={active} data-expanded={expanded} style={{ '--ask-feed-width': '440px' } as React.CSSProperties}>
      <React.Suspense fallback={null}><AskFeedPane active={active} expanded={expanded} onToggleExpanded={() => setExpanded(value => !value)} selected={[]} availableStories={[]} onRemove={() => {}} onClear={() => {}} onClose={() => setActive(false)} onOpenStory={() => {}} onAddStory={() => {}} /></React.Suspense>
    </div></div>
  </div>;
}
function Map() {
  return <div style={{ position: 'relative', height: '100vh', background: '#112a44' }}>
    <AskMapPane getSnapshot={() => ({ camera: { lat: 30, lng: -97, range: 10000 }, layers: [{ id: 'newsWorld', name: 'World News', enabled: true, loaded: 1 }], points: [], notices: [] })} onAction={() => () => {}} onCitation={() => {}} />
  </div>;
}
createRoot(document.getElementById('root')!).render(location.search.includes('map') ? <Map /> : <Feed />);
