import React from 'react';
import { createRoot } from 'react-dom/client';
import GlobalFeedWatch from '../../../src/features/global-feed/ui/video/GlobalFeedWatch';
import LiveNowStrip from '../../../src/features/global-feed/ui/video/LiveNowStrip';
import ForYouVideos from '../../../src/features/global-feed/ui/video/ForYouVideos';
import './appStyles';

// SYNTHETIC: the Watch mode alone, with the videos route mocked by the spec.
const asked: unknown[] = []; (window as any).asked = asked;
const watched: unknown[] = []; (window as any).watched = watched; (window as any).assets = [] as string[];
const params = new URLSearchParams(location.search);
// mode=extras: the Live Wire on-air strip and For You's video row, as Global Feed places them.
if (params.get('mode') === 'extras') createRoot(document.getElementById('root')!).render(<div style={{ background: '#030b17', minHeight: '100dvh', padding: 20 }}>
  <LiveNowStrip category="WORLD" onWatch={(item) => watched.push(item)} /><ForYouVideos category="ALL" onWatch={(item) => watched.push(item)} /></div>);
else createRoot(document.getElementById('root')!).render(<div style={{ background: '#030b17', minHeight: '100dvh' }}><GlobalFeedWatch category={new URLSearchParams(location.search).get('category') || 'WORLD'} onAsk={(article) => asked.push(article)} onOpenAsset={(symbol) => (window as any).assets.push(symbol)} /></div>);
