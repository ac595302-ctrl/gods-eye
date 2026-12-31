import { createPortal } from 'react-dom';
import { Check, ChevronRight, MapPin, Newspaper } from 'lucide-react';
import { SITUATION_ANSWER_LABEL } from '../situation';
import type { WatchedScene } from './Situation';

/** Operator opts in for this picture. The timestamp belongs to the answer,
 * never the time the image is copied or the time of an article. */
export function MapPictureTitle({ main, scene, captured }: { main: HTMLElement; scene: WatchedScene; captured?: Date }) {
  if (captured) {
    const date = captured.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
    return createPortal(<header className="world-capture-title world-cinema-title" aria-hidden="true">
      <div className="world-cinema-path">
        <img src="/logo-128.png" alt=""/><b>God’s Eye</b>
        <span>World Map</span><ChevronRight/><strong>{scene.name}</strong>
      </div>
      <div className="world-cinema-stamp">
        <span>Situation report</span>
        <time dateTime={captured.toISOString()}>{date} <b>{captured.toISOString().slice(11, 16)} UTC</b></time>
      </div>
    </header>, main);
  }
  const { question, answer, checkedAt, verified } = scene.watch;
  const checked = answer && checkedAt ? new Date(checkedAt).toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
  }) : null;
  return createPortal(<footer className="world-capture-title" aria-hidden="true">
    <div className="world-capture-line">
      <strong>God’s Eye</strong><span>{question ? scene.name : 'World Map'}</span>
    </div>
    <h3>{question || scene.name}</h3>
    <div className="world-capture-line">
      {question && <b>{answer ? SITUATION_ANSWER_LABEL[answer] : 'No answer yet'}</b>}
      {checked && <span>Checked {checked}</span>}
      <span className="world-capture-key">
        <span><Check/> {verified.length} verified by you</span><span><Newspaper/> Reported</span><span><MapPin/> Located</span>
      </span>
    </div>
  </footer>, main);
}
