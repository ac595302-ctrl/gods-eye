import React, { useMemo, useEffect, useState } from 'react';
import { useNewsStore } from '../../../store/useNewsStore';
import { useAppStore } from '../../../store/useAppStore';
import type { FeatureWidgetProps } from '../../../platform/widgets/types';
import { fetchNewsFeed } from '../../../utils/newsFeedClient';
import { WidgetWaiting } from '../../../platform/widgets/WidgetParts';
import { publishedLabel } from '../../../shared/publishedLabel';
import { getArticlePublisherDisplayName } from '../runtime/sources-review/newsPublisher';
export default React.memo(function NewsWidget({ variant, onOpen, refreshKey = 0 }: FeatureWidgetProps) {
  const openWindow = useAppStore(state => state.openWindow);
  const news = useNewsStore(state => state.commandCenterNews);
  const [loading, setLoading] = useState(false), [error, setError] = useState('');
  // A picture that fails leaves; the words take its room.
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => {
    const store = useNewsStore.getState();
    if (!refreshKey && store.commandCenterNews.length && Date.now() - store.lastFetchedCommandCenter < 300000) return;
    const owner = new AbortController(); setLoading(true); setError('');
    void fetchNewsFeed('/api/news/feed?topic=WORLD&page=0&pageSize=60&region=global&language=any' + (refreshKey ? '&refresh=1' : ''), { signal: owner.signal })
      .then(value => { if (!owner.signal.aborted) useNewsStore.getState().setCommandCenterNews((value.articles || []).slice(0, 80)); })
      .catch(() => { if (!owner.signal.aborted) setError('The headlines could not be read again; these are the last ones.'); })
      .finally(() => { if (!owner.signal.aborted) setLoading(false); });
    return () => owner.abort();
  }, [refreshKey]);
  const rows = useMemo(() => news.slice(0, variant === 'detail' ? 6 : 3), [news, variant]);
  return <div className="cw-opened">
    {error && <p className="cw-quiet" role="status">{error}</p>}
    {rows.length ? <ul>{rows.map(article => <li key={article.link || article.id}><button type="button" onClick={() => openWindow('reader', 'Article Reader', article, { width: 1000, height: 700 })}>
      {article.image && !failed.includes(article.image) && <img src={article.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(current => [...current, article.image!])} />}
      <span><strong>{article.title}</strong><small>{[getArticlePublisherDisplayName(article), publishedLabel(article.pubDate)].filter(Boolean).join(', ')}</small></span>
    </button></li>)}</ul> : loading ? <WidgetWaiting label="Reading the headlines" rows={3} height={64} /> : !error && <p className="cw-quiet">No headline yet. <button type="button" className="cw-inline" onClick={() => onOpen()}>Open Global Feed</button></p>}
  </div>;
});
