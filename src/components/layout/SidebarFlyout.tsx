import React from 'react';
import { CLOSE_MS } from '../../platform/windowMotion';
import './sidebarFlyout.css';

/** A panel beside the sidebar. It stays for its closing motion, then leaves; while leaving it takes no input and is not
 * announced. Focus and dismissal stay with the panel itself. */
export default function SidebarFlyout({ open, from = 'side', children }: { open: boolean; from?: 'side' | 'below'; children: () => React.ReactNode }) {
  const [present, setPresent] = React.useState(open);
  if (open && !present) setPresent(true);
  React.useEffect(() => {
    if (open || !present) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setPresent(false); return; }
    const timer = window.setTimeout(() => setPresent(false), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [open, present]);
  if (!open && !present) return null;
  return <div className="sidebar-flyout" data-from={from} data-state={open ? 'open' : 'closing'} aria-hidden={open ? undefined : true} inert={!open}>{children()}</div>;
}
