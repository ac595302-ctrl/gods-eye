import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { createFeatureViewport, FeatureViewportContext } from '../../platform/FeatureViewport';
import { fitWindowToViewport, tileWindowToViewport, titleStripHeight, windowArea } from '../../platform/windowGeometry';
import { browserGeometryEnvironment, createPointerGeometrySession } from '../../platform/pointerGeometrySession';
import { windowInteractionFrame, windowSnapAt, type WindowFrame } from '../../platform/windowInteractionGeometry';
import { currentWindowTitle } from '../../platform/featureCompatibility';
import { closeWindowSmoothly } from '../../platform/windowMotion';
import { canOpenSeparateFeatureWindow, canPopOut, openSeparateFeatureWindow, popOutWindow } from '../../platform/windows/popOut';
import { OwnerWindowContext } from '../../platform/windows/ownerWindow';
import { askBeforeStopping } from '../../platform/sessions/runningWork';
import { prepareFeatureHostTransition } from '../../platform/windowLeaveGuard';
import { WindowGlyph } from '../../shared/ui/WindowGlyph';

interface WindowBaseProps {
  windowId: string;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  keepMountedWhileMinimized?: boolean;
  title?: string;
}

function TrafficLightButton({
  ariaLabel,
  swatchClass,
  glyphClass,
  glyph,
  onClick,
}: {
  ariaLabel: string;
  swatchClass: string;
  glyphClass: string;
  glyph: string;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      className="group relative z-[60] flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-0 bg-transparent p-0 cursor-pointer"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onClick}
    >
      <span className={`flex h-3 w-3 items-center justify-center rounded-full transition-colors ${swatchClass}`}>
        <span className={`opacity-0 group-hover:opacity-100 text-[11px] font-bold leading-none ${glyphClass}`}>{glyph}</span>
      </span>
    </button>
  );
}

export default function WindowBase({ windowId, children, className = '', contentClassName = '', title, keepMountedWhileMinimized }: WindowBaseProps) {
  const windowState = useAppStore(state => state.windows.find(w => w.id === windowId));
  const closeWindow = useAppStore(state => state.closeWindow);
  const minimizeWindow = useAppStore(state => state.minimizeWindow);
  const maximizeWindow = useAppStore(state => state.maximizeWindow);
  const restoreWindow = useAppStore(state => state.restoreWindow);
  const focusWindow = useAppStore(state => state.focusWindow);
  const updateWindow = useAppStore(state => state.updateWindow);

  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState<string | null>(null);
  // Open in its own window: a browser may refuse a new window; say so for a moment.
  const [popOutFailed, setPopOutFailed] = useState('');
  const openingSeparateFeature = useRef(false);
  useEffect(() => { if (!popOutFailed) return; const timer = window.setTimeout(() => setPopOutFailed(''), 4000); return () => window.clearTimeout(timer); }, [popOutFailed]);
  const [localPos, setLocalPos] = useState(() => windowState?.position || { x: 0, y: 0 });
  const [localSize, setLocalSize] = useState<{ width: number | string; height: number | string }>(() => windowState?.size || { width: 800, height: 600 });
  const [snapPreview, setSnapPreview] = useState<any>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const geometryOwner = useRef<{ dispose(notify?: boolean): void } | null>(null);
  const selectionRelease = useRef<(() => void) | null>(null);
  const localPosRef = useRef(localPos);
  const localSizeRef = useRef(localSize);
  const snapPreviewRef = useRef<any>(null);
  const titleId = React.useId();
  const [featureViewport] = useState(() => createFeatureViewport(typeof localSize.width === 'number' ? localSize.width : null));
  useLayoutEffect(() => { featureViewport.update(typeof localSize.width === 'number' ? localSize.width : null); }, [featureViewport, localSize.width]);

  const isActive = useAppStore(state => state.activeWindowId === windowId);
  // Privacy hides every window but Settings, where it can be read what is switched on.
  const isPrivate = useAppStore(state => state.privacyBlur) && windowState?.type !== 'settings';

  useEffect(() => {
    if (!windowState || windowState.detached || windowState.isMaximized || isDragging || isResizing) return;
    const fit = () => {
      if (typeof windowState.size.width !== 'number' || typeof windowState.size.height !== 'number') return;
      const viewport=windowArea();
      const next = windowState.snapPosition==='left'||windowState.snapPosition==='right'?tileWindowToViewport(windowState.snapPosition,viewport):fitWindowToViewport({ position: windowState.position, size: {
        width: windowState.size.width, height: windowState.size.height,
      } }, viewport);
      if (next.position.x !== windowState.position.x || next.position.y !== windowState.position.y
        || next.size.width !== windowState.size.width || next.size.height !== windowState.size.height) {
        updateWindow(windowId, next);
      }
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [windowState?.position, windowState?.size, windowState?.isMaximized, windowState?.snapPosition, windowState?.detached, isDragging, isResizing, windowId, updateWindow]);

  useEffect(() => {
    if (windowState && !isDragging && !isResizing) {
      localPosRef.current = windowState.position;
      localSizeRef.current = windowState.size;
      setLocalPos(windowState.position);
      setLocalSize(windowState.size);
    }
  }, [windowState?.position, windowState?.size, isDragging, isResizing]);

  const applyGeometry = (position: {x:number;y:number}, size: {width:number|string;height:number|string}) => {
    const node = rootRef.current;
    if (!node) return;
    node.style.transform = 'translate3d(' + position.x + 'px, ' + position.y + 'px, 0)';
    node.style.width = typeof size.width === 'number' ? size.width + 'px' : size.width;
    node.style.height = typeof size.height === 'number' ? size.height + 'px' : size.height;
    featureViewport.update(typeof size.width === 'number' ? size.width : null);
  };

  useEffect(() => {
    if (!windowState || windowState.isMinimized || windowState.isMaximized) geometryOwner.current?.dispose(true);
  }, [!!windowState, windowState?.isMinimized, windowState?.isMaximized]);
  useEffect(() => () => {
    geometryOwner.current?.dispose();
    selectionRelease.current?.();
  }, []);

  const handlePointerDown = (e: React.PointerEvent, action: 'drag' | string) => {
    e.stopPropagation();
    if (e.button !== 0 || e.isPrimary === false) return;
    focusWindow(windowId);
    if (windowState?.isMaximized && action === 'drag') return;
    geometryOwner.current?.dispose(true);
    const originalPos = {...localPosRef.current}, originalSize = {...localSizeRef.current};
    const rect = rootRef.current?.getBoundingClientRect();
    const initial: WindowFrame = {position: originalPos, size: {
      width: rect?.width ?? (typeof originalSize.width === 'number' ? originalSize.width : window.innerWidth),
      height: rect?.height ?? (typeof originalSize.height === 'number' ? originalSize.height : window.innerHeight),
    }};
    const origin = {x:e.clientX,y:e.clientY};
    const previousSelection = document.body.style.userSelect;
    let released = false;
    selectionRelease.current = () => { if (!released) {released=true;document.body.style.userSelect=previousSelection;} };
    document.body.style.userSelect = 'none';
    if (action === 'drag') setIsDragging(true); else setIsResizing(action);
    const setPreview = (next: ReturnType<typeof windowSnapAt>) => {
      const old = snapPreviewRef.current;
      if (old === next || (old && next && old.type===next.type && old.x===next.x && old.y===next.y && old.width===next.width && old.height===next.height)) return;
      snapPreviewRef.current = next; setSnapPreview(next);
    };
    const area = windowArea(), strip = titleStripHeight();
    let liveSnap: ReturnType<typeof windowSnapAt> = null;
    let dragged=false;
    geometryOwner.current = createPointerGeometrySession({
      ...browserGeometryEnvironment(), pointerId:e.pointerId, initial,
      derive: event => {
        if(action==='drag'&&Math.hypot(event.clientX-origin.x,event.clientY-origin.y)>3)dragged=true;
        liveSnap = action === 'drag' ? windowSnapAt(event,area.width,area.height,strip) : null;
        return windowInteractionFrame(initial,origin,event,action);
      },
      preview: frame => {
        localPosRef.current = frame.position; localSizeRef.current = frame.size;
        applyGeometry(frame.position,frame.size);
        if (action === 'drag') setPreview(liveSnap);
      },
      commit: frame => {
        // Focusing a snapped title bar is not an instruction to detach its tile.
        if(action==='drag'&&!dragged){
          localPosRef.current=originalPos;localSizeRef.current=originalSize;
          applyGeometry(originalPos,originalSize);setLocalPos(originalPos);setLocalSize(originalSize);return;
        }
        setLocalPos(frame.position); setLocalSize(frame.size);
        if (action === 'drag' && liveSnap) {
          if (liveSnap.type === 'maximize') maximizeWindow(windowId);
          else updateWindow(windowId,{position:{x:liveSnap.x,y:liveSnap.y},size:{width:liveSnap.width,height:liveSnap.height},snapPosition:liveSnap.type,isMaximized:false,previousState:{position:initial.position,size:initial.size}});
        } else updateWindow(windowId,{position:frame.position,...(action==='drag'?{}:{size:frame.size}),isMaximized:false,snapPosition:null});
      },
      end: committed => {
        if (!committed) {
          localPosRef.current=originalPos;localSizeRef.current=originalSize;
          applyGeometry(originalPos,originalSize);setLocalPos(originalPos);setLocalSize(originalSize);
        }
        setIsDragging(false);setIsResizing(null);setPreview(null);
        selectionRelease.current?.();selectionRelease.current=null;
      },
    });
  };

  const movedOut = React.useContext(OwnerWindowContext);
  if (!windowState || (windowState.isMinimized && !keepMountedWhileMinimized)) return null;
  // In its own OS window the system draws the frame: a feature that brings this frame itself (the reader) gives its content only.
  if (movedOut) return <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${className} ${contentClassName}`}>{children}</div>;
  const windowTitle = currentWindowTitle(windowState.type, title ?? windowState.title);

  return (
    <>
      {!windowState.isMinimized && snapPreview && (
        <div 
          className="window-snap-preview"
          style={{
            left: snapPreview.x,
            top: `calc(var(--ge-strip, 0px) + ${snapPreview.y}px)`,
            width: snapPreview.width,
            height: snapPreview.height,
          }}
        />
      )}
      <div 
        ref={rootRef}
        role="dialog"
        inert={windowState.isMinimized}
        aria-hidden={windowState.isMinimized || undefined}
        data-window-app={windowState.type}
        data-window-id={windowId}
        aria-modal="false"
        aria-labelledby={titleId}
        className={`window-container liquid-glass fixed flex flex-col overflow-hidden ${isDragging || isResizing ? 'window-is-interacting' : ''} ${className} ${isActive ? 'is-front' : ''} ${isPrivate ? 'window-private' : ''} ${windowState.isMaximized || windowState.snapPosition ? 'rounded-none' : 'rounded-[28px]'}`}
        style={{
          left: 0,
          top: 'var(--ge-strip, 0px)',
          transform: `translate3d(${localPos.x}px, ${localPos.y}px, 0)`,
          width: localSize.width,
          // A maximized window ends above the dock.
          height: localSize.height === '100%' ? 'calc(100% - var(--ge-strip, 0px) - var(--ge-dock-room, 0px))' : localSize.height,
          display: windowState.isMinimized ? 'none' : undefined,
          zIndex: windowState.zIndex,
          willChange: isDragging || isResizing ? 'transform, width, height' : undefined,
          // A new size is there in one step. A width that grew over 140 ms laid the whole feature out again on every frame and
          // took it through its narrow forms on the way (22 Dec 2026).
          transition: isDragging || isResizing ? 'none' : 'box-shadow 120ms ease, opacity 180ms ease'
        }}
        onPointerDown={() => focusWindow(windowId)}
      >
        {/* Resize Handles. The corners are 28px so they reach inside the rounded clip; the bar's buttons sit above them. */}
        {!windowState.isMaximized && (
          <>
            <div className="absolute top-0 left-0 w-full h-2 cursor-n-resize z-50" onPointerDown={(e) => handlePointerDown(e, 'n')} />
            <div className="absolute bottom-0 left-0 w-full h-2 cursor-s-resize z-50" onPointerDown={(e) => handlePointerDown(e, 's')} />
            <div className="absolute top-0 left-0 w-2 h-full cursor-w-resize z-50" onPointerDown={(e) => handlePointerDown(e, 'w')} />
            <div className="absolute top-0 right-0 w-2 h-full cursor-e-resize z-50" onPointerDown={(e) => handlePointerDown(e, 'e')} />
            <div className="absolute top-0 left-0 w-7 h-7 cursor-nw-resize z-50" onPointerDown={(e) => handlePointerDown(e, 'nw')} />
            <div className="absolute top-0 right-0 w-7 h-7 cursor-ne-resize z-50" onPointerDown={(e) => handlePointerDown(e, 'ne')} />
            <div className="absolute bottom-0 left-0 w-7 h-7 cursor-sw-resize z-50" onPointerDown={(e) => handlePointerDown(e, 'sw')} />
            <div className="absolute bottom-0 right-0 w-7 h-7 cursor-se-resize z-50" onPointerDown={(e) => handlePointerDown(e, 'se')} />
          </>
        )}

        {/* Window Header */}
        <div 
          className="window-bar"
          onPointerDown={(e) => handlePointerDown(e, 'drag')}
          onDoubleClick={() => windowState.isMaximized ? restoreWindow(windowId, 'previous-size') : maximizeWindow(windowId)}
        >
          <div className="flex shrink-0 items-center">
            <TrafficLightButton
              ariaLabel={`Close ${windowTitle}`}
              swatchClass="bg-rose-500 group-hover:bg-rose-400"
              glyphClass="text-rose-900"
              glyph="×"
              onClick={(event) => { event.stopPropagation(); closeWindowSmoothly(windowId, closeWindow); }}
            />
            <TrafficLightButton
              ariaLabel={`Minimize ${windowTitle}`}
              swatchClass="bg-amber-500 group-hover:bg-amber-400"
              glyphClass="text-amber-900"
              glyph="−"
              onClick={(event) => { event.stopPropagation(); minimizeWindow(windowId); }}
            />
            <TrafficLightButton
              ariaLabel={`${windowState.isMaximized ? 'Restore' : 'Maximize'} ${windowTitle}`}
              swatchClass="bg-emerald-500 group-hover:bg-emerald-400"
              glyphClass="text-emerald-900"
              glyph={windowState.isMaximized ? '↙' : '↗'}
              onClick={(event) => { event.stopPropagation(); windowState.isMaximized ? restoreWindow(windowId, 'previous-size') : maximizeWindow(windowId); }}
            />
          </div>
          <div
            id={titleId}
            className="window-bar-title"
            title={windowTitle}
          >
            {windowTitle}
          </div>
          <div className="flex w-12 shrink-0 items-center justify-end">
            {canPopOut(windowState.type) && (
              <button
                type="button"
                aria-label={`Open ${windowTitle} in its own window`}
                title={popOutFailed ? 'A new window could not open here' : 'Open in its own window'}
                className="ge-window-glyph-host ge-window-popout relative z-[60] flex h-8 w-8 items-center justify-center rounded-[10px]"
                onPointerDown={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  // The feature is drawn again in the new window: work that runs only while it is shown is named first.
                  const moveOut = () => {
                    if (!prepareFeatureHostTransition(windowState.type)) return;
                    setPopOutFailed(popOutWindow(windowId) ? '' : 'A new window could not open here.');
                  };
                  if (askBeforeStopping({ kind: 'window', windowId }, `Moving ${windowTitle} to its own window`, moveOut)) moveOut();
                }}
              >
                <WindowGlyph size={15} />
              </button>
            )}
            {!isPrivate && canOpenSeparateFeatureWindow(windowState.type) && (
              <button
                type="button"
                aria-label={`Open a fresh ${windowTitle} in its own window`}
                title={`Open a fresh ${windowTitle} in another app window. This view stays open.`}
                className="ge-window-glyph-host ge-window-popout relative z-[60] flex h-8 w-8 items-center justify-center rounded-[10px]"
                onPointerDown={event => event.stopPropagation()}
                onDoubleClick={event => event.stopPropagation()}
                onClick={event => {
                  event.stopPropagation();
                  if (openingSeparateFeature.current) return;
                  openingSeparateFeature.current = true;
                  void openSeparateFeatureWindow(windowState.type).then(result => {
                    setPopOutFailed(result.opened ? '' : result.reason || 'A new window could not open here.');
                  }).finally(() => { openingSeparateFeature.current = false; });
                }}
              >
                <WindowGlyph size={15} />
              </button>
            )}
            {popOutFailed && <span role="status" className="absolute right-3 top-11 z-50 rounded-lg border border-cyan-200/15 bg-[#071624] px-2.5 py-1.5 text-[11px] normal-case tracking-normal text-slate-200 shadow-lg" style={{ maxWidth: 'calc(100% - 24px)' }}>{popOutFailed}</span>}
          </div>
        </div>
        
        {/* Window Content. The body is the frame for a feature's own dialogs (featureWindow.css): they stay under the bar. */}
        <div className="window-body">
          <div style={{ containerType: 'inline-size', containerName: 'feature-window' }} className={`ge-quiet liquid-app-scope min-h-0 min-w-0 flex-1 overflow-y-auto custom-scrollbar relative flex flex-col ${contentClassName}`}>
            <FeatureViewportContext.Provider value={featureViewport}>
              {children}
            </FeatureViewportContext.Provider>
          </div>
        </div>
      </div>
    </>
  );
}
