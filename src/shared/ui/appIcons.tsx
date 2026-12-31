import { forwardRef, type ReactNode } from 'react';
import type { LucideIcon, LucideProps } from 'lucide-react';

/** The app's own navigation icons (owner, 18 Dec 2026: "I like the thinner ones"; Command Center takes the "Panes"
 * mark). Each is drawn on a 20-unit grid with a 1.4 line and round ends, and a few carry one filled dot as an accent.
 * They take the same props as the icon library's components, so the sidebar, the window dock, pop-out title bars and
 * the shortcuts list use them without a change. */
function appIcon(name: string, body: ReactNode): LucideIcon {
  const Icon = forwardRef<SVGSVGElement, LucideProps>(function AppIcon({ size = 20, strokeWidth = 1.4, color = 'currentColor', absoluteStrokeWidth: _absolute, className, children, ...rest }, ref) {
    return (
      <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className ? `app-icon ${className}` : 'app-icon'} data-icon={name} {...rest}>
        {body}
        {children}
      </svg>
    );
  });
  Icon.displayName = `AppIcon(${name})`;
  return Icon as unknown as LucideIcon;
}
const dot = { fill: 'currentColor', stroke: 'none' } as const;

// Features, in the sidebar's order.
export const IconCommand = appIcon('command', <><rect x="3" y="3.2" width="7.6" height="13.6" rx="2.1"/><rect x="13" y="3.2" width="4" height="5.4" rx="1.6"/><rect x="13" y="11.4" width="4" height="5.4" rx="1.6"/></>);
export const IconNeural = appIcon('neural', <><circle cx="4.8" cy="6.3" r="2"/><circle cx="15.2" cy="5" r="2"/><circle cx="10.7" cy="15" r="2.25" {...dot}/><path d="M6.8 6l6.4-.75M5.9 8l3.5 5.1M14.4 6.85l-2.6 6.1"/></>);
export const IconWorld = appIcon('world', <><circle cx="10" cy="10" r="5.1"/><ellipse cx="10" cy="10" rx="8.5" ry="3" transform="rotate(-24 10 10)"/><circle cx="16.75" cy="5.7" r="1.15" {...dot}/></>);
export const IconFeed = appIcon('feed', <><rect x="2.8" y="3.6" width="6.2" height="5.6" rx="1.1"/><path d="M11.6 4.5h5.6M11.6 8.3h3.8M2.8 12.5h14.4M2.8 16.1h9.4"/></>);
export const IconAlerts = appIcon('alerts', <><path d="M4.4 14.1a5.6 5.6 0 0 1 11.2 0M2.7 14.1h14.6M10 8.5V6.3M8.2 17h3.6"/><circle cx="10" cy="4.7" r="1.25" {...dot}/></>);
export const IconSearch = appIcon('search', <><circle cx="8.9" cy="8.9" r="5.6"/><path d="M13.1 13.1l4.1 4.1M6.2 8.3a2.8 2.8 0 0 1 2.1-2.1"/></>);
export const IconLens = appIcon('lens', <><circle cx="10" cy="10" r="7.6"/><path d="M11.75 6.95l4.35 7.55M8.25 6.95h8.7M6.5 10l4.35-7.55M8.25 13.05L3.9 5.5M11.75 13.05h-8.7M13.5 10l-4.35 7.55"/></>);
export const IconPredictions = appIcon('predictions', <><circle cx="3.7" cy="10" r="1.45" {...dot}/><path d="M5.8 9.1L17 4.1M5.8 10.9L17 15.9"/><path d="M7 10h2.4M11.3 10h2.4M15.6 10H17"/></>);
export const IconAnalytics = appIcon('analytics', <><path d="M3 3.2v13.8h14.2"/><path d="M5.9 13.6c2.3-.3 3-3.9 5.1-4.5 1.9-.5 2.6 1.4 4.3-3.4"/><circle cx="15.7" cy="4.6" r="1.25" {...dot}/></>);
export const IconReport = appIcon('report', <><path d="M5 2.8h6.6l4 4v10.4H5z"/><path d="M11.4 2.8V7h4.2M7.6 10.6h5M7.6 13.6h3.2"/></>);
export const IconFiles = appIcon('files', <><rect x="6.3" y="2.8" width="10.4" height="11.6" rx="1.7"/><path d="M3.5 6.5v9a1.7 1.7 0 0 0 1.7 1.7h7.9"/></>);
export const IconNotepad = appIcon('notepad', <><path d="M3.4 16.6l.8-3.5 9.3-9.3a1.75 1.75 0 0 1 2.5 0l.3.3a1.75 1.75 0 0 1 0 2.5L7 15.9z"/><path d="M11.7 5.6l2.8 2.8M11 16.6h5.8"/></>);
export const IconEcho = appIcon('echo', <path d="M3 8.7v2.6M6.5 5.7v8.6M10 3v14M13.5 6.6v6.8M17 8.7v2.6"/>);
export const IconRecycle = appIcon('recycle', <path d="M3.5 5.7h13M8 5.7V3.6h4v2.1M5.1 5.7l.8 10.2a1.3 1.3 0 0 0 1.3 1.2h5.6a1.3 1.3 0 0 0 1.3-1.2l.8-10.2M8.4 8.9v4.9M11.6 8.9v4.9"/>);
export const IconApps = appIcon('apps', <><rect x="2.6" y="6.9" width="8.6" height="6.2" rx="3.1"/><rect x="8.8" y="6.9" width="8.6" height="6.2" rx="3.1"/></>);
export const IconTools = appIcon('tools', <><circle cx="10" cy="4.1" r="1.55"/><path d="M9.3 5.5L5.2 16.7M10.7 5.5l4.1 11.2M4.5 12.4a7.6 7.6 0 0 0 11 0"/></>);

// The sidebar's own actions.
export const IconPlus = appIcon('plus', <path d="M10 4.2v11.6M4.2 10h11.6"/>);
export const IconInvestigations = appIcon('investigations', <><path d="M2.8 5.4a1.6 1.6 0 0 1 1.6-1.6h3.4l1.8 2h6a1.6 1.6 0 0 1 1.6 1.6v7.2a1.6 1.6 0 0 1-1.6 1.6H4.4a1.6 1.6 0 0 1-1.6-1.6z"/><circle cx="9.7" cy="10.7" r="1.9"/><path d="M11.1 12.1l1.6 1.6"/></>);
export const IconWindows = appIcon('windows', <><rect x="3" y="3.4" width="6" height="5" rx="1.4"/><rect x="11" y="3.4" width="6" height="5" rx="1.4"/><rect x="3" y="11.6" width="6" height="5" rx="1.4"/><rect x="11" y="11.6" width="6" height="5" rx="1.4" {...dot}/></>);
export const IconSessions = appIcon('sessions', <><rect x="6.4" y="6.4" width="10.4" height="10.4" rx="2"/><path d="M4.3 13.4a1.6 1.6 0 0 1-1.1-1.5V4.8a1.6 1.6 0 0 1 1.6-1.6h7.1a1.6 1.6 0 0 1 1.5 1.1"/></>);
export const IconSettings = appIcon('settings', <><path d="M3 6.5h7.2M13.8 6.5H17M3 13.5h3.2M9.8 13.5H17"/><circle cx="12" cy="6.5" r="1.8"/><circle cx="8" cy="13.5" r="1.8"/></>);
export const IconEye = appIcon('eye', <><path d="M2.2 10s2.9-5 7.8-5 7.8 5 7.8 5-2.9 5-7.8 5-7.8-5-7.8-5z"/><circle cx="10" cy="10" r="2.2"/></>);
export const IconEyeOff = appIcon('eye-off', <><path d="M8.2 5.2A8 8 0 0 1 10 5c4.9 0 7.8 5 7.8 5a13 13 0 0 1-1.9 2.4M13.4 14.2A7.4 7.4 0 0 1 10 15c-4.9 0-7.8-5-7.8-5a13.2 13.2 0 0 1 3.5-3.6"/><path d="M8.4 8.5a2.2 2.2 0 0 0 3.1 3.1M3.4 3.4l13.2 13.2"/></>);
export const IconPanelClose = appIcon('panel-close', <><rect x="3" y="3.6" width="14" height="12.8" rx="2.4"/><path d="M8 3.6v12.8M13.6 8.1 11.7 10l1.9 1.9"/></>);
export const IconPanelOpen = appIcon('panel-open', <><rect x="3" y="3.6" width="14" height="12.8" rx="2.4"/><path d="M8 3.6v12.8M11.7 8.1l1.9 1.9-1.9 1.9"/></>);

// Look-up tools (Tactical Tools).
export const IconGlobe = appIcon('globe', <><circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3c2.4 2.2 2.4 11.8 0 14M10 3c-2.4 2.2-2.4 11.8 0 14"/></>);
export const IconServer = appIcon('server', <><rect x="3.2" y="3.6" width="13.6" height="5.2" rx="1.4"/><rect x="3.2" y="11.2" width="13.6" height="5.2" rx="1.4"/><path d="M6 6.2h.01M6 13.8h.01"/></>);
export const IconHistory = appIcon('history', <path d="M3.4 10a6.6 6.6 0 1 0 2-4.7M3.2 3.6v3h3M10 6.4V10l2.4 1.6"/>);
export const IconAt = appIcon('at', <><circle cx="10" cy="10" r="2.9"/><path d="M12.9 7.4v3.4a1.9 1.9 0 0 0 3.8 0V10a6.7 6.7 0 1 0-2.6 5.3"/></>);
export const IconCompany = appIcon('company', <path d="M3.4 16.8V6.2l6-2.6v13.2M9.4 8.4l7.2 2v6.4M2.4 16.8h15.2M6 8.4h.9M6 11.4h.9M12.6 12.8h1"/>);
export const IconWallet = appIcon('wallet', <><path d="M3 6.2a1.8 1.8 0 0 1 1.8-1.8h9.4v2.4M3 6.2v8a1.8 1.8 0 0 0 1.8 1.8h10.4a1.8 1.8 0 0 0 1.8-1.8V8.6a1.8 1.8 0 0 0-1.8-1.8H4.8A1.8 1.8 0 0 1 3 6.2z"/><circle cx="13.6" cy="11.3" r="1" {...dot}/></>);
export const IconMail = appIcon('mail', <><rect x="2.8" y="4.4" width="14.4" height="11.2" rx="1.8"/><path d="M3.2 5.6L10 10.8l6.8-5.2"/></>);
export const IconSun = appIcon('sun', <><circle cx="10" cy="10" r="3.1"/><path d="M10 2.6v1.8M10 15.6v1.8M2.6 10h1.8M15.6 10h1.8M4.8 4.8L6 6M14 14l1.2 1.2M4.8 15.2L6 14M14 6l1.2-1.2"/></>);
export const IconDirectory = appIcon('directory', <><circle cx="10" cy="10" r="7"/><path d="M12.9 7.1l-1.5 4.3-4.3 1.5 1.5-4.3z"/></>);
