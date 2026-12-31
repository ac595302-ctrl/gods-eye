import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import type { RadioStation } from '../../shared/radio';
import { radioLogoUrl } from './radioClient';
import { borrowRadioElement, toggleRadioPip, useRadioHolder, useRadioPip } from './radioMedia';
import { useRadioPlayback } from './radioPlayback';
import { useOwnerWindow } from '../../../../platform/windows/ownerWindow';

/** A station's logo is often a small site icon; stretched over the full-screen tile it was large and soft (F-435). It is
 * drawn at most at its own size, and never under 64 px (radioNow.css reads this). */
export function keepSharp(image: HTMLImageElement) {
  const own = Math.max(image.naturalWidth, image.naturalHeight);
  if (own) image.style.setProperty('--own-size', `${Math.max(64, own)}px`);
}

/** The station's picture when it sends one, otherwise its logo (12 Dec 2026). The app's one media element moves into
 * this box while this view is the newest one showing the station (radioMedia.ts). In a moved-out window the logo stays:
 * the element cannot move to another window without restarting the stream. */
export default function RadioPicture({ station }: { station: RadioStation }) {
  const playback = useRadioPlayback();
  const picture = playback?.station.id === station.id ? playback.detail.picture : undefined;
  const holder = useRadioHolder();
  const pip = useRadioPip();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const ownerWindow = useOwnerWindow();
  const ownDocument = typeof window !== 'undefined' && ownerWindow === window;
  const hasPicture = Boolean(picture);
  useLayoutEffect(() => {
    const node = box.current;
    if (!hasPicture || !ownDocument || !node) return;
    return borrowRadioElement(id, node);
  }, [hasPicture, ownDocument, id]);
  // A logo that does not load leaves no empty frame: the station's name takes the room.
  const [lost, setLost] = useState('');
  const showing = hasPicture && holder === id && !pip;
  const ratio = picture ? picture.width / picture.height : 1;
  return <div className="radio-now-art" data-picture={hasPicture || undefined} data-lost={(!hasPicture && lost === station.id) || undefined} style={hasPicture ? { '--radio-ratio': String(ratio) } as React.CSSProperties : undefined}>
    <div ref={box} className="radio-now-video" hidden={!showing} />
    {!showing && <img key={station.id} src={radioLogoUrl(station)} alt="" onLoad={(event) => keepSharp(event.currentTarget)} onError={(event) => { event.currentTarget.hidden = true; setLost(station.id); }} />}
    {hasPicture && pip && holder === id && <div className="radio-now-pip">
      <p>The picture is in its own small window.</p>
      <button type="button" onClick={() => void toggleRadioPip()}>Show it here</button>
    </div>}
  </div>;
}
