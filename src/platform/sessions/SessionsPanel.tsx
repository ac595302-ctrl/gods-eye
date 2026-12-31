import React from 'react';
import { SquareStack, X } from 'lucide-react';
import OpenSessionsList from './OpenSessionsList';
import { useOpenSessions } from './openSessions';
import { sendScreenTo, setSessionsTogether, useSessionPeers, useSessionsTogether, type PeerSession } from './sessionLink';
import { openSessionWindow } from './windowSession';
import './sessionLink.css';

/**
 * The open sessions, beside the sidebar (owner, 6 Dec 2026: "sessions should be allowed to collaborate on every feature").
 * Shown while another session is open: its name, what it works on, Open and Stop (26 Dec 2026). While "Open sessions work
 * together" is on it also shows the other session's screen, and Send this screen offers this one there, where it opens only on Open.
 */
export default function SessionsPanel({ onClose }: { onClose(): void }) {
  const peers = useSessionPeers(), sessions = useOpenSessions(), others = sessions.filter(item => !item.here), together = useSessionsTogether();
  const [sent, setSent] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState('');
  React.useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault(); event.stopPropagation(); onClose();
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [onClose]);
  const send = (peer: PeerSession) => { if (sendScreenTo(peer)) setSent(peer.windowId); };
  const openAnother = () => { setNotice(''); void openSessionWindow('new').then(result => { if (!result.opened) setNotice(result.reason || 'The window could not be opened.'); }); };
  return (
    <section data-testid="sidebar-sessions-panel" aria-label="Open sessions" className="sessions-panel ge-side-surface bottom-3 left-[calc(100%+0.75rem)] z-[1000] flex max-h-[min(560px,calc(100vh-2rem))] w-[min(360px,calc(100vw-6.5rem))] flex-col overflow-hidden">
      <header className="flex items-center gap-3 px-4 py-4">
        <div className="flex h-9 w-9 items-center justify-center text-(--ge-accent)"><SquareStack className="h-4 w-4" aria-hidden="true" /></div>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-(--ge-ink)">Open sessions</h2>
          <p className="text-[11px] text-(--ge-ink-3)">{others.length ? `${others.length + 1} open on this device` : 'Only this session is open'}</p>
        </div>
        <button type="button" onClick={onClose} className="ge-side-button" title="Close" aria-label="Close open sessions"><X className="h-4 w-4" /></button>
      </header>
      <div className="sessions-panel-list">
        {sessions.length > 0 && <OpenSessionsList sessions={[...sessions].sort((a, b) => Number(b.here) - Number(a.here))} onOpened={onClose} extra={item => {
          const peer = together && peers.find(value => value.windowId === item.page);
          return peer && <div className="sessions-panel-peer"><small>{peer.screen || 'Launch screen'}</small><button type="button" className="ge-btn ge-btn-small" onClick={() => send(peer)} disabled={sent === peer.windowId}>{sent === peer.windowId ? 'Sent. It opens there on Open.' : 'Send this screen'}</button></div>;
        }} />}
        {!others.length && <p className="sessions-panel-empty">Open another session in its own window to work in two at once. A session that still works can go on after its window closes.</p>}
      </div>
      <footer className="sessions-panel-foot">
        <div><button type="button" onClick={openAnother}>New session window</button><button type="button" aria-pressed={together} onClick={() => setSessionsTogether(!together)}>{together ? 'Stop working together' : 'Work together'}</button></div>
        {notice && <p role="alert">{notice}</p>}
        <p>{together ? 'Sessions can send each other a screen.' : 'Work together lets sessions send each other a screen.'} Saved research is in Unified Memory for every session either way.</p>
      </footer>
    </section>
  );
}
