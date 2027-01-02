import { useEffect, useRef, useState } from 'react';
import { useScreenShown } from '../../../../platform/sessions/screenShown';
import { cameraCardFromSelection } from '../cameraCard';
import { cameraPictureKey, sharedCameraRead } from '../sharedCameraRead';
import type { InsightItem } from '../../runtime/layerInsights';

/** Read at most the visible, explicitly opened inspector previews. Use the
 * same bounded transport as the map camera card, including TxDOT JSON stills. */
export default function LayerCameraPreview({ item }: { item: InsightItem }) {
  const shown = useScreenShown();
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const camera = cameraCardFromSelection(item.info);
  const current = useRef(camera);
  current.current = camera;
  const key = camera ? cameraPictureKey(camera) : '';
  const [picture, setPicture] = useState<{ key: string; url: string | null; label?: string } | null>(null);

  useEffect(() => {
    if (!shown) {
      setVisible(false);
      return;
    }
    if (!ref.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      setVisible(true);
      observer.disconnect();
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [shown]);

  useEffect(() => {
    if (!shown || !visible || !key || !current.current) return;
    const controller = new AbortController();
    let url: string | null = null;
    setPicture(null);
    void sharedCameraRead(current.current, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result) url = URL.createObjectURL(result.blob);
      const label = result?.providerTimeLabel
        ? `Provider time ${result.providerTimeLabel}`
        : result?.timeBasis === 'provider-modified' ? `Provider modified ${new Date(result.at).toLocaleString()}` : undefined;
      setPicture({ key, url, label });
    });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [shown, visible, key]);

  const result = shown && visible && picture?.key === key ? picture : null;
  return <span ref={ref} className="layer-camera-preview">
    <span className="layer-insight-image" data-unavailable={!key || (result && !result.url) || undefined}>
      {result?.url
        ? <img src={result.url} alt="" decoding="async" onError={() => setPicture({ key, url: null })}/>
        : <span className="layer-insight-image-state">{!key || result ? 'Still unavailable' : 'Awaiting still'}</span>}
    </span>
    {result?.url && result.label && <small>{result.label}</small>}
  </span>;
}
