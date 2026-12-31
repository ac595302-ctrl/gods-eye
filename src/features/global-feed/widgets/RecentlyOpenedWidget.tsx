import React, { useMemo, useState } from 'react';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { useReportEmpty } from '../../../platform/widgets/widgetRead';
import { WidgetHead } from '../../../platform/widgets/WidgetParts';
import { useAppStore } from '../../../store/useAppStore';
import { smallPictureUrl } from '../../../shared/smallPictureUrl';
import { researchOutputUrl } from '../../../shared/researchOutputUrl';
import { useReadHistory, type ReadEntry } from '../runtime/readHistory';

/** The articles opened last (22 Dec 2026), to go back to one without a search. From the reading history this browser
 * keeps; a press opens the article in the Reader. Nothing is read from the net. */
export function openedLabel(at: number, now = Date.now()) {
  const minutes = Math.round((now - at) / 60_000), date = new Date(at), today = new Date(now).toDateString() === date.toDateString();
  return minutes < 2 ? 'just now' : minutes < 60 ? `${minutes} minutes ago` : today ? `at ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : `on ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}
const picture = (entry: ReadEntry) => { const image = entry.image && researchOutputUrl(entry.image); return image ? smallPictureUrl(`/api/connectors/research/image?url=${encodeURIComponent(image)}`) : null; };
export default React.memo(function RecentlyOpenedWidget({ variant, onOpen, onEmpty }: FeatureWidgetProps) {
  const history = useReadHistory(), openWindow = useAppStore(state => state.openWindow);
  const rows = useMemo(() => history.filter(entry => entry.title && entry.link).slice(0, variant === 'detail' ? 10 : 4), [history, variant]);
  const [failed, setFailed] = useState<string[]>([]);
  useReportEmpty(!rows.length, onEmpty);
  return <section className="cw-card cw-opened" aria-label="Recently opened widget">
    <WidgetHead title="Recently opened" onOpen={() => onOpen()} openLabel="Open Global Feed" />
    {rows.length ? <ul>{rows.map(entry => { const src = picture(entry);
      return <li key={entry.link}><button type="button" onClick={() => openWindow('reader', 'Article Reader', { id: entry.id || entry.link, title: entry.title, link: entry.link, source: entry.publisher, pubDate: entry.pubDate, image: entry.image, ...(entry.newsReference?{newsReference:entry.newsReference}:{readerAccess:'unbound-public/v1',legacyNewsArticleId:entry.id}) }, { width: 1000, height: 700 })}>
        {src && !failed.includes(src) && <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(current => [...current, src])} />}
        <span><strong>{entry.title}</strong><small>{entry.publisher}, opened {openedLabel(entry.at)}</small></span>
      </button></li>; })}</ul> : <p className="cw-quiet">Articles you open stand here, so you can go back to them.</p>}
  </section>;
});
