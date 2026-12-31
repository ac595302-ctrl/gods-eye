import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAppStore } from '../../store/useAppStore';
import { dismissSentScreen, noteSessionScreen, startSessionLink, useSentScreens, useSessionsTogether } from './sessionLink';
import './sessionLink.css';

/**
 * Opens the link between open sessions while "Open sessions work together" is on, tells the others which screen this
 * session shows, and offers screens they send. A sent screen opens only on Open; a screen change that would stop running
 * work here still asks first.
 */
export default function SessionLinkHost() {
  const on = useSessionsTogether();
  const location = useLocation();
  useEffect(() => { if (on) noteSessionScreen(location.pathname + location.search); }, [on, location.pathname, location.search]);
  useEffect(() => (on ? startSessionLink() : undefined), [on]);
  return on ? <SentScreens /> : null;
}

function SentScreens() {
  const sent = useSentScreens(), navigate = useNavigate();
  if (!sent.length) return null;
  return (
    <div className="session-sent" role="region" aria-label="Sent from other sessions">
      {sent.map(item => (
        <section key={item.id} className="session-sent-card" aria-label={`${item.fromName} sent ${item.title}`}>
          <p><strong>{item.fromName}</strong> sent {item.title}</p>
          <div>
            <button type="button" className="session-sent-open" onClick={() => {
              dismissSentScreen(item.id);
              // A handed-on record opens in its window here; a screen opens as this session's screen.
              if (item.launch) useAppStore.getState().openWindow(item.launch.type, item.launch.title, item.launch.data, item.launch.size);
              else navigate(item.route);
            }}>Open</button>
            <button type="button" onClick={() => dismissSentScreen(item.id)}>Dismiss</button>
          </div>
        </section>
      ))}
    </div>
  );
}
