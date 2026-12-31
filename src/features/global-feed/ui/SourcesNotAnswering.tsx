import React, { useEffect, useState } from 'react';
import type { NewsCollectorStatus } from '../../../types/newsCollector';

/** What a technical failure means to a reader. */
const plain = (reason: string) => /HTTP (401|402|403|451)\b/.test(reason) ? 'refuses the app' : /HTTP 429\b/.test(reason) ? 'asks to wait' : /HTTP (404|410)\b/.test(reason) ? 'the address is gone'
  : /timed out|timeout/i.test(reason) ? 'answers too slowly' : /ENOTFOUND|EAI_AGAIN/.test(reason) ? 'its site cannot be found' : /CERT|certificate/i.test(reason) ? 'its site has a wrong certificate' : /no usable public feed/i.test(reason) ? 'offers no public feed' : /HTTP 5\d\d\b/.test(reason) ? 'has a fault of its own' : 'cannot be read';

/** One quiet line in Global Feed settings (22 Dec 2026): which news sources do not answer. The app goes on asking them, less
 * and less often (those known to offer nothing once in 30 days), so nothing has to be done. Nothing shows while every source answers. */
export default function SourcesNotAnswering() {
  const [status, setStatus] = useState<Pick<NewsCollectorStatus, 'sources' | 'notAnswering'> | null>(null);
  useEffect(() => {
    const owner = new AbortController();
    fetch('/api/news/collector', { signal: owner.signal, credentials: 'same-origin' }).then((response) => response.ok ? response.json() : null).then((value) => { if (!owner.signal.aborted) setStatus(value); }).catch(() => undefined);
    return () => owner.abort();
  }, []);
  const silent = Array.isArray(status?.notAnswering) ? status.notAnswering : [];
  if (!silent.length) return null;
  return <details className="feed-silent-sources">
    <summary>{silent.length} of {status!.sources} news sources do not answer now</summary>
    <ul>{silent.map(({ name, reason }) => <li key={name}><span>{name}</span><small title={reason || undefined}>{plain(reason)}</small></li>)}</ul>
  </details>;
}
