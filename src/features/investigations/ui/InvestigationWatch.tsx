import { useEffect, useId, useRef, useState } from 'react';
import { Bell, BellRing } from 'lucide-react';
import { openNewsAlerts } from '../../../platform/notifications/notificationActions';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';
import { useAppStore } from '../../../store/useAppStore';
import { readFollows, setFollows } from '../../unified-memory/ui/attention/followClient';

/** At most this many collected records are followed per investigation: the whole app keeps 200 follows. */
export const WATCH_RECORD_LIMIT = 40;

/** Watch an investigation (equity-thesis tester, 7 Dec 2026: "No evidence watch"). Two ways, in one menu:
 * new stories draft a Global Feed keyword alert (nothing is saved until Save there), and the collected Memory records
 * are followed, so new links, new reports and corrections to them show in Needs attention (Unified Files). Opening the menu reads the
 * follow list only; it starts no model run or provider request. */
export default function InvestigationWatch({ name, keywords, records }: { name: string; keywords: string[]; records: ReadonlyArray<{ id: string; displayLabel: string }> }) {
  const openWindow = useAppStore((store) => store.openWindow), owner = useOwnerWindow(), panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [followed, setFollowed] = useState<Set<string> | null>(null), [note, setNote] = useState('');
  const watched = records.slice(0, WATCH_RECORD_LIMIT);
  useEffect(() => {
    if (!open) return;
    const reads = new AbortController();
    readFollows(reads.signal).then((value) => setFollowed(new Set(value.follows.filter((item) => item.following).map((item) => item.objectId))))
      .catch((error) => { if (!reads.signal.aborted) { setFollowed(new Set()); setNote(error instanceof Error ? `Following cannot be read now: ${error.message}` : 'Following cannot be read now.'); } });
    const doc = owner.document;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    doc.addEventListener('pointerdown', outside); doc.addEventListener('keydown', escape);
    return () => { reads.abort(); doc.removeEventListener('pointerdown', outside); doc.removeEventListener('keydown', escape); };
  }, [open, owner]);
  const following = followed ? watched.filter((record) => followed.has(record.id)) : [];
  const allFollowed = watched.length > 0 && following.length === watched.length;
  const change = async (follow: boolean) => {
    const ids = (follow ? watched.filter((record) => !followed?.has(record.id)) : following).map((record) => record.id);
    setBusy(true); setNote('');
    const result = await setFollows(ids, follow);
    const changed = ids.slice(0, result.done);
    setFollowed((current) => { const next = new Set(current); for (const id of changed) { if (follow) next.add(id); else next.delete(id); } return next; });
    setNote(result.error ? `${result.done} of ${ids.length} changed. ${result.error}` : follow
      ? `Following ${following.length + result.done} collected ${following.length + result.done === 1 ? 'record' : 'records'}. New links, reports and corrections show in Needs attention, under Changed.`
      : 'Stopped following the collected records. Nothing is removed from Memory.');
    setBusy(false);
  };
  return (
    <div className="inv-watch" ref={root}>
      <button type="button" className="ge-btn ge-btn-small" aria-expanded={open} aria-controls={panelId} onClick={() => { setOpen((value) => !value); setNote(''); }}>
        {allFollowed ? <BellRing size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}Watch
      </button>
      {open && <div id={panelId} className="inv-watch-panel" role="dialog" aria-label={`Watch ${name}`}>
        <button type="button" className="inv-watch-choice" onClick={() => { setOpen(false); openNewsAlerts({ name, keywords }); }}>
          <strong>New stories</strong>
          <small>Drafts a Global Feed alert from {keywords.length ? keywords.join(', ') : 'this investigation'}. Nothing is saved until you press Save there.</small>
        </button>
        <button type="button" className="inv-watch-choice" aria-pressed={allFollowed} disabled={busy || !followed || !watched.length} onClick={() => void change(!allFollowed)}>
          <strong>{!watched.length ? 'Changes to collected records' : allFollowed ? 'Stop following the collected records' : `Follow ${watched.length === 1 ? 'the collected record' : `the ${watched.length} collected records`}`}</strong>
          <small>{!watched.length ? 'Nothing collected here is a Unified Memory record yet.'
            : allFollowed ? 'New links, reports and corrections to them stop showing in Needs attention. Nothing is removed from Memory.'
            : `New links, reports and corrections to them show in Needs attention.${following.length ? ` ${following.length} already followed.` : ''}${records.length > WATCH_RECORD_LIMIT ? ` The first ${WATCH_RECORD_LIMIT} of ${records.length} are followed.` : ''}`}</small>
        </button>
        {note && <p role="status">{note} {!note.startsWith('Stopped') && !note.includes('cannot') && <button type="button" className="inv-watch-link" onClick={() => { setOpen(false); openWindow('files', 'Unified Files', { panel: 'attention' }); }}>Open Needs attention</button>}</p>}
      </div>}
    </div>
  );
}
