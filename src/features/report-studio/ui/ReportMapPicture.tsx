import { useEffect, useRef, useState } from 'react';
import { MAP_PICTURE_UNAVAILABLE, type MapPictureReference, readReportMapPicture } from '../runtime/reportMapPictures';
import { acquireMapPreview } from '../runtime/reportMapPreview';

/** Release an old image on withdrawal, policy change or hidden window. A click
 * obtains a fresh source decision and verified original, never a preview URL. */
export default function ReportMapPicture({ alt, citation, pin, automatic, preview = false }: MapPictureReference & { alt: string; automatic: boolean; preview?: boolean }) {
  const frame = useRef<HTMLSpanElement>(null), request = useRef<AbortController | null>(null);
  const [enabled, setEnabled] = useState(automatic), [visible, setVisible] = useState(false);
  const [picture, setPicture] = useState<{ src: string; ratio: number }>();
  const [failed, setFailed] = useState(false), [saving, setSaving] = useState(false);
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    const element = frame.current;
    if (!element || !enabled) return;
    const doc = element.ownerDocument, host = doc.defaultView;
    const Observer = host?.IntersectionObserver;
    let nearby = !Observer, timer: number | undefined;
    const sync = () => setVisible(nearby && !doc.hidden);
    const observer = Observer && new Observer(entries => {
      nearby = entries.some(entry => entry.isIntersecting);
      sync();
    }, { rootMargin: '80px' });
    const revoke = () => {
      request.current?.abort();
      setPicture(undefined);
      setVisible(false);
      host?.clearTimeout(timer);
      timer = host?.setTimeout(() => { setEpoch(n => n + 1); sync(); }, 180);
    };
    observer?.observe(element);
    sync();
    doc.addEventListener('visibilitychange', sync);
    host?.addEventListener('focus', revoke);
    window.addEventListener('world-memory:invalidated', revoke);
    return () => {
      observer?.disconnect();
      request.current?.abort();
      host?.clearTimeout(timer);
      doc.removeEventListener('visibilitychange', sync);
      host?.removeEventListener('focus', revoke);
      window.removeEventListener('world-memory:invalidated', revoke);
    };
  }, [enabled]);

  useEffect(() => {
    if (!visible || failed) return;
    const lease = acquireMapPreview({ pin, citation });
    let active = true;
    void lease.result.then(next => { if (active) setPicture(next); }, () => { if (active) setFailed(true); });
    return () => {
      active = false;
      lease.release();
      setPicture(undefined);
    };
  }, [visible, citation, pin, failed, epoch]);

  const download = async () => {
    const doc = frame.current?.ownerDocument;
    if (!doc || request.current) return;
    const owner = new AbortController();
    request.current = owner;
    setSaving(true);
    try {
      const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(12_000)]);
      const { bytes } = await readReportMapPicture({ citation, pin }, signal);
      signal.throwIfAborted();
      const link = doc.createElement('a'), url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      link.href = url;
      link.download = 'world-map.png';
      try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(url), 1_000); }
    } catch { if (!owner.signal.aborted) setFailed(true); }
    finally { request.current = null; setSaving(false); }
  };
  return <span ref={frame} className="research-inline-image" role="figure" aria-label={alt} data-loaded={!!picture} data-failed={failed || undefined}>
    <span className="research-inline-image-frame" style={picture ? { aspectRatio: picture.ratio } : undefined}>
      {!enabled ? <button type="button" onClick={() => setEnabled(true)}>Show map picture</button>
        : failed ? <span className="research-inline-image-fallback" role="status">{MAP_PICTURE_UNAVAILABLE}
          <button type="button" onClick={() => setFailed(false)}>Retry picture</button>
        </span> : picture && visible ? <img src={picture.src} alt={alt} decoding="async" draggable={false}
          onContextMenu={event => event.preventDefault()} onError={() => setFailed(true)} />
          : <span className="research-inline-image-placeholder" role="status">{visible ? 'Checking the saved map picture…' : 'Map picture loads when in view'}</span>}
    </span>
    <span className="research-inline-image-caption"><span>{alt}</span>
      {!preview && picture && visible && !failed && <button type="button" onClick={() => void download()} disabled={saving}>{saving ? 'Checking…' : 'Download picture'}</button>}
    </span>
  </span>;
}
