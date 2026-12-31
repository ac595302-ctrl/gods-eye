import React, { useEffect, useRef, useState } from 'react';
import { generatedImageUrl } from '../../../../shared/generatedImageUrl';

/** Decode only visible media. Offscreen images release their decoded buffers. */
export default function ResearchInlineImage({ url, alt, source, automatic = true }: { url: string; alt: string; source?: {url:string;title:string}; automatic?: boolean }) {
  const container = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false), [enabled, setEnabled] = useState(automatic);
  const [failed, setFailed] = useState(false), [loaded, setLoaded] = useState(false), [attempt, setAttempt] = useState(0);
  // The frame takes its picture's own shape, so no empty bands stand beside or above it. The shape is kept when an offscreen
  // picture releases its pixels, so reading back does not jump.
  const [shape, setShape] = useState<number | null>(null);
  const downloadOwner=useRef<AbortController|null>(null);
  const [saving,setSaving]=useState(false),[saveError,setSaveError]=useState('');
  useEffect(()=>()=>{downloadOwner.current?.abort();},[url]);
  useEffect(() => {
    if (!container.current) return;
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)));
    observer.observe(container.current); return () => observer.disconnect();
  }, []);
  const generated=generatedImageUrl(url);
  const src = generated?`${generated}${attempt?`?retry=${attempt}`:''}`:`/api/connectors/research/image?url=${encodeURIComponent(url)}${attempt ? `&retry=${attempt}` : ''}`;
  const download=async()=>{if(!generated||downloadOwner.current)return;const owner=new AbortController();downloadOwner.current=owner;setSaving(true);setSaveError('');try{const response=await fetch(generated,{credentials:'same-origin',signal:owner.signal});if(!response.ok||!/^image\/(?:png|jpeg|webp)$/.test(response.headers.get('content-type')||''))throw Error('Image download unavailable.');const blob=await response.blob();if(blob.size>8*1024*1024)throw Error('Image download exceeds its limit.');if(owner.signal.aborted)return;const objectUrl=URL.createObjectURL(blob);const link=document.createElement('a');link.href=objectUrl;link.download=`generated-illustration.${blob.type==='image/jpeg'?'jpg':blob.type==='image/webp'?'webp':'png'}`;link.click();setTimeout(()=>URL.revokeObjectURL(objectUrl),1000);}catch(error){if(!owner.signal.aborted)setSaveError(error instanceof Error?error.message:'Could not download image.');}finally{if(downloadOwner.current===owner){downloadOwner.current=null;if(!owner.signal.aborted)setSaving(false);}}};
  return <span ref={container} className="research-inline-image" role="figure" aria-label={alt || 'Source image'} data-loaded={loaded} data-failed={failed || undefined} style={shape ? { maxWidth: Math.round(Math.min(760, Math.max(300, 460 * shape))) } : undefined}>
    <span className="research-inline-image-frame" style={shape ? { aspectRatio: shape } : undefined}>
      {!enabled ? <button type="button" onClick={() => setEnabled(true)}>Show image</button>
        : failed ? <span className="research-inline-image-fallback"><span>Image unavailable from this source.</span><button type="button" onClick={() => { setFailed(false); setLoaded(false); setAttempt(current => current + 1); }}>Retry image</button></span>
        : visible ? <img key={`${url}:${attempt}`} src={src} alt={alt} loading="lazy" decoding="async" referrerPolicy="same-origin" onLoad={event => { setLoaded(true); const { naturalWidth, naturalHeight } = event.currentTarget; if (naturalWidth && naturalHeight) setShape(Math.min(3.2, Math.max(.6, naturalWidth / naturalHeight))); }} onError={() => { setFailed(true); setLoaded(false); }} />
        : <span className="research-inline-image-placeholder">Image loads when in view</span>}
    </span>
    <span className="research-inline-image-caption"><span>{alt}{source&&<a className="research-inline-image-source" href={source.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">Source: {source.title}</a>}</span>{generated?<button type="button" disabled={saving} onClick={()=>void download()}>{saving?'Saving…':'Download image'}</button>:<a href={url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">Open original image</a>}{saveError&&<span role="status">{saveError}</span>}</span>
  </span>;
}
