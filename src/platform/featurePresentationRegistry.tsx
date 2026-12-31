import type { LucideIcon } from 'lucide-react';
import {
  BookOpen,
  ChartCandlestick,
  Database,
  History,
  Mail,
  PanelsTopLeft,
  Settings,
  Trophy,
  SquarePlus,
} from 'lucide-react';
import {
  IconAlerts, IconAnalytics, IconApps, IconCommand, IconEcho, IconFeed, IconFiles, IconLens, IconNeural, IconNotepad,
  IconPredictions, IconRecycle, IconReport, IconSearch, IconTools, IconWorld,
} from '../shared/ui/appIcons';
import { normalizeWindowAppId } from '../constants/windowAppIds';

export interface SidebarPresentationItem {
  featureId: string;
  name: string;
  icon: LucideIcon;
  path: string;
}

export interface SidebarPresentationSection {
  title: string;
  items: SidebarPresentationItem[];
}

const item = (featureId: string, name: string, path: string, icon: LucideIcon): SidebarPresentationItem => (
  { featureId, name, icon, path }
);

// Grouped by task (owner, 7 Dec 2026): the order only; the sidebar shows no group titles. Reversible by reordering.
export const SIDEBAR_PRESENTATION_SECTIONS: readonly SidebarPresentationSection[] = Object.freeze([
  { title: 'HOME', items: [item('command-center', 'Command Center', '/dashboard', IconCommand)] },
  { title: 'MAPS', items: [item('neural-map', 'Neural Map', '/dashboard/neural-map', IconNeural), item('world-map', 'World Map', '/dashboard/world-map', IconWorld)] },
  { title: 'MONITOR', items: [item('global-feed', 'Global Feed', '/dashboard/global-feed', IconFeed), item('alerts', 'Alerts', '/dashboard/alerts', IconAlerts)] },
  { title: 'RESEARCH', items: [item('intel-search', 'Intel Search', '/dashboard/intel-search', IconSearch), item('lens', 'Lens', '/dashboard/lens', IconLens), item('predictions', 'Predictions', '/dashboard/predictions', IconPredictions)] },
  { title: 'DATA & REPORTS', items: [item('analytics', 'Analytics', '/dashboard/analytics', IconAnalytics), item('report-studio', 'Report Studio', '/dashboard/report-studio', IconReport)] },
  { title: 'LIBRARY', items: [item('files', 'Unified Files', '/dashboard/files', IconFiles), item('notepad', 'Notepad', '/dashboard/notepad', IconNotepad), item('echo', 'Echo Memos', '/dashboard/echo', IconEcho), item('recycle-bin', 'Recycle Bin', '/dashboard/recycle-bin', IconRecycle)] },
  { title: 'CONNECT & AUTOMATE', items: [item('flash-wire', 'External Apps', '/dashboard/flash-wire', IconApps), item('tools', 'Tactical Tools', '/dashboard/tools', IconTools)] },
]);

// Minimized windows use the exact sidebar icon for sidebar destinations.
// Additional modal/compatibility hosts keep their own recognizable identity.
const windowIcons: Readonly<Record<string, LucideIcon>> = Object.freeze({
  ...Object.fromEntries(SIDEBAR_PRESENTATION_SECTIONS.flatMap(section => section.items.map(entry => [
    entry.path === '/dashboard' ? 'dashboard' : entry.path.replace('/dashboard/', ''), entry.icon,
  ]))),
  reader: BookOpen,
  'gmail-reader': Mail,
  settings: Settings,
  database: Database,
  timeline: History,
  alco: ChartCandlestick,
  terminal: ChartCandlestick,
  sports: Trophy,
  'add-entity': SquarePlus,
});

export function getWindowIcon(type: string): LucideIcon {
  return windowIcons[normalizeWindowAppId(type)] || PanelsTopLeft;
}

export interface ModelLaunchTarget {
  featureId: string;
  id: string;
  title: string;
  aliases: string[];
  size: { width: number; height: number };
}

export const MODEL_LAUNCH_TARGETS: readonly ModelLaunchTarget[] = Object.freeze([
  { featureId: 'command-center', id: 'dashboard', title: 'Command Center', aliases: ['command', 'command center', 'dashboard', 'home'], size: { width: 1120, height: 760 } },
  { featureId: 'neural-map', id: 'neural-map', title: 'Neural Map', aliases: ['unified memory', 'neural', 'neural map', 'graph', 'entity graph', 'entity catalog'], size: { width: 1120, height: 760 } },
  { featureId: 'world-map', id: 'world-map', title: 'World Map', aliases: ['world', 'world map', 'map', 'geo', 'geolocation'], size: { width: 1120, height: 760 } },
  { featureId: 'intel-search', id: 'intel-search', title: 'Intel Search', aliases: ['intel', 'intel search', 'search', 'investigation'], size: { width: 1180, height: 760 } },
  { featureId: 'global-feed', id: 'global-feed', title: 'Global Feed', aliases: ['global feed', 'news', 'feed', 'coverage lens', 'timeline', 'chronology', 'finance feed', 'stock desk'], size: { width: 1180, height: 760 } },
  { featureId: 'analytics', id: 'analytics', title: 'Analytics', aliases: ['analytics', 'analysis', 'reports'], size: { width: 1100, height: 720 } },
  { featureId: 'flash-wire', id: 'flash-wire', title: 'External Apps', aliases: ['external apps', 'connectors', 'sources', 'social sources', 'mcp', 'flash', 'flash wire', 'wire', 'events'], size: { width: 1100, height: 720 } },
  { featureId: 'market-terminal', id: 'alco', title: 'Global Feed · Stock Desk', aliases: ['stock desk', 'market terminal', 'alco', '$alco', 'terminal', 'markets', 'finance'], size: { width: 1180, height: 760 } },
  { featureId: 'sports', id: 'sports', title: 'Global Feed · Sports', aliases: ['sports', 'sports command', 'global feed sports', 'sports feed'], size: { width: 1180, height: 760 } },
  { featureId: 'tools', id: 'tools', title: 'Tactical Tools', aliases: ['tools', 'scene creator', 'automation creator', 'automation', 'scenes'], size: { width: 1180, height: 760 } },
  { featureId: 'notepad', id: 'notepad', title: 'Notepad', aliases: ['notepad', 'notes'], size: { width: 960, height: 700 } },
  { featureId: 'database', id: 'database', title: 'Unified Memory · Entity Catalog', aliases: ['database', 'entities', 'entity database', 'entity catalog'], size: { width: 1120, height: 760 } },
  { featureId: 'files', id: 'files', title: 'Unified Files', aliases: ['files', 'unified files', 'archive'], size: { width: 980, height: 680 } },
  { featureId: 'timeline', id: 'timeline', title: 'Global Feed · Timeline', aliases: ['timeline compatibility'], size: { width: 1180, height: 760 } },
  { featureId: 'report-studio', id: 'report-studio', title: 'Report Studio', aliases: ['report studio', 'dossier', 'dossier builder', 'brief', 'report'], size: { width: 1100, height: 740 } },
  { featureId: 'lens', id: 'lens', title: 'Lens', aliases: ['lens', 'picture', 'image search', 'reverse image search', 'look up picture', 'biometric'], size: { width: 1240, height: 820 } },
  { featureId: 'echo', id: 'echo', title: 'Echo Memos', aliases: ['echo', 'audio memo', 'voice memo'], size: { width: 980, height: 680 } },
  { featureId: 'add-entity', id: 'add-entity', title: 'Add Entity', aliases: ['add entity', 'new entity', 'create entity'], size: { width: 760, height: 620 } },
  { featureId: 'reader', id: 'reader', title: 'Article Reader', aliases: ['reader', 'read source', 'source reader'], size: { width: 1000, height: 700 } },
]);
