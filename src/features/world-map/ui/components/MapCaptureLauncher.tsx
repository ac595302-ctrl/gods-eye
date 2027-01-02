import { useEffect, useRef, useState, type ComponentType } from 'react';
import { Camera, ChevronDown, Loader2 } from 'lucide-react';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import { mapCaptureAvailable } from '../mapCaptureAvailability';
import { readWaitingPictureRequests, type WaitingPictureRequest } from '../mapPictureRequests';
import type { MapCapturePanelProps, MapCaptureTarget } from './MapCaptureButton';
import { interruptedMapCaptures } from './mapCaptureSession';
import './mapCapture.css';

/** Keep the toolbar control and request discovery available from the first
 * frame. Capture, editing and delivery load only for an actual operator action
 * or an approved request/receipt that must already be shown. */
export default function MapCaptureLauncher(props: MapCaptureTarget) {
  const host = useOwnerWindow(), desktop = mapCaptureAvailable(host);
  const [requests, setRequests] = useState<WaitingPictureRequest[]>([]);
  const [open, setOpen] = useState(false), [attempt, setAttempt] = useState(0), [error, setError] = useState(false);
  const [focusOnMount, setFocusOnMount] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [Panel, setPanel] = useState<ComponentType<MapCapturePanelProps> | null>(null);
  const pending = interruptedMapCaptures.has(host);
  const wanted = open || pending || requests.length > 0;
  const acceptsRequests = desktop && !!props.flyTo;
  useEffect(() => {
    if (!acceptsRequests) return;
    const controller = new AbortController();
    void readWaitingPictureRequests(AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])).then(rows => {
      if (!controller.signal.aborted) setRequests(rows);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [acceptsRequests]);
  useEffect(() => {
    if (!wanted || Panel) return;
    let active = true;
    void import('./MapCaptureButton').then(module => {
      if (active) {
        setFocusOnMount(trigger.current?.ownerDocument.activeElement === trigger.current);
        setPanel(() => module.default);
      }
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [wanted, Panel, attempt]);
  if (Panel) return <Panel {...props} openOnMount={open} focusOnMount={focusOnMount} waitingRequests={requests}/>;
  const loading = wanted && !error;
  const retry = () => { setError(false); setAttempt(value => value + 1); };
  const activate = () => {
    setOpen(true);
    if (error) retry();
  };
  return <div className="world-capture">
    <div className="world-capture-split">
      <button ref={trigger} type="button" className="world-bar-button" aria-label="Capture" aria-haspopup="dialog" aria-expanded={false}
        aria-busy={loading || undefined} data-on={loading || undefined}
        title={desktop ? 'Choose the picture frame and contents' : 'Map pictures need the desktop app'}
        onClick={activate} onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); activate(); }
          else if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); if (!pending && !requests.length) setError(false); }
        }}>
        {loading ? <Loader2 className="animate-spin" aria-hidden="true"/> : <Camera aria-hidden="true"/>}
        <span>Capture</span><ChevronDown aria-hidden="true" className="world-capture-chevron"/>
      </button>
    </div>
    {error && <div className="world-capture-status" role="alert"><p>Picture tools could not open.</p><button type="button" className="ge-btn ge-btn-small" onClick={retry}>Try again</button></div>}
  </div>;
}
