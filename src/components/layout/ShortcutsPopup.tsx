import React, { useState } from 'react';
import { launchEntityEditor } from '../../features/unified-memory/runtime/openEntityEditor';
import { useAppStore } from '../../store/useAppStore';
import { Link } from 'react-router-dom';
import {
  X, Plus, ChevronLeft, ExternalLink, Box, Trophy, ChartCandlestick, Database, History, ShieldCheck, SquarePlus,
} from 'lucide-react';
import { SIDEBAR_PRESENTATION_SECTIONS } from '../../platform/featurePresentationRegistry';
import { useConnectorApprovalAccess } from './ConnectorApprovalAccess';

interface ShortcutsPopupProps {
  onClose: () => void;
  isSidebarCollapsed?: boolean;
}

// Shortcuts use the same names and icons as the sidebar, plus a few sub-views.
const sidebarRoutes = SIDEBAR_PRESENTATION_SECTIONS.flatMap(section => section.items)
  .map(item => ({ name: item.name, path: item.path, icon: item.path }));
const availableRoutes = [
  ...sidebarRoutes,
  { name: 'Sports', path: '/dashboard/sports', icon: 'Trophy' },
  { name: 'Stock Desk', path: '/dashboard/alco', icon: 'ChartCandlestick' },
  { name: 'Entity Catalog', path: '/dashboard/database', icon: 'Database' },
  { name: 'Timeline', path: '/dashboard/timeline', icon: 'Clock' },
];

const MAX_SHORTCUTS = 8;

const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
  ...Object.fromEntries(SIDEBAR_PRESENTATION_SECTIONS.flatMap(section => section.items).map(item => [item.path, item.icon])),
  Trophy,
  ChartCandlestick,
  Database,
  Clock: History,
};
// Older saved shortcuts stored an icon name; their route decides the icon now.
const iconFor = (shortcut: { path: string; icon: string }) => iconMap[shortcut.path] || iconMap[shortcut.icon] || Box;

export default function ShortcutsPopup({ onClose, isSidebarCollapsed = false }: ShortcutsPopupProps) {
  const connectorApprovals = useConnectorApprovalAccess();
  const shortcuts = useAppStore(state => state.shortcuts);
  const removeShortcut = useAppStore(state => state.removeShortcut);
  const addShortcut = useAppStore(state => state.addShortcut);
  const [isEditing, setIsEditing] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const normalizedShortcuts = shortcuts.map((shortcut) => {
    const currentRoute = availableRoutes.find((route) => route.path === shortcut.path);
    return currentRoute ? { ...shortcut, name: currentRoute.name, icon: currentRoute.icon } : shortcut;
  });

  const renderIcon = (shortcut: { path: string; icon: string }) => {
    const IconComponent = iconFor(shortcut);
    return <IconComponent className="h-[18px] w-[18px]" />;
  };

  const handleClose = () => {
    setIsEditing(false);
    setIsAdding(false);
    onClose();
  };

  return (
        <div
          style={{ background: 'var(--ge-popover)', ...(isSidebarCollapsed ? { boxShadow: 'var(--ge-tip-depth)' } : {}) }}
          className={`liquid-app-scope absolute bottom-[calc(100%+0.75rem)] z-[80] flex max-h-[min(520px,calc(100vh-13rem))] flex-col overflow-hidden border border-(--ge-sidebar-control-border) shadow-(--ge-menu-depth) ${isSidebarCollapsed ? 'left-1 right-1 rounded-[20px]' : 'left-2 right-2 rounded-[22px]'}`}
        >
            {(!isSidebarCollapsed || isAdding) && <div className={`flex shrink-0 items-center border-b border-(--ge-hair) ${isSidebarCollapsed ? 'justify-center p-2' : 'justify-between py-2 pl-4 pr-2'}`}>
              {isAdding ? (
                <button 
                  onClick={() => setIsAdding(false)}
                  className="flex items-center gap-1 rounded-lg py-1 pr-2 text-xs font-semibold text-(--ge-ink-3) transition-colors hover:text-(--ge-accent)"
                  aria-label="Back to shortcuts"
                >
                  <ChevronLeft className="w-4 h-4" /> {!isSidebarCollapsed && 'Back'}
                </button>
              ) : (
                <h4 className={`font-semibold text-(--ge-ink-2) ${isSidebarCollapsed ? 'sr-only' : 'text-[13px]'}`}>Shortcuts</h4>
              )}
              
              {!isAdding && !isSidebarCollapsed && (
                <button 
                  onClick={() => setIsEditing(!isEditing)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${isEditing ? '[background:var(--ge-sidebar-selection)] text-(--ge-sel-ink)' : 'text-(--ge-ink-3) hover:bg-white/[0.06] hover:text-(--ge-ink-2)'}`}
                  aria-label={isEditing ? 'Finish editing shortcuts' : 'Edit shortcuts'}
                >
                  {isEditing ? 'Done' : 'Edit'}
                </button>
              )}
            </div>}

            <div className={`custom-scrollbar flex-1 overflow-y-auto ${isSidebarCollapsed ? 'p-1' : 'p-2'}`}>
              {isAdding ? (
                <div className="space-y-0.5">
                  {availableRoutes
                    .filter(route => !shortcuts.some(s => s.path === route.path))
                    .map(route => (
                      <button
                        key={route.path}
                        onClick={() => {
                          addShortcut(route);
                          setIsAdding(false);
                        }}
                        className={`flex w-full items-center text-left text-(--ge-ink-2) transition-colors hover:bg-white/[0.06] hover:text-(--ge-accent) ${isSidebarCollapsed ? 'justify-center rounded-xl p-2' : 'gap-3 rounded-xl px-2.5 py-2'}`}
                      >
                        <div className="shrink-0 text-(--ge-ink-3)">
                          {renderIcon(route)}
                        </div>
                        {!isSidebarCollapsed && <span className="break-words text-sm font-medium">{route.name}</span>}
                      </button>
                    ))}
                </div>
              ) : (
                <div className="space-y-0.5">
                  {normalizedShortcuts.map((shortcut) => (
                    <div key={shortcut.id} className="relative group">
                      <div className={`flex items-center rounded-xl transition-colors ${
                          isEditing ? 'opacity-50 pointer-events-none' : 'hover:bg-white/[0.06] group-hover:bg-white/[0.06]'
                        }`}>
                        <Link
                          to={shortcut.path}
                          onClick={(e) => {
                            if (!isEditing) {
                              const type = shortcut.path === '/dashboard' ? 'dashboard' : shortcut.path.replace('/dashboard/', '');
                              const existingWindow = useAppStore.getState().windows.find(w => w.type === type);
                              if (existingWindow) {
                                useAppStore.getState().closeWindow(existingWindow.id);
                              }
                              handleClose();
                            } else {
                              e.preventDefault();
                            }
                          }}
                          className={`flex min-w-0 flex-1 items-center text-(--ge-ink-2) hover:text-(--ge-accent) ${isSidebarCollapsed ? 'justify-center p-2.5' : 'gap-3 px-2.5 py-2'}`}
                        >
                          <div className="shrink-0 text-(--ge-ink-3)">
                            {renderIcon(shortcut)}
                          </div>
                          {!isSidebarCollapsed && <span className="break-words text-sm font-medium">{shortcut.name}</span>}
                        </Link>
                        {!isEditing && (
                          <button
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              const type = shortcut.path === '/dashboard' ? 'dashboard' : shortcut.path.replace('/dashboard/', '');
                              useAppStore.getState().openWindow(type, shortcut.name);
                              handleClose();
                            }}
                            className={`mr-1 rounded-lg p-1.5 text-(--ge-ink-3) opacity-0 transition-colors hover:bg-white/[0.06] hover:text-(--ge-accent) focus-visible:opacity-100 group-hover:opacity-100 ${isSidebarCollapsed ? 'hidden' : ''}`}
                            title="Open in a window"
                            aria-label={`Open ${shortcut.name} in a window`}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      
                      {isEditing && (
                        <button
                          onClick={() => removeShortcut(shortcut.id)}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-(--ge-ink-3) transition-colors hover:bg-red-500/15 hover:text-red-300"
                          aria-label={`Remove ${shortcut.name} shortcut`}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}

                  {shortcuts.length === 0 && !isEditing && (
                    <div className="p-4 text-center text-xs text-(--ge-ink-3)">
                      {isSidebarCollapsed ? '—' : 'No shortcuts yet. Choose Edit to add some.'}
                    </div>
                  )}

                  {isEditing && shortcuts.length < MAX_SHORTCUTS && (
                    <button
                      onClick={() => setIsAdding(true)}
                      className={`mt-1 flex w-full items-center justify-center gap-2 border border-dashed border-(--ge-sidebar-control-border) text-[13px] text-(--ge-ink-3) transition-colors hover:border-(--ge-hair) hover:text-(--ge-ink-2) ${isSidebarCollapsed ? 'rounded-xl p-2.5' : 'rounded-xl p-2.5'}`}
                    >
                      <Plus className="w-4 h-4" />
                      {!isSidebarCollapsed && 'Add shortcut'}
                    </button>
                  )}
                  
                  {!isEditing && (
                    <div className="mt-1.5 space-y-0.5 border-t border-(--ge-hair) pt-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          handleClose();
                          connectorApprovals.open();
                        }}
                        aria-label="Open connector approvals"
                        aria-haspopup="dialog"
                        className={`flex w-full items-center text-left text-(--ge-ink-2) transition-colors hover:bg-white/[0.06] hover:text-(--ge-accent) ${isSidebarCollapsed ? 'justify-center rounded-xl p-2.5' : 'gap-3 rounded-xl px-2.5 py-2'}`}
                        title="Connector approvals"
                      >
                        <ShieldCheck className="h-[18px] w-[18px] shrink-0 text-(--ge-ink-3)" aria-hidden="true" />
                        {!isSidebarCollapsed && <span className="break-words text-sm font-medium">Approvals</span>}
                      </button>
                      <button
                        onClick={() => {
                          launchEntityEditor({from:'sidebar'});
                          handleClose();
                        }}
                        className={`flex w-full items-center text-left text-(--ge-ink-2) transition-colors hover:bg-white/[0.06] hover:text-(--ge-accent) ${isSidebarCollapsed ? 'justify-center rounded-xl p-2.5' : 'gap-3 rounded-xl px-2.5 py-2'}`}
                        title="Add record"
                        aria-label="Add record"
                      >
                        <SquarePlus className="h-[18px] w-[18px] shrink-0 text-(--ge-ink-3)" aria-hidden="true" />
                        {!isSidebarCollapsed && <span className="break-words text-sm font-medium">Add record</span>}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
        </div>
  );
}
