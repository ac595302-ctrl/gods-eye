import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import BlueskyWorkspace, { type BlueskyInboxView } from '../../../src/features/external-apps/ui/BlueskyWorkspace';
import './appStyles';
import '../../../src/features/external-apps/ui/externalApps.css';

// SYNTHETIC: the Bluesky app view alone, with its routes mocked by the spec. `?inbox=1` adds one invented reply and one
// invented message in the shape of the app's inbox.
function Host() {
  const [search, setSearch] = useState<HTMLDivElement | null>(null), [controls, setControls] = useState<HTMLDivElement | null>(null), [state, setState] = useState('checking');
  const [sent, setSent] = useState(''), at = new Date(Date.now() - 3_600_000).toISOString();
  const inbox: BlueskyInboxView | undefined = new URLSearchParams(location.search).has('inbox') ? {
    replies: [{ id: 'n1', place: { id: 'at://did:plc:lena/app.bsky.feed.post/r1', name: 'replied to you' }, from: { id: 'did:plc:lena', name: 'Lena K' }, text: 'Do you have the source for the second map?', at, replyingTo: 'The north side of the pier is new.' }],
    messages: [{ id: 'm1', place: { id: 'conversation-1', name: 'Jonas' }, from: { id: 'did:plc:jonas', name: 'Jonas' }, text: 'When do we meet?', at }],
    onAnswer: async (item, text) => setSent(`${item.place.id}: ${text}`) } : undefined;
  return <div className="external-apps liquid-app-scope" style={{ background: '#030b17', height: '100dvh', display: 'flex', flexDirection: 'column', color: '#e6f0f6' }}>
    <header style={{ display: 'flex', gap: 12, padding: 12, alignItems: 'center' }}><div ref={setControls} /><div ref={setSearch} className="external-search" style={{ flex: 1, display: 'flex' }} /><span id="connection-state">{state}</span></header>
    <div style={{ display: 'flex', flex: 1, minHeight: 0 }}><BlueskyWorkspace active searchTarget={search} controlsTarget={controls} onConnectionChange={setState} inbox={inbox} /></div><output id="sent" hidden>{sent}</output>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Host />);
