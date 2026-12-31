import { useEffect, useState } from 'react';
import { useOwnerWindow } from '../../../platform/windows/ownerWindow';

// A slow or unavailable watch cannot indefinitely postpone independently
// useful map reporting or saved layers. This is one bounded head start at mount.
export const RESTORED_WATCH_HEAD_START_MS = 1_500;

export function useRestoredWatchReadPriority(waitingForWatch: boolean, shown: boolean): boolean {
  const host = useOwnerWindow();
  const [released, setReleased] = useState(!waitingForWatch);
  useEffect(() => {
    if (released) return;
    if (!waitingForWatch) {
      setReleased(true);
      return;
    }
    if (!shown) return;
    const timer = host.setTimeout(() => setReleased(true), RESTORED_WATCH_HEAD_START_MS);
    return () => host.clearTimeout(timer);
  }, [host, waitingForWatch, shown, released]);
  return released || !waitingForWatch;
}
