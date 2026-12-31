import {useCallback, useEffect, useRef, useState} from 'react';
import {useOwnerWindow} from '../../../platform/windows/ownerWindow';
import {useScreenShown} from '../../../platform/sessions/screenShown';
import {useNativeWindowVisible} from '../../../shared/nativeVisibility';
import {ownerWindowAtRest, onPresenceChange} from '../../../utils/visibilityScheduler';
import {useAppStore} from '../../../store/useAppStore';
import {invalidatedSources, isSeenMedia, listenForMemoryChanges} from '../../unified-memory/runtime/worldMemoryInvalidation';
import {readTrashPage, trashReadDenied, type TrashCounts, type TrashRecord} from './memoryTrashClient';

export function useTrashVisibility() {
  const owner = useOwnerWindow(), shown = useScreenShown(), native = useNativeWindowVisible();
  const privacy = useAppStore(state => state.privacyBlur);
  const [resting, setResting] = useState(() => typeof window === 'undefined' ? false : ownerWindowAtRest(owner));
  useEffect(() => {
    const update = () => setResting(ownerWindowAtRest(owner));
    update();
    owner.document.addEventListener('visibilitychange', update);
    const release = onPresenceChange(update);
    return () => { owner.document.removeEventListener('visibilitychange', update); release(); };
  }, [owner]);
  return shown && native && !resting && !privacy;
}

interface PageState { app: string; records: TrashRecord[] | null; next: string | null; counts: TrashCounts | null; error: string; pending: boolean }
const empty = (app: string): PageState => ({app, records: null, next: null, counts: null, error: '', pending: false});
const LIMIT = 20_000; // The UI mounts only its displayed slice. Retire an old page before drawing a limitless list.
export function useTrashRecordPage(app: string, visible: boolean) {
  const owner = useOwnerWindow();
  const [state, setState] = useState(() => empty(app));
  const current = useRef(state); current.current = state;
  const scope = useRef(app); scope.current = app;
  const enabled = useRef(visible); enabled.current = visible;
  const active = useRef<AbortController | undefined>(undefined);
  const [generation, setGeneration] = useState(0);
  const update = (value: PageState) => { current.current = value; setState(value); };
  const cancel = useCallback(() => { active.current?.abort(); active.current = undefined; }, []);
  const load = useCallback(async (more = false, revoke = false) => {
    if (!enabled.current) return;
    const selected = scope.current;
    const before = current.current.app === selected ? current.current : empty(selected);
    if (more && (active.current || !before.next || (before.records?.length ?? 0) >= LIMIT)) return;
    cancel();
    const request = new AbortController(); active.current = request;
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]);
    const base = revoke ? empty(selected) : before;
    update({...base, pending: true, error: ''});
    try {
      const page = await readTrashPage({app: selected, cursor: more ? before.next : null, counts: !more, signal});
      if (request.signal.aborted || active.current !== request || scope.current !== selected || !enabled.current) return;
      if (more && page.next && page.next === before.next) throw new Error('The next page did not advance. Refresh Trash to continue.');
      const records = more ? [...new Map([...(before.records ?? []), ...page.records].map(row => [row.sourceId, row])).values()] : page.records;
      update({app: selected, records, next: page.next, counts: page.counts ?? base.counts, pending: false, error: ''});
    } catch (reason) {
      if (request.signal.aborted || active.current !== request || scope.current !== selected || !enabled.current) return;
      const value = trashReadDenied(reason) ? empty(selected) : base;
      update({...value, pending: false, error: (more ? 'More Memory records could not be read. ' : '') + (reason instanceof Error ? reason.message : 'Memory records could not be read.')});
    } finally { if (active.current === request) active.current = undefined; }
  }, [cancel]);
  useEffect(() => {
    cancel();
    if (!visible) { update(empty(app)); setGeneration(value => value + 1); return; }
    void load(false, true);
    return cancel;
  }, [app, visible, load, cancel]);
  useEffect(() => {
    if (!visible) return;
    let timer: number | undefined;
    const invalidate = (event: Event) => {
      if (isSeenMedia(event)) return;
      const ids = invalidatedSources(event);
      if (ids && (event as CustomEvent).detail?.kind !== 'policy' && !current.current.records?.some(row => ids.includes(row.sourceId))) return;
      // Retire a revoked preview at once; coalesce the catalog requests.
      cancel(); update(empty(scope.current)); setGeneration(value => value + 1);
      owner.clearTimeout(timer);
      timer = owner.setTimeout(() => void load(false, true), 150);
    };
    const focus = () => { if (!active.current) void load(false,true); };
    owner.addEventListener('focus',focus);
    const release = listenForMemoryChanges();
    window.addEventListener('world-memory:invalidated', invalidate);
    return () => { release(); owner.removeEventListener('focus',focus); window.removeEventListener('world-memory:invalidated', invalidate); owner.clearTimeout(timer); };
  }, [visible, owner, load, cancel]);
  const value = visible && state.app === app ? state : empty(app);
  return {...value, limitReached: (value.records?.length ?? 0) >= LIMIT && Boolean(value.next), generation,
    reload: () => load(), more: () => load(true)};
}
