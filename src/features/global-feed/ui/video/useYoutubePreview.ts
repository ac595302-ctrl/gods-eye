import { useEffect, useState } from 'react';
import type { VideoItem } from '../../shared/videoFeed';
import { isYoutubeRss, youtubeReference, YOUTUBE_PREVIEW_MS } from '../../shared/youtubeRetention';
import { readVideoDetails } from './videoClient';

const freshUntil = (item: VideoItem) => {
  const at = Date.parse(item.apiObservation?.detailsAt || item.apiObservation?.listingAt || '');
  return Number.isFinite(at) ? at + YOUTUBE_PREVIEW_MS : 0;
};

/** Only the selected video gets a detail refresh. A saved locator remains playable if its provider read fails. */
export function useYoutubePreview(item: VideoItem | null, keyConfigured: boolean, active = true) {
  const [state, setState] = useState<{ key: string; item?: VideoItem; message?: string }>({ key: '' });
  const [attempt, setAttempt] = useState<{ key?: string; count: number }>({ count: 0 });
  const key = item?.key;
  useEffect(() => {
    if (!item || item.platform !== 'youtube' || !active || !keyConfigured) return;
    const owner = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      setState({ key: item.key });
      if (document.hidden) { timer = setTimeout(refresh, 60_000); return; }
      readVideoDetails(item.platformId, owner.signal).then(fresh => {
        if (owner.signal.aborted) return;
        setState({ key: item.key, item: { ...fresh, objectId: fresh.objectId || item.objectId } });
        timer = setTimeout(refresh, Math.max(1000, freshUntil(fresh) - Date.now()));
      }).catch(error => {
        if (!owner.signal.aborted) setState({ key: item.key, message: error instanceof Error ? error.message : 'Video details are unavailable.' });
      });
    };
    const fresh = freshUntil(item) - Date.now();
    // A current API result already carries its own valid receipt; don't spend another unit for opening the player.
    if (fresh > 0 && item.apiObservation?.detailsAt && attempt.key !== key) timer = setTimeout(refresh, fresh);
    else refresh();
    return () => { owner.abort(); clearTimeout(timer); };
  }, [key, item?.apiObservation?.detailsAt, keyConfigured, active, attempt]);
  if (!item || item.platform !== 'youtube') return { item, message: '', retry: () => setAttempt(value => ({ key, count: value.count + 1 })) };
  const current = keyConfigured && state.key === item.key && state.item && freshUntil(state.item) > Date.now() ? state.item : null;
  const initial = isYoutubeRss(item) || (keyConfigured && freshUntil(item) > Date.now()) ? item : null;
  const shown = current || initial || { ...youtubeReference(item.platformId), objectId: item.objectId, retention: item.retention || 'reference' };
  return { item: shown, message: state.key === item.key ? state.message || '' : '', retry: () => setAttempt(value => ({ key, count: value.count + 1 })) };
}
