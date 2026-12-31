import React, { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

/** Says that the connection is away, for as long as it is. Saved work needs none. */
export default function OfflineNotice() {
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  useEffect(() => {
    const changed = () => setOffline(navigator.onLine === false);
    window.addEventListener('online', changed); window.addEventListener('offline', changed);
    return () => { window.removeEventListener('online', changed); window.removeEventListener('offline', changed); };
  }, []);
  if (!offline) return null;
  return <div role="status" className="pointer-events-none fixed bottom-4 left-1/2 z-[9000] flex -translate-x-1/2 items-center gap-2 rounded-full border border-[color:var(--ge-sidebar-control-border)] px-4 py-2 text-xs text-(--ge-ink-2) [background:var(--ge-sidebar-card,#071522)]">
    <WifiOff size={14} aria-hidden="true" />No internet. Saved work is here; live data returns with the connection.
  </div>;
}
