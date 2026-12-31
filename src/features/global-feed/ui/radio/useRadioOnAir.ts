import { useEffect, useState } from 'react';
import { startVisibilityOwnedInterval } from '../../../../utils/visibilityScheduler';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';
import type { RadioPlayback } from './radioPlayback';

/** What the station says is on air now (the programme or track it names in its own stream), asked when it starts and once
 * a minute while it plays and the window is seen. A station that names nothing is asked once. */
const known = new Map<string, { title: string; silent: boolean }>();
export function useRadioOnAir(playback: RadioPlayback): string {
  const id = playback?.station.id || '', playing = playback?.state === 'playing', ownerWindow = useOwnerWindow();
  const [, changed] = useState(0);
  useEffect(() => {
    if (!id || !playing || known.get(id)?.silent) return;
    const owner = new AbortController();
    const read = () => {
      if (known.get(id)?.silent) return;
      fetch(`/api/radio/on-air/${encodeURIComponent(id)}`, { credentials: 'same-origin', signal: owner.signal })
        .then((response) => response.ok ? response.json() : null)
        .then((body: { title?: unknown; silent?: unknown } | null) => {
          if (!body || owner.signal.aborted) return;
          const next = { title: typeof body.title === 'string' ? body.title : '', silent: body.silent === true };
          known.delete(id); known.set(id, next); while (known.size > 40) known.delete(known.keys().next().value!);
          changed((value) => value + 1);
        }).catch(() => undefined);
    };
    read();
    const timer = startVisibilityOwnedInterval(read, 60_000, { ownerWindow });
    return () => { timer.stop(); owner.abort(); };
  }, [id, playing, ownerWindow]);
  return id && playback?.state !== 'failed' ? known.get(id)?.title || '' : '';
}
